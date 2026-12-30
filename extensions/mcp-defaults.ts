/**
 * 1st-pi defaults for Pi's built-in MCP integration.
 *
 * - Persists `autoEnableCodemode: false` in `<agentDir>/mcp.json` while unset,
 *   preserving explicit global or trusted-project values and malformed files.
 * - Activates `tool_search` when `codemode` is inactive and searchable indirect
 *   (`codemode`/`deferred`) MCP tools exist, keeping MCP tools reachable without
 *   Pi's "neither codemode nor tool_search is active" warning. Tools demoted by
 *   Pi because their parameter names are not provider-declarable remain
 *   codemode-only and do not trigger `tool_search`.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	applyPresetDefault,
	ensureGlobalMcpAutoEnableCodemodeDefault,
	mcpAutoEnableCodemodeDisabled,
	readMcpJsonRuntime,
} from "./packages/preset-defaults.ts";

const CODEMODE_TOOL = "codemode";
const TOOL_SEARCH_TOOL = "tool_search";
const PROPERTY_NAME_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MCP_RESOURCE_TOOLS = new Set(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);
const MCP_EXPOSURE_ALIASES: Readonly<Record<string, string>> = { "codemode-deferred": "codemode" };
const MCP_EXPOSURES = new Set(["codemode", "deferred", "direct", "hidden"]);
const PROJECT_OVERRIDE_KEYS = new Set(["enabled", "exposure", "toolExposure"]);

type JsonObject = Record<string, unknown>;

interface PiMcpModule {
	validateMcpServerConfig?: (
		name: string,
		raw: unknown,
		options?: { checkMetadataDocumentCallback?: (callbackUrl: string | undefined) => string | undefined },
	) => { kind: "invalid"; error: string } | { kind: "http" | "stdio"; config: JsonObject };
	isMcpServerOverride?: (entry: JsonObject) => boolean;
	mcpNamespace?: (server: string) => string;
	isMcpInputSchemaDeclarable?: (schema: unknown) => boolean;
}

interface EffectiveServerConfig {
	raw: JsonObject;
	enabled?: boolean;
	exposure?: string;
	toolExposure?: Record<string, string>;
}

function isPlainObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Loads `@earendil-works/pi-mcp` from the running Pi installation's own
 * dependency tree (supporting nested, hoisted, and pnpm layouts) so server
 * validation matches the installed Pi version without duplicating protocol rules.
 */
async function loadPiMcp(): Promise<PiMcpModule | undefined> {
	try {
		const piEntry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
		let dir = dirname(piEntry);
		while (true) {
			const candidate = join(dir, "node_modules", "@earendil-works", "pi-mcp", "dist", "index.js");
			if (existsSync(candidate)) {
				return (await import(pathToFileURL(candidate).href)) as PiMcpModule;
			}
			const parent = dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	} catch {
		// Fall back if running in a single-file binary without unpacked node_modules.
	}
	return undefined;
}

function fallbackMcpNamespace(server: string): string {
	return `mcp__${server.replace(/-/g, "_")}`;
}

function isMcpToolName(name: string): boolean {
	return name.startsWith("mcp__") || MCP_RESOURCE_TOOLS.has(name);
}

/** Fallback when running against a Pi version before `isMcpInputSchemaDeclarable` was exported. */
function fallbackIsMcpInputSchemaDeclarable(schema: unknown): boolean {
	if (Array.isArray(schema)) return schema.every(fallbackIsMcpInputSchemaDeclarable);
	if (typeof schema !== "object" || schema === null) return true;
	return Object.entries(schema).every(([key, value]) => {
		if (key === "properties" && isPlainObject(value)) {
			return Object.entries(value).every(
				([name, prop]) => PROPERTY_NAME_RE.test(name) && fallbackIsMcpInputSchemaDeclarable(prop),
			);
		}
		return (
			key === "const" ||
			key === "enum" ||
			key === "default" ||
			key === "examples" ||
			fallbackIsMcpInputSchemaDeclarable(value)
		);
	});
}

function normalizeExposure(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const resolved = MCP_EXPOSURE_ALIASES[value] ?? value;
	return MCP_EXPOSURES.has(resolved) ? resolved : undefined;
}

function resolveExposureAliases(raw: JsonObject): JsonObject {
	const resolved: JsonObject = { ...raw };
	if (typeof raw.exposure === "string" && Object.hasOwn(MCP_EXPOSURE_ALIASES, raw.exposure)) {
		resolved.exposure = MCP_EXPOSURE_ALIASES[raw.exposure];
	}
	if (isPlainObject(raw.toolExposure)) {
		resolved.toolExposure = Object.fromEntries(
			Object.entries(raw.toolExposure).map(([tool, value]) => [
				tool,
				typeof value === "string" && Object.hasOwn(MCP_EXPOSURE_ALIASES, value) ? MCP_EXPOSURE_ALIASES[value] : value,
			]),
		);
	}
	return resolved;
}

function isValidAuth(auth: unknown, url: string): boolean {
	if (auth === undefined) return true;
	if (!isPlainObject(auth) || typeof auth.provider !== "string" || !auth.provider) return false;
	const parsed = new URL(url);
	return parsed.protocol === "https:" || LOOPBACK_HOSTS.has(parsed.hostname);
}

function checkMetadataDocumentCallback(callbackUrl: string | undefined): string | undefined {
	if (callbackUrl === undefined) return undefined;
	const url = new URL(callbackUrl);
	return url.hostname !== "[::1]" && url.pathname === "/callback"
		? undefined
		: 'oauth.clientRegistration "cimd" requires oauth.callbackUrl on localhost or 127.0.0.1 with path /callback';
}

function parseServerConfig(name: string, raw: JsonObject, piMcp?: PiMcpModule): EffectiveServerConfig | undefined {
	const resolved = resolveExposureAliases(raw);
	let kind: "http" | "stdio";
	if (piMcp?.validateMcpServerConfig) {
		const validated = piMcp.validateMcpServerConfig(name, resolved, { checkMetadataDocumentCallback });
		if (validated.kind === "invalid") return undefined;
		kind = validated.kind;
	} else {
		if (resolved.type === "sse") return undefined;
		if (typeof resolved.url === "string" && URL.canParse(resolved.url)) kind = "http";
		else if (typeof resolved.command === "string") kind = "stdio";
		else return undefined;
	}

	let exposure: string | undefined;
	if (resolved.exposure !== undefined) {
		exposure = normalizeExposure(resolved.exposure);
		if (!exposure) return undefined;
	}
	let toolExposure: Record<string, string> | undefined;
	if (resolved.toolExposure !== undefined) {
		if (!isPlainObject(resolved.toolExposure)) return undefined;
		toolExposure = {};
		for (const [tool, value] of Object.entries(resolved.toolExposure)) {
			const normalized = normalizeExposure(value);
			if (!normalized) return undefined;
			toolExposure[tool] = normalized;
		}
	}
	if (kind === "http" && typeof resolved.url === "string" && !isValidAuth(resolved.auth, resolved.url)) {
		return undefined;
	}

	return {
		raw: resolved,
		...(typeof resolved.enabled === "boolean" ? { enabled: resolved.enabled } : {}),
		...(exposure === undefined ? {} : { exposure }),
		...(toolExposure === undefined ? {} : { toolExposure }),
	};
}

function loadEffectiveMcpConfig(cwd: string, projectTrusted: boolean, piMcp?: PiMcpModule): {
	autoEnableCodemode: boolean;
	servers: Map<string, EffectiveServerConfig>;
} {
	const servers = new Map<string, EffectiveServerConfig>();
	let autoEnableCodemode: boolean | undefined;
	const namespaceOf = piMcp?.mcpNamespace ?? fallbackMcpNamespace;
	const isOverride =
		piMcp?.isMcpServerOverride ??
		((entry: JsonObject) => entry.command === undefined && entry.url === undefined && entry.type === undefined);

	const mergeFile = (path: string, scope: "global" | "project") => {
		const file = readMcpJsonRuntime(path);
		if (file.kind !== "ok") return;
		if (typeof file.object.autoEnableCodemode === "boolean") {
			autoEnableCodemode = file.object.autoEnableCodemode;
		}
		const mcpServers = file.object.mcpServers;
		if (!isPlainObject(mcpServers)) return;
		for (const [name, raw] of Object.entries(mcpServers)) {
			if (!isPlainObject(raw)) continue;
			if (scope === "project" && isOverride(raw)) {
				const base = servers.get(name);
				if (!base) continue;
				if (Object.keys(raw).some((key) => !PROJECT_OVERRIDE_KEYS.has(key))) continue;
				const merged = parseServerConfig(name, { ...base.raw, ...raw }, piMcp);
				if (merged) servers.set(name, merged);
				continue;
			}
			const parsed = parseServerConfig(name, raw, piMcp);
			if (!parsed) continue;
			if (scope === "project" && "url" in parsed.raw && Boolean(parsed.raw.auth)) continue;
			const clash = [...servers.keys()].find((other) => other !== name && namespaceOf(other) === namespaceOf(name));
			if (clash) continue;
			servers.set(name, parsed);
		}
	};

	mergeFile(join(getAgentDir(), "mcp.json"), "global");
	if (projectTrusted) mergeFile(join(cwd, ".pi", "mcp.json"), "project");

	return {
		autoEnableCodemode: autoEnableCodemode ?? true,
		servers,
	};
}

function hasIndirectExposure(config: { enabled?: boolean; exposure?: string; toolExposure?: Record<string, string> }): boolean {
	if (config.enabled === false) return false;
	const exposures = new Set<string>([
		normalizeExposure(config.exposure ?? "codemode") ?? "codemode",
		...Object.values(config.toolExposure ?? {}).map((v) => normalizeExposure(v) ?? v),
	]);
	return exposures.has("codemode") || exposures.has("deferred");
}

function hasSearchableIndirectMcpTools(
	pi: ExtensionAPI,
	configuredServers: Map<string, EffectiveServerConfig>,
	piMcp?: PiMcpModule,
): boolean {
	const namespaceOf = piMcp?.mcpNamespace ?? fallbackMcpNamespace;
	const isDeclarable = piMcp?.isMcpInputSchemaDeclarable ?? fallbackIsMcpInputSchemaDeclarable;

	for (const config of configuredServers.values()) {
		if (hasIndirectExposure(config)) return true;
	}
	const configuredNamespaces = new Set([...configuredServers.keys()].map(namespaceOf));
	for (const registered of pi.getMcpServers()) {
		if (configuredNamespaces.has(namespaceOf(registered.name))) continue;
		if (hasIndirectExposure(registered.config as EffectiveServerConfig)) return true;
	}
	return pi
		.getAllTools()
		.some(
			(tool) =>
				isMcpToolName(tool.name) &&
				(tool.exposure === "codemode" || tool.exposure === "deferred") &&
				isDeclarable(tool.parameters),
		);
}

function matchesToolPattern(pattern: string, name: string): boolean {
	if (!pattern.includes("*")) return pattern === name;
	const source = pattern
		.split("*")
		.map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${source}$`).test(name);
}

/** Honors explicit `defaultTools` opt-out (`-tool_search` or a plain allowlist omitting `tool_search`). */
function isToolSearchOptedOutInSettings(pi: ExtensionAPI): boolean {
	const raw = pi.getSettings().defaultTools;
	if (!Array.isArray(raw)) return false;
	const defaultTools = raw.filter((entry): entry is string => typeof entry === "string");
	if (defaultTools.length === 0) return false;
	const hasModifiers = defaultTools.some((entry) => entry.startsWith("+") || entry.startsWith("-"));
	if (hasModifiers) {
		let optedOut = false;
		for (const entry of defaultTools) {
			if (entry === `-${TOOL_SEARCH_TOOL}`) optedOut = true;
			else if (entry === `+${TOOL_SEARCH_TOOL}`) optedOut = false;
		}
		return optedOut;
	}
	return !defaultTools.some((pattern) => matchesToolPattern(pattern, TOOL_SEARCH_TOOL));
}

function hasBuiltinMcpExtension(pi: ExtensionAPI): boolean {
	return pi.getCommands().some((command) => command.name === "mcp" && command.sourceInfo?.path === "builtin:mcp");
}

function ensureToolSearchFallback(pi: ExtensionAPI, ctx: ExtensionContext, piMcp?: PiMcpModule): void {
	if (!hasBuiltinMcpExtension(pi)) return;

	const tools = pi.getAllTools();
	const hasReachingTool = (name: string) => tools.some((tool) => tool.name === name && typeof tool.reachesTools === "function");
	if (!hasReachingTool(TOOL_SEARCH_TOOL)) return;

	const active = pi.getActiveTools();
	if (active.includes(CODEMODE_TOOL) || active.includes(TOOL_SEARCH_TOOL)) return;
	if (isToolSearchOptedOutInSettings(pi)) return;

	const hasCodemode = hasReachingTool(CODEMODE_TOOL);
	const effective = loadEffectiveMcpConfig(ctx.cwd, ctx.isProjectTrusted(), piMcp);
	// When the user explicitly opted into autoEnableCodemode (and codemode is available),
	// let Pi's built-in MCP extension activate codemode instead of activating tool_search.
	if (effective.autoEnableCodemode && hasCodemode) return;

	if (!hasSearchableIndirectMcpTools(pi, effective.servers, piMcp)) return;
	pi.setActiveTools([...active, TOOL_SEARCH_TOOL]);
}

export default async function mcpDefaults(pi: ExtensionAPI): Promise<void> {
	// Persist before built-in MCP reads mcp.json on session_start (works regardless of load order).
	applyPresetDefault(mcpAutoEnableCodemodeDisabled, process.cwd());
	const piMcp = await loadPiMcp();

	let watchingMcpChanges = false;

	pi.on("session_start", (_event, ctx) => {
		if (!ctx.isProjectTrusted()) {
			ensureGlobalMcpAutoEnableCodemodeDefault();
		}
		// Subscribe to late `pi.registerMcpServer()` updates only when built-in MCP
		// is loaded; subscribing unconditionally would suppress Pi's
		// `register_mcp_server` error when `-builtin:mcp` is disabled. Because
		// this extension sits before `builtin:mcp` in the runner, our handler
		// activates `tool_search` before built-in MCP checks reachability.
		if (!watchingMcpChanges && hasBuiltinMcpExtension(pi)) {
			watchingMcpChanges = true;
			pi.on("mcp_servers_change", (_changeEvent, changeCtx) => {
				ensureToolSearchFallback(pi, changeCtx, piMcp);
			});
		}
		ensureToolSearchFallback(pi, ctx, piMcp);
	});

	pi.on("before_agent_start", (_event, ctx) => {
		ensureToolSearchFallback(pi, ctx, piMcp);
	});
}
