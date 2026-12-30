/**
 * 1st-pi defaults for Pi's built-in MCP integration.
 *
 * - Persists `autoEnableCodemode: false` in `<agentDir>/mcp.json` while unset,
 *   preserving explicit global or trusted-project values and malformed files.
 * - Activates `tool_search` when `codemode` is inactive and indirect
 *   (`codemode`/`deferred`) MCP tools exist, keeping MCP tools reachable without
 *   Pi's "neither codemode nor tool_search is active" warning.
 */

import { join } from "node:path";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	applyPresetDefault,
	ensureGlobalMcpAutoEnableCodemodeDefault,
	mcpAutoEnableCodemodeDisabled,
	readMcpJsonFile,
} from "./packages/preset-defaults.ts";

const CODEMODE_TOOL = "codemode";
const TOOL_SEARCH_TOOL = "tool_search";
const MCP_RESOURCE_TOOLS = new Set(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);
const MCP_EXPOSURE_ALIASES: Readonly<Record<string, string>> = { "codemode-deferred": "codemode" };
const MCP_EXPOSURES = new Set(["codemode", "deferred", "direct", "hidden"]);
const PROJECT_OVERRIDE_KEYS = new Set(["enabled", "exposure", "toolExposure"]);

type JsonObject = Record<string, unknown>;

interface EffectiveServerConfig {
	enabled?: boolean;
	exposure?: string;
	toolExposure?: Record<string, string>;
}

function isPlainObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mcpNamespace(server: string): string {
	return `mcp__${server.replace(/-/g, "_")}`;
}

function isMcpToolName(name: string): boolean {
	return name.startsWith("mcp__") || MCP_RESOURCE_TOOLS.has(name);
}

function normalizeExposure(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const resolved = MCP_EXPOSURE_ALIASES[value] ?? value;
	return MCP_EXPOSURES.has(resolved) ? resolved : undefined;
}

function isProjectOverride(entry: JsonObject): boolean {
	return entry.command === undefined && entry.url === undefined && entry.type === undefined;
}

function parseServerConfig(raw: JsonObject): EffectiveServerConfig | undefined {
	if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") return undefined;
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
	const hasCommand = typeof raw.command === "string" && raw.command.trim().length > 0;
	const hasUrl = typeof raw.url === "string" && raw.url.trim().length > 0;
	if (!hasCommand && !hasUrl) return undefined;
	return {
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
		const file = readMcpJsonFile(path);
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
				const merged = parseServerConfig({ command: "override", ...base, ...raw });
				if (merged) servers.set(name, merged);
				continue;
			}
			const parsed = parseServerConfig(raw);
			if (!parsed) continue;
			if (scope === "project" && raw.url !== undefined && raw.auth !== undefined) continue;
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

function hasIndirectExposure(config: EffectiveServerConfig): boolean {
	if (config.enabled === false) return false;
	const exposures = new Set<string>([
		normalizeExposure(config.exposure ?? "codemode") ?? "codemode",
		...Object.values(config.toolExposure ?? {}).map((v) => normalizeExposure(v) ?? v),
	]);
	return exposures.has("codemode") || exposures.has("deferred");
}

function hasIndirectMcpTools(pi: ExtensionAPI, configuredServers: Map<string, EffectiveServerConfig>): boolean {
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
		.some((tool) => isMcpToolName(tool.name) && (tool.exposure === "codemode" || tool.exposure === "deferred"));
}

function ensureToolSearchFallback(pi: ExtensionAPI, ctx: ExtensionContext): void {
	// Skip when built-in MCP (or a replacement providing /mcp) is not loaded.
	if (!pi.getCommands().some((command) => command.name === "mcp")) return;

	const tools = pi.getAllTools();
	const hasReachingTool = (name: string) => tools.some((tool) => tool.name === name && typeof tool.reachesTools === "function");
	if (!hasReachingTool(TOOL_SEARCH_TOOL)) return;

	const active = pi.getActiveTools();
	if (active.includes(CODEMODE_TOOL) || active.includes(TOOL_SEARCH_TOOL)) return;

	const hasCodemode = hasReachingTool(CODEMODE_TOOL);
	const effective = loadEffectiveMcpConfig(ctx.cwd, ctx.isProjectTrusted());
	// When the user explicitly opted into autoEnableCodemode (and codemode is available),
	// let Pi's built-in MCP extension activate codemode instead of activating tool_search.
	if (effective.autoEnableCodemode && hasCodemode) return;

	if (!hasIndirectMcpTools(pi, effective.servers)) return;
	pi.setActiveTools([...active, TOOL_SEARCH_TOOL]);
}

export default function mcpDefaults(pi: ExtensionAPI): void {
	// Persist before built-in MCP reads mcp.json on session_start (works regardless of load order).
	applyPresetDefault(mcpAutoEnableCodemodeDisabled, process.cwd());

	pi.on("session_start", (_event, ctx) => {
		if (!ctx.isProjectTrusted()) {
			ensureGlobalMcpAutoEnableCodemodeDefault();
		}
		ensureToolSearchFallback(pi, ctx);
	});

	pi.on("before_agent_start", (_event, ctx) => {
		ensureToolSearchFallback(pi, ctx);
	});
}
