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

import { join } from "node:path";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	applyPresetDefault,
	ensureGlobalMcpAutoEnableCodemodeDefault,
	mcpAutoEnableCodemodeDisabled,
	readMcpJsonRuntime,
} from "./packages/preset-defaults.ts";

const CODEMODE_TOOL = "codemode";
const TOOL_SEARCH_TOOL = "tool_search";
const SERVER_NAME_RE = /^[A-Za-z0-9_-]+$/;
const PROPERTY_NAME_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const STATELESS_PROTOCOL_VERSION = "2025-11-25";
const MCP_RESOURCE_TOOLS = new Set(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);
const MCP_EXPOSURE_ALIASES: Readonly<Record<string, string>> = { "codemode-deferred": "codemode" };
const MCP_EXPOSURES = new Set(["codemode", "deferred", "direct", "hidden"]);
const PROJECT_OVERRIDE_KEYS = new Set(["enabled", "exposure", "toolExposure"]);

type JsonObject = Record<string, unknown>;

interface EffectiveServerConfig {
	raw: JsonObject;
	enabled?: boolean;
	exposure?: string;
	toolExposure?: Record<string, string>;
}

function isPlainObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): boolean {
	return isPlainObject(value) && Object.values(value).every((entry) => typeof entry === "string");
}

function mcpNamespace(server: string): string {
	return `mcp__${server.replace(/-/g, "_")}`;
}

function isMcpToolName(name: string): boolean {
	return name.startsWith("mcp__") || MCP_RESOURCE_TOOLS.has(name);
}

/** Mirrors `@earendil-works/pi-mcp`'s `isMcpInputSchemaDeclarable` (which `tool_search` enforces). */
function isMcpInputSchemaDeclarable(schema: unknown): boolean {
	if (Array.isArray(schema)) return schema.every(isMcpInputSchemaDeclarable);
	if (typeof schema !== "object" || schema === null) return true;
	return Object.entries(schema).every(([key, value]) => {
		if (key === "properties" && isPlainObject(value)) {
			return Object.entries(value).every(
				([name, prop]) => PROPERTY_NAME_RE.test(name) && isMcpInputSchemaDeclarable(prop),
			);
		}
		return (
			key === "const" ||
			key === "enum" ||
			key === "default" ||
			key === "examples" ||
			isMcpInputSchemaDeclarable(value)
		);
	});
}

function normalizeExposure(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const resolved = MCP_EXPOSURE_ALIASES[value] ?? value;
	return MCP_EXPOSURES.has(resolved) ? resolved : undefined;
}

function isProjectOverride(entry: JsonObject): boolean {
	return entry.command === undefined && entry.url === undefined && entry.type === undefined;
}

function isValidOAuth(value: unknown): boolean {
	if (value === undefined) return true;
	if (!isPlainObject(value)) return false;
	if (value.clientId !== undefined && typeof value.clientId !== "string") return false;
	if (value.clientSecret !== undefined && typeof value.clientSecret !== "string") return false;
	const port = value.callbackPort;
	if (port !== undefined && (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)) {
		return false;
	}
	if (value.callbackUrl !== undefined) {
		if (typeof value.callbackUrl !== "string" || !URL.canParse(value.callbackUrl)) return false;
		const parsed = new URL(value.callbackUrl);
		if (parsed.protocol !== "http:" || !LOOPBACK_HOSTS.has(parsed.hostname) || parsed.search !== "" || parsed.hash !== "") {
			return false;
		}
		if (parsed.port && port !== undefined && Number(parsed.port) !== port) return false;
	}
	if (value.scope !== undefined && typeof value.scope !== "string") return false;
	if (value.clientName !== undefined && (typeof value.clientName !== "string" || !value.clientName.trim())) {
		return false;
	}
	const registration = value.clientRegistration;
	if (registration !== undefined && registration !== "auto" && registration !== "dcr") {
		if (registration !== "cimd") return false;
		if (value.clientId !== undefined || value.clientName !== undefined) return false;
		if (typeof value.callbackUrl === "string") {
			const parsed = new URL(value.callbackUrl);
			if (parsed.hostname === "[::1]" || parsed.pathname !== "/callback") return false;
		}
	}
	if (value.authServerMetadataUrl !== undefined) {
		if (typeof value.authServerMetadataUrl !== "string" || !URL.canParse(value.authServerMetadataUrl)) return false;
		const parsed = new URL(value.authServerMetadataUrl);
		if (!(parsed.protocol === "https:" || (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)))) {
			return false;
		}
	}
	return true;
}

function isValidAuth(auth: unknown, url: string): boolean {
	if (auth === undefined) return true;
	if (!isPlainObject(auth) || typeof auth.provider !== "string" || !auth.provider) return false;
	const parsed = new URL(url);
	return parsed.protocol === "https:" || LOOPBACK_HOSTS.has(parsed.hostname);
}

/**
 * Mirrors Pi's `validateMcpServerConfig` (`@earendil-works/pi-mcp` +
 * `core/mcp-servers.ts`) so runtime discovery matches the servers Pi accepts.
 */
function parseServerConfig(name: string, raw: JsonObject): EffectiveServerConfig | undefined {
	if (!SERVER_NAME_RE.test(name)) return undefined;
	if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") return undefined;
	if (raw.protocol !== undefined && raw.protocol !== "auto" && raw.protocol !== STATELESS_PROTOCOL_VERSION) {
		return undefined;
	}
	if (raw.description !== undefined && typeof raw.description !== "string") return undefined;
	if (raw.timeout !== undefined && (typeof raw.timeout !== "number" || !(raw.timeout > 0))) return undefined;

	let exposure: string | undefined;
	if (raw.exposure !== undefined) {
		exposure = normalizeExposure(raw.exposure);
		if (!exposure) return undefined;
	}
	let toolExposure: Record<string, string> | undefined;
	if (raw.toolExposure !== undefined) {
		if (!isPlainObject(raw.toolExposure)) return undefined;
		toolExposure = {};
		for (const [tool, value] of Object.entries(raw.toolExposure)) {
			const normalized = normalizeExposure(value);
			if (!normalized) return undefined;
			toolExposure[tool] = normalized;
		}
	}

	const { type, url, command } = raw;
	if (type === "sse") return undefined;

	if (typeof url === "string" && (type === undefined || type === "http" || type === "streamable-http")) {
		if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return undefined;
		if (raw.headers !== undefined && !isStringRecord(raw.headers)) return undefined;
		if (!isValidOAuth(raw.oauth)) return undefined;
		if (!isValidAuth(raw.auth, url)) return undefined;
	} else if (typeof command === "string" && (type === undefined || type === "stdio")) {
		if (raw.args !== undefined && !(Array.isArray(raw.args) && raw.args.every((arg) => typeof arg === "string"))) {
			return undefined;
		}
		if (raw.env !== undefined && !isStringRecord(raw.env)) return undefined;
		if (raw.cwd !== undefined && typeof raw.cwd !== "string") return undefined;
	} else {
		return undefined;
	}

	return {
		raw,
		...(raw.enabled === undefined ? {} : { enabled: raw.enabled }),
		...(exposure === undefined ? {} : { exposure }),
		...(toolExposure === undefined ? {} : { toolExposure }),
	};
}

function loadEffectiveMcpConfig(cwd: string, projectTrusted: boolean): {
	autoEnableCodemode: boolean;
	servers: Map<string, EffectiveServerConfig>;
} {
	const servers = new Map<string, EffectiveServerConfig>();
	let autoEnableCodemode: boolean | undefined;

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
			if (scope === "project" && isProjectOverride(raw)) {
				const base = servers.get(name);
				if (!base) continue;
				if (Object.keys(raw).some((key) => !PROJECT_OVERRIDE_KEYS.has(key))) continue;
				const merged = parseServerConfig(name, { ...base.raw, ...raw });
				if (merged) servers.set(name, merged);
				continue;
			}
			const parsed = parseServerConfig(name, raw);
			if (!parsed) continue;
			if (scope === "project" && "url" in raw && Boolean(raw.auth)) continue;
			const clash = [...servers.keys()].find((other) => other !== name && mcpNamespace(other) === mcpNamespace(name));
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

function hasSearchableIndirectMcpTools(pi: ExtensionAPI, configuredServers: Map<string, EffectiveServerConfig>): boolean {
	for (const config of configuredServers.values()) {
		if (hasIndirectExposure(config)) return true;
	}
	const configuredNamespaces = new Set([...configuredServers.keys()].map(mcpNamespace));
	for (const registered of pi.getMcpServers()) {
		if (configuredNamespaces.has(mcpNamespace(registered.name))) continue;
		if (hasIndirectExposure(registered.config as EffectiveServerConfig)) return true;
	}
	return pi
		.getAllTools()
		.some(
			(tool) =>
				isMcpToolName(tool.name) &&
				(tool.exposure === "codemode" || tool.exposure === "deferred") &&
				isMcpInputSchemaDeclarable(tool.parameters),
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

function ensureToolSearchFallback(pi: ExtensionAPI, ctx: ExtensionContext): void {
	if (!hasBuiltinMcpExtension(pi)) return;

	const tools = pi.getAllTools();
	const hasReachingTool = (name: string) => tools.some((tool) => tool.name === name && typeof tool.reachesTools === "function");
	if (!hasReachingTool(TOOL_SEARCH_TOOL)) return;

	const active = pi.getActiveTools();
	if (active.includes(CODEMODE_TOOL) || active.includes(TOOL_SEARCH_TOOL)) return;
	if (isToolSearchOptedOutInSettings(pi)) return;

	const hasCodemode = hasReachingTool(CODEMODE_TOOL);
	const effective = loadEffectiveMcpConfig(ctx.cwd, ctx.isProjectTrusted());
	// When the user explicitly opted into autoEnableCodemode (and codemode is available),
	// let Pi's built-in MCP extension activate codemode instead of activating tool_search.
	if (effective.autoEnableCodemode && hasCodemode) return;

	if (!hasSearchableIndirectMcpTools(pi, effective.servers)) return;
	pi.setActiveTools([...active, TOOL_SEARCH_TOOL]);
}

export default function mcpDefaults(pi: ExtensionAPI): void {
	// Persist before built-in MCP reads mcp.json on session_start (works regardless of load order).
	applyPresetDefault(mcpAutoEnableCodemodeDisabled, process.cwd());

	let watchingMcpChanges = false;

	pi.on("session_start", (_event, ctx) => {
		if (!ctx.isProjectTrusted()) {
			ensureGlobalMcpAutoEnableCodemodeDefault();
		}
		// Subscribe to late `pi.registerMcpServer()` updates only when an MCP
		// connector is loaded; subscribing unconditionally would suppress Pi's
		// `register_mcp_server` error when `-builtin:mcp` is disabled. Because
		// this extension sits before `builtin:mcp` in the runner, our handler
		// activates `tool_search` before built-in MCP checks reachability.
		if (!watchingMcpChanges && hasBuiltinMcpExtension(pi)) {
			watchingMcpChanges = true;
			pi.on("mcp_servers_change", (_changeEvent, changeCtx) => {
				ensureToolSearchFallback(pi, changeCtx);
			});
		}
		ensureToolSearchFallback(pi, ctx);
	});

	pi.on("before_agent_start", (_event, ctx) => {
		ensureToolSearchFallback(pi, ctx);
	});
}
