// Preset smoke test: loads 1st-pi through the Pi SDK in isolated agent dirs,
// without network or model calls.
//
//   npm run smoke                  run every scenario
//   npm run smoke -- --update      also rewrite scripts/smoke-surface.json
//
// Each scenario runs in its own child process because several packages cache
// config paths at module scope.
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const surfacePath = join(root, "scripts/smoke-surface.json");

const writeJson = (path, value) => {
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Load preset TypeScript modules through Pi's own jiti, exactly as Pi loads extensions.
// Resolve it from Pi's package so nested and hoisted npm layouts both work.
const importTs = async (relativePath) => {
  const requireFromPi = createRequire(join(root, "node_modules/@earendil-works/pi-coding-agent/package.json"));
  const jitiDir = dirname(requireFromPi.resolve("jiti/package.json"));
  const { createJiti } = await import(pathToFileURL(join(jitiDir, "lib/jiti.mjs")).href);
  return createJiti(import.meta.url).import(join(root, relativePath));
};

const activeSessions = [];
const BUILTIN_EXTENSION_PATHS = ["builtin:codemode", "builtin:tool-search", "builtin:mcp"];

async function openSession(cwd, bindings = {}, options = {}) {
  const sdk = await import(pathToFileURL(join(root, "node_modules/@earendil-works/pi-coding-agent/dist/index.js")).href);
  const agentDir = sdk.getAgentDir();
  const eventBus = sdk.createEventBus();
  const settingsManager = sdk.SettingsManager.create(cwd, agentDir, options.projectTrusted === undefined ? undefined : { projectTrusted: options.projectTrusted });
  const builtinPaths = options.builtinExtensionPaths ?? BUILTIN_EXTENSION_PATHS;
  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    eventBus,
    noExtensions: true,
    additionalExtensionPaths: [root, ...builtinPaths],
    extensionFactories: [
      { name: "codemode", factory: sdk.createCodemodeExtension(), replaceable: true, builtin: true },
      { name: "tool-search", factory: sdk.createToolSearchExtension(), replaceable: true, builtin: true },
      { name: "mcp", factory: sdk.createMcpExtension(), replaceable: true, builtin: true },
      ...(options.extraExtensionFactories ?? []),
    ],
  });
  await resourceLoader.reload();
  const { session } = await sdk.createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    sessionManager: sdk.SessionManager.inMemory(),
    ...(options.tools ? { tools: options.tools } : {}),
  });
  activeSessions.push(session);
  await session.bindExtensions(bindings);
  return { session, eventBus, agentDir, extensions: resourceLoader.getExtensions() };
}

async function closeActiveSessions() {
  while (activeSessions.length > 0) {
    const session = activeSessions.pop();
    try {
      await session.extensionRunner?.emit({ type: "session_shutdown", reason: "quit" });
    } catch {}
    try {
      session.dispose();
    } catch {}
  }
}

async function waitForTools(session, expectedNames, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const registered = new Set(session.getAllTools().map((t) => t.name));
    if (expectedNames.every((name) => registered.has(name))) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

// Exclusive TUI surfaces and the one extension allowed to set each. setStatus and
// setWidget are shared by key, so only the keys listed as `setStatus:<key>` are exclusive.
const TUI_OWNERS = {
  setFooter: "pi-everforest-tui",
  setEditorComponent: "pi-everforest-tui",
  setWorkingIndicator: "pi-everforest-tui",
  "setStatus:everforest-tui": "pi-everforest-tui",
  setHeader: "extensions/custom-header.ts",
  setTitle: "pi-autoname",
};

/** The package (or preset file) of the first extension frame on the current stack. */
function callerOwner(stack) {
  for (const line of stack.split("\n").slice(2)) {
    const pkg = line.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (pkg && !pkg.startsWith("@earendil-works/")) return pkg;
    const local = line.includes(root) ? line.match(/(extensions\/[^:)]+)/)?.[1] : undefined;
    if (local) return local;
  }
  return "unknown";
}

/** A TUI-mode UI context that records which extension calls each UI setter. */
async function recordingTuiContext() {
  const themeModule = join(root, "node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js");
  const { initTheme, theme } = await import(pathToFileURL(themeModule).href);
  initTheme("dark");
  const calls = new Map();
  const record = (surface) => {
    const owners = calls.get(surface) ?? new Set();
    owners.add(callerOwner(new Error().stack));
    calls.set(surface, owners);
  };
  let editorFactory;
  const ui = {
    select: async () => undefined, confirm: async () => false, input: async () => undefined, notify: () => {},
    onTerminalInput: () => () => {}, setWorkingMessage: () => {}, setWorkingVisible: () => {},
    setHiddenThinkingLabel: () => {}, setWidget: () => {}, custom: async () => undefined, pasteToEditor: () => {},
    setEditorText: () => {}, getEditorText: () => "", editor: async () => undefined, addAutocompleteProvider: () => {},
    getAllThemes: () => [], getTheme: () => undefined, setTheme: () => ({ success: false }),
    getToolsExpanded: () => false, setToolsExpanded: () => {},
    get theme() { return theme; },
    getEditorComponent: () => editorFactory,
    setFooter: () => record("setFooter"),
    setWorkingIndicator: () => record("setWorkingIndicator"),
    setHeader: () => record("setHeader"),
    setTitle: () => record("setTitle"),
    setStatus: (key) => record(`setStatus:${key}`),
    setEditorComponent: (factory) => { editorFactory = factory; record("setEditorComponent"); },
  };
  return { ui, calls };
}

/** Starts `/plan` immediately (before MCP finishes connecting), then runs Pi's turn boundary so pending direct MCP tools connect and resolve Plan's policy. */
async function startPlan(cwd) {
  const { ui } = await recordingTuiContext();
  const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
  await session.prompt("/plan start");
  await session.extensionRunner.emitBeforeAgentStart({ messageType: "user", prompt: "inspect" }, { sections: {} });
  await session.extensionRunner.emitContext([]);
  return {
    session,
    call: (toolName, input) => session.extensionRunner.emitToolCall({ type: "tool_call", toolName, toolCallId: `smoke-${toolName}-${JSON.stringify(input)}`, input }),
  };
}

const text = (result) => result.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

/** Scenario bodies run inside the child process and return a list of failures. */
const scenarios = {
  async fresh({ cwd }) {
    const failures = [];
    const { session, eventBus, extensions } = await openSession(cwd);
    const expectedExtensions = [
      ...readJson(join(root, "package.json")).pi.extensions.map((p) => resolve(root, p)),
      ...BUILTIN_EXTENSION_PATHS,
    ];
    const loaded = extensions.extensions.map((e) => e.path);
    if (extensions.errors.length > 0) failures.push(`extension errors: ${JSON.stringify(extensions.errors)}`);
    if (JSON.stringify(loaded) !== JSON.stringify(expectedExtensions)) failures.push(`loaded extensions differ from package.json: ${JSON.stringify(loaded)}`);
    if (!(await waitForTools(session, ["mcp__readseek__def", "mcp__readseek__refs", "mcp__readseek__search"]))) {
      failures.push("readseek MCP navigation tools did not register within timeout");
    }

    const tools = session.getAllTools();
    const names = tools.map((t) => t.name);
    const duplicates = names.filter((n, i) => names.indexOf(n) !== i);
    if (duplicates.length > 0) failures.push(`duplicate tool owners: ${duplicates.join(", ")}`);
    // Ownership is part of the reviewed surface snapshot: one `tool -> source` line per tool.
    const owners = tools.map((t) => `${t.name} -> ${t.sourceInfo?.path?.replace(`${root}/`, "") ?? "missing"}`).sort();

    // Guidelines are what the model actually reads; catch adapter/upstream drift.
    for (const t of tools) {
      for (const guideline of t.promptGuidelines ?? []) {
        if (guideline.startsWith(`${t.name}: ${t.name}:`)) failures.push(`${t.name} guideline has a doubled prefix: ${guideline.slice(0, 80)}`);
        if (/prefer readSeek_grep over grep/i.test(guideline)) failures.push(`${t.name} guideline contradicts FFF grep ownership: ${guideline.slice(0, 80)}`);
      }
    }

    const { PERSISTED_PRESET_DEFAULTS } = await importTs("extensions/packages/preset-defaults.ts");
    for (const preset of PERSISTED_PRESET_DEFAULTS) {
      const actual = JSON.stringify(preset.read(cwd));
      if (actual !== JSON.stringify(preset.value)) failures.push(`fresh ${preset.id}=${actual}, expected preset default ${JSON.stringify(preset.value)}`);
    }

    const ping = await new Promise((done) => {
      const timer = setTimeout(() => done(undefined), 5000);
      eventBus.on("subagents:rpc:ping:reply:smoke", (reply) => { clearTimeout(timer); done(reply); });
      eventBus.emit("subagents:rpc:ping", { requestId: "smoke" });
    });
    if (ping?.data?.version !== 2) failures.push(`subagents RPC ping returned ${JSON.stringify(ping)}, pi-tasks expects protocol 2`);

    const commands = session.extensionRunner.getRegisteredCommands().map((c) => c.name).sort();
    return { failures, surface: { tools: [...names].sort(), activeTools: session.getActiveToolNames().sort(), commands, owners } };
  },

  // Every persisted default receives an explicit non-default user value; none may
  // be overwritten, unrelated keys must survive, and the explicit choices must take effect.
  async preserve({ cwd }) {
    const { session, agentDir } = await openSession(cwd);
    const failures = [];
    const { PERSISTED_PRESET_DEFAULTS } = await importTs("extensions/packages/preset-defaults.ts");
    const ids = PERSISTED_PRESET_DEFAULTS.map((preset) => preset.id);
    if (JSON.stringify(Object.keys(EXPLICIT).sort()) !== JSON.stringify([...ids].sort())) failures.push(`EXPLICIT does not cover every preset default: ${ids.join(", ")}`);
    for (const preset of PERSISTED_PRESET_DEFAULTS) {
      const actual = JSON.stringify(preset.read(cwd));
      if (actual !== JSON.stringify(EXPLICIT[preset.id])) failures.push(`explicit ${preset.id} changed to ${actual}`);
    }
    if (readJson(join(agentDir, "subagents.json")).keep !== "me") failures.push("unrelated subagents.json keys lost");
    if (readJson(join(agentDir, "mcp.json")).keep !== "me") failures.push("unrelated mcp.json keys lost");
    if (existsSync(join(process.env.HOME, ".pi/agent/settings.json"))) failures.push("readseek default written globally despite a project-level choice");
    if (existsSync(join(agentDir, "pi-fff.json"))) failures.push("pi-fff.json written despite PI_FFF_MODE");
    const owner = (name) => session.getAllTools().find((t) => t.name === name)?.sourceInfo?.path;
    for (const name of ["grep", "read"]) {
      if (owner(name) !== `builtin:${name}`) failures.push(`explicit choice ignored: ${name} owned by ${owner(name)}`);
    }
    const planned = await (await startPlan(cwd)).call("ls", { path: cwd });
    if (!planned?.block) failures.push("explicit defaultPlanTools [] ignored: Plan allowed ls");
    return { failures };
  },

  // Upgrading from v0.6.2's persisted defaultPlanTools translates the three retired
  // readSeek_def/refs/search names to mcp__readseek__* while preserving unrelated keys.
  async planModeUpgrade({ cwd }) {
    const failures = [];
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    const { session, call } = await startPlan(cwd);
    const saved = readJson(join(agentDir, "pi-plan-mode.json"));
    if (saved.thinkingLevel !== "low") failures.push(`unrelated thinkingLevel lost: ${JSON.stringify(saved)}`);
    for (const retired of ["readSeek_def", "readSeek_refs", "readSeek_search"]) {
      if (saved.defaultPlanTools?.includes(retired)) failures.push(`retired ${retired} left in pi-plan-mode.json`);
    }
    for (const migrated of ["mcp__readseek__def", "mcp__readseek__refs", "mcp__readseek__search"]) {
      if (!saved.defaultPlanTools?.includes(migrated)) failures.push(`missing migrated ${migrated} in pi-plan-mode.json`);
    }
    if (!session.getAllTools().some((t) => t.name === "mcp__readseek__def")) {
      failures.push("mcp__readseek__def was not registered after before_agent_start");
    }
    const result = await call("mcp__readseek__def", { name: "greet" });
    if (result?.block) failures.push(`upgraded Plan mode blocked mcp__readseek__def: ${result.reason}`);
    return { failures };
  },

  // Migration must not grow an accepted <=64 KiB pi-plan-mode.json past upstream's
  // 65,536-byte limit and cause pi-plan-mode to reject the user's whole settings file.
  async planModeUpgradeOversize({ cwd }) {
    const failures = [];
    const settingsPath = join(process.env.PI_CODING_AGENT_DIR, "pi-plan-mode.json");
    const before = readFileSync(settingsPath);
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    await session.prompt("/plan start");
    if (!readFileSync(settingsPath).equals(before)) failures.push("near-64KiB pi-plan-mode.json was rewritten past upstream byte cap");
    if (warnings.some((w) => /65536|invalid|ignored/i.test(w))) failures.push(`upstream rejected settings after startup: ${warnings.join("; ")}`);
    return { failures };
  },

  // Migration must leave invalid UTF-8 bytes in pi-plan-mode.json byte-for-byte
  // untouched instead of decoding lossily into U+FFFD replacement text.
  async planModeUpgradeInvalidUtf8({ cwd }) {
    const failures = [];
    const settingsPath = join(process.env.PI_CODING_AGENT_DIR, "pi-plan-mode.json");
    const before = readFileSync(settingsPath);
    await openSession(cwd);
    if (!readFileSync(settingsPath).equals(before)) failures.push("invalid UTF-8 pi-plan-mode.json was rewritten");
    return { failures };
  },

  // Migration must leave well-formed JSON that fails upstream's schema check
  // (e.g. an invalid thinkingLevel) byte-for-byte untouched.
  async planModeUpgradeInvalidShape({ cwd }) {
    const failures = [];
    const settingsPath = join(process.env.PI_CODING_AGENT_DIR, "pi-plan-mode.json");
    const before = readFileSync(settingsPath);
    await openSession(cwd);
    if (!readFileSync(settingsPath).equals(before)) failures.push("invalid-shape pi-plan-mode.json was rewritten");
    return { failures };
  },

  // A legacy <agentDir>/plan-mode.json is pi-plan-mode's settings while the canonical
  // file is missing: the preset must not create a canonical file that shadows it.
  async planModeLegacy({ cwd }) {
    const failures = [];
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    await startPlan(cwd);
    if (existsSync(join(agentDir, "pi-plan-mode.json"))) failures.push("pi-plan-mode.json created beside a legacy plan-mode.json");
    const legacy = readJson(join(agentDir, "plan-mode.json"));
    if (JSON.stringify(legacy) !== JSON.stringify(LEGACY_PLAN_MODE)) failures.push(`legacy plan-mode.json changed: ${JSON.stringify(legacy)}`);
    return { failures };
  },

  // pi-plan-mode refuses a settings path that is not a regular file (O_NOFOLLOW);
  // the preset must not write through a symlinked pi-plan-mode.json into its target.
  async planModeSymlink({ cwd }) {
    await startPlan(cwd);
    const target = join(process.env.HOME, "dotfiles-plan-mode.json");
    const after = readFileSync(target, "utf8");
    return { failures: after === `${JSON.stringify(LINKED_PLAN_MODE, null, 2)}\n` ? [] : [`symlink target rewritten: ${after}`] };
  },

  // A nonregular Plan settings entry must never be opened: pi-plan-mode's own open is
  // O_NOFOLLOW + nonblocking and keeps only regular files, so such an entry is inert.
  // A FIFO (or a symlink to one) blocks any plain read or write of it forever.
  async planModeNonRegular({ cwd }) {
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    const fifo = join(process.env.HOME, "fifo-settings"); // created by the setup
    // No mkfifo (Windows): nothing was planted, so there is no fixture to assert on.
    if (!existsSync(fifo)) return { failures: [], skipped: "mkfifo unavailable" };
    const before = lstatSync(fifo);
    const linkBefore = lstatSync(join(agentDir, "pi-plan-mode.json"));
    const started = Date.now();
    await startPlan(cwd);
    const elapsed = Date.now() - started;
    const failures = [];
    const after = lstatSync(fifo);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) failures.push("the FIFO was written during startup");
    // The symlink must survive as the same link: a replaced entry means the preset wrote through it.
    const link = lstatSync(join(agentDir, "pi-plan-mode.json"));
    if (!link.isSymbolicLink() || link.ino !== linkBefore.ino) failures.push("the symlinked settings entry was replaced");
    if (existsSync(join(agentDir, "plan-mode.json"))) failures.push("a legacy plan-mode.json appeared beside the symlink");
    if (elapsed > STARTUP_DEADLINE_MS) failures.push(`startup took ${elapsed}ms; a nonregular settings read blocked it`);
    return { failures };
  },

  // An explicit project-level choice must stop the preset from writing globally.
  async project({ cwd }) {
    const { agentDir } = await openSession(cwd);
    const failures = [];
    if (existsSync(join(agentDir, "subagents.json"))) failures.push(`global subagents.json written despite project choice: ${readFileSync(join(agentDir, "subagents.json"), "utf8")}`);
    if (existsSync(join(agentDir, "mcp.json"))) failures.push(`global mcp.json written despite project choice: ${readFileSync(join(agentDir, "mcp.json"), "utf8")}`);
    return { failures };
  },

  // A malformed user config file is left byte-for-byte untouched.
  async malformed({ cwd }) {
    await openSession(cwd);
    const failures = [];
    for (const path of [
      join(process.env.PI_CODING_AGENT_DIR, "pi-fff.json"),
      join(process.env.PI_CODING_AGENT_DIR, "mcp.json"),
      join(process.env.HOME, ".pi/agent/settings.json"),
    ]) {
      if (readFileSync(path, "utf8") !== MALFORMED) failures.push(`malformed ${path} was rewritten`);
    }
    return { failures };
  },

  // With an indirect (default `codemode` exposure) MCP server and unset
  // `autoEnableCodemode`, 1st-pi persists `autoEnableCodemode: false`, keeps
  // `codemode` inactive, activates `tool_search` without warning, and
  // `tool_search` can discover and load the server's tool.
  async mcpFallback({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session, agentDir } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    const saved = readJson(join(agentDir, "mcp.json"));
    if (saved.autoEnableCodemode !== false) failures.push(`expected autoEnableCodemode=false in mcp.json, got ${JSON.stringify(saved.autoEnableCodemode)}`);
    if (!saved.mcpServers?.dummy) failures.push("existing mcpServers.dummy was lost");
    const active = session.getActiveToolNames();
    if (active.includes("codemode")) failures.push("codemode was activated despite default autoEnableCodemode=false");
    if (!active.includes("tool_search")) failures.push("tool_search was not activated as fallback for indirect MCP tools");
    if (!(await waitForTools(session, ["mcp__dummy__ping"]))) {
      failures.push("mock MCP server tool mcp__dummy__ping did not register within timeout");
    } else {
      const searchTool = session.state.tools.find((t) => t.name === "tool_search");
      const found = await searchTool.execute("ts1", { query: "ping" });
      if (!text(found).includes("mcp__dummy__ping")) failures.push(`tool_search did not load mcp__dummy__ping: ${text(found)}`);
      if (!session.getActiveToolNames().includes("mcp__dummy__ping")) failures.push("mcp__dummy__ping was not activated after tool_search");
      const pingTool = session.state.tools.find((t) => t.name === "mcp__dummy__ping");
      const pong = await pingTool.execute("p1", {});
      if (pong.isError || !text(pong).includes("pong")) failures.push(`mcp__dummy__ping call failed: ${text(pong)}`);
    }
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected unreachable-MCP warning: ${warnings.join("; ")}`);
    return { failures };
  },

  // A direct MCP tool demoted to codemode because providers reject its parameter
  // names cannot be loaded by tool_search; 1st-pi must not falsely activate
  // tool_search for it while keeping codemode off under autoEnableCodemode=false.
  async mcpDemotedDirectTool({ cwd }) {
    const failures = [];
    const { ui } = await recordingTuiContext();
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    if (!(await waitForTools(session, ["mcp__dummy__ping"]))) {
      return { failures: ["demoted MCP tool mcp__dummy__ping did not register within timeout"] };
    }
    await session.extensionRunner.emitBeforeAgentStart({ messageType: "user", prompt: "check" }, { sections: {} });
    const active = session.getActiveToolNames();
    if (active.includes("tool_search")) failures.push("tool_search was falsely activated for a non-declarable demoted MCP tool");
    if (active.includes("codemode")) failures.push("codemode was activated despite autoEnableCodemode=false");
    return { failures };
  },

  // Explicit `defaultTools: [1, "-tool_search"]` ignores non-string entries like
  // Pi's SettingsManager and opts out of the preset's tool_search fallback.
  async mcpOptOutToolSearch({ cwd }) {
    const failures = [];
    const errors = [];
    const { ui } = await recordingTuiContext();
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui", onError: (e) => errors.push(`${e.extensionPath} ${e.event}: ${e.error}`) });
    if (errors.length > 0) failures.push(`unexpected extension errors: ${errors.join("; ")}`);
    if (session.getActiveToolNames().includes("tool_search")) failures.push("tool_search activated despite defaultTools: [1, \"-tool_search\"]");
    if (session.getActiveToolNames().includes("codemode")) failures.push("codemode activated despite autoEnableCodemode=false");
    return { failures };
  },

  // A global mcp.json with explicit autoEnableCodemode=false, a healthy server,
  // and an invalid UTF-8 byte in an unrelated string stays byte-identical on
  // disk while runtime discovery still matches Pi and activates tool_search.
  async mcpInvalidUtf8Runtime({ cwd }) {
    const failures = [];
    const warnings = [];
    const path = join(process.env.PI_CODING_AGENT_DIR, "mcp.json");
    const before = readFileSync(path);
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    if (!readFileSync(path).equals(before)) failures.push("invalid UTF-8 mcp.json was rewritten");
    if (!(await waitForTools(session, ["mcp__dummy__ping"]))) failures.push("mcp__dummy__ping did not register");
    const active = session.getActiveToolNames();
    if (!active.includes("tool_search")) failures.push("tool_search did not activate for Pi-accepted mcp.json with invalid UTF-8 in unrelated string");
    if (active.includes("codemode")) failures.push("codemode activated despite explicit autoEnableCodemode=false");
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected warning: ${warnings.join("; ")}`);
    return { failures };
  },

  // Explicit stateless protocol accepted by the installed Pi's @earendil-works/pi-mcp
  // must activate tool_search at startup without an unreachable warning, while a
  // rejected protocol string must not activate tool_search.
  async mcpStatelessProtocol({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    if (!session.getActiveToolNames().includes("tool_search")) failures.push("tool_search did not activate at startup for valid stateless protocol server");
    if (!(await waitForTools(session, ["mcp__dummy__ping"]))) failures.push("stateless protocol MCP server did not register mcp__dummy__ping");
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected unreachable warning: ${warnings.join("; ")}`);
    return { failures };
  },
  // A rejected project entry (legacy `type: "sse"`) must not mask a valid global
  // stdio server in the preset's runtime view.
  async mcpInvalidProjectOverride({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    if (!session.getActiveToolNames().includes("tool_search")) failures.push("tool_search did not activate at session_start despite valid global server");
    if (!(await waitForTools(session, ["mcp__dummy__ping"]))) failures.push("global dummy server did not connect");
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected warning: ${warnings.join("; ")}`);
    return { failures };
  },

  // Late `pi.registerMcpServer()` after startup must activate tool_search before
  // built-in MCP's reachability check so no unreachable warning is shown.
  async mcpLateRegistration({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const lateServer = { command: process.execPath, args: [join(process.env.HOME, "mock-mcp-server.mjs")] };
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" }, {
      extraExtensionFactories: [{
        name: "late-mcp-test",
        factory: (pi) => {
          pi.registerCommand("register-late-mcp", {
            description: "Register an indirect MCP server after startup",
            handler: async () => { pi.registerMcpServer("late", lateServer); },
          });
        },
      }],
    });
    if (session.getActiveToolNames().includes("tool_search")) failures.push("tool_search activated before any indirect server existed");
    await session.prompt("/register-late-mcp");
    if (!(await waitForTools(session, ["mcp__late__ping"]))) {
      failures.push("late MCP server tool mcp__late__ping did not register within timeout");
    } else {
      if (!session.getActiveToolNames().includes("tool_search")) failures.push("tool_search did not activate on late MCP server registration");
      if (session.getActiveToolNames().includes("codemode")) failures.push("codemode activated on late MCP server registration");
      const found = await session.state.tools.find((t) => t.name === "tool_search").execute("ts-late", { query: "ping" });
      if (!text(found).includes("mcp__late__ping")) failures.push(`tool_search did not find mcp__late__ping: ${text(found)}`);
      const pong = await session.state.tools.find((t) => t.name === "mcp__late__ping").execute("p-late", {});
      if (pong.isError || !text(pong).includes("pong")) failures.push(`late mcp__late__ping failed: ${text(pong)}`);
    }
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected unreachable warning on late registration: ${warnings.join("; ")}`);
    return { failures };
  },

  // When builtin:mcp is disabled, an unrelated extension registering `/mcp`
  // must not trick mcp-defaults into subscribing to `mcp_servers_change` and
  // suppressing Pi's `register_mcp_server` error.
  async mcpDisabledWithCustomCommand({ cwd }) {
    const failures = [];
    const errors = [];
    const { ui } = await recordingTuiContext();
    const { session } = await openSession(cwd, {
      uiContext: ui,
      mode: "tui",
      onError: (e) => errors.push(`${e.event}: ${e.error}`),
    }, {
      builtinExtensionPaths: ["builtin:codemode", "builtin:tool-search"],
      extraExtensionFactories: [{
        name: "fake-mcp-cmd",
        factory: (pi) => {
          pi.registerCommand("mcp", { description: "Unrelated /mcp command", handler: async () => {} });
        },
      }],
    });
    if (!errors.some((e) => e.includes("register_mcp_server"))) {
      failures.push(`expected register_mcp_server error without builtin:mcp, got: ${JSON.stringify(errors)}`);
    }
    if (session.getActiveToolNames().includes("tool_search")) {
      failures.push("tool_search activated even though builtin:mcp is disabled");
    }
    return { failures };
  },

  // Explicit `autoEnableCodemode: true` preserves codemode activation and does
  // not activate tool_search alongside it.
  async mcpExplicitAutoEnableCodemode({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session, agentDir } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    if (readJson(join(agentDir, "mcp.json")).autoEnableCodemode !== true) failures.push("explicit autoEnableCodemode=true was overwritten");
    const active = session.getActiveToolNames();
    if (!active.includes("codemode")) failures.push("explicit autoEnableCodemode=true did not activate codemode");
    if (active.includes("tool_search")) failures.push("tool_search was unexpectedly activated while explicit autoEnableCodemode=true activated codemode");
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected warning: ${warnings.join("; ")}`);
    return { failures };
  },

  // Explicit `--tools +codemode` stays active and does not activate tool_search,
  // while unset `autoEnableCodemode` still defaults to false in mcp.json.
  async mcpExplicitCodemodeTool({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session, agentDir } = await openSession(cwd, { uiContext: ui, mode: "tui" }, { tools: ["+codemode"] });
    if (readJson(join(agentDir, "mcp.json")).autoEnableCodemode !== false) failures.push("expected default autoEnableCodemode=false in mcp.json");
    const active = session.getActiveToolNames();
    if (!active.includes("codemode")) failures.push("explicit --tools +codemode did not stay active");
    if (active.includes("tool_search")) failures.push("tool_search was unexpectedly activated while codemode was explicitly active");
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected warning: ${warnings.join("; ")}`);
    return { failures };
  },

  // An untrusted project's `.pi/mcp.json` cannot suppress the global default or
  // enable codemode for global MCP servers.
  async mcpUntrustedProject({ cwd }) {
    const failures = [];
    const warnings = [];
    const { ui } = await recordingTuiContext();
    ui.notify = (message, level) => { if (level === "warning" || level === "error") warnings.push(message); };
    const { session, agentDir } = await openSession(cwd, { uiContext: ui, mode: "tui" }, { projectTrusted: false });
    if (readJson(join(agentDir, "mcp.json")).autoEnableCodemode !== false) failures.push("untrusted project suppressed global autoEnableCodemode=false");
    const active = session.getActiveToolNames();
    if (active.includes("codemode")) failures.push("untrusted project enabled codemode");
    if (!active.includes("tool_search")) failures.push("tool_search fallback did not activate in untrusted project");
    if (warnings.some((w) => /neither is active/i.test(w))) failures.push(`unexpected warning: ${warnings.join("; ")}`);
    return { failures };
  },

  // A non-boolean `autoEnableCodemode` in mcp.json is invalid user config and
  // must stay byte-for-byte untouched.
  async mcpInvalidConfig({ cwd }) {
    const path = join(process.env.PI_CODING_AGENT_DIR, "mcp.json");
    const before = readFileSync(path);
    await openSession(cwd);
    return { failures: readFileSync(path).equals(before) ? [] : ["invalid mcp.json autoEnableCodemode was rewritten"] };
  },

  // Large-window models (>= 500k) trigger proactive compaction at
  // min(300_000, floor(contextWindow * 0.5)) without aborting multi-turn tool
  // loops, while models < 500k stay untouched and failed/cancelled compactions
  // back off instead of looping.
  async largeContextCompaction({ cwd }) {
    const failures = [];
    const { createAssistantMessageEventStream } = await import(
      pathToFileURL(join(root, "node_modules/@earendil-works/pi-ai/dist/index.js")).href
    );

    async function runProbe({ contextWindow, modelId, turns, cancelFirst = false, sendFollowUpInSettled = false }) {
      let turnIndex = 0;
      let agentTurns = 0;
      let compactCalls = 0;
      let settledAborted = null;
      let followUpQueued = false;
      const providerId = "smoke-large";
      const { session } = await openSession(cwd, {}, {
        extraExtensionFactories: [{
          name: "smoke-large-provider",
          factory: (pi) => {
            pi.registerProvider(providerId, {
              baseUrl: "http://127.0.0.1:1",
              api: "anthropic-messages",
              apiKey: "smoke-key",
              models: [{
                id: modelId, name: modelId, reasoning: false, input: ["text"],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow, maxTokens: 8192,
              }],
              streamSimple: (_model, context, opts) => {
                // Background helpers (such as pi-autoname) send a 1-message request with
                // maxTokens=2000; agent turns always carry the conversation history (> 1 message).
                const isAgentCall = opts?.maxTokens !== 2000 && Array.isArray(context?.messages) && context.messages.length > 1;
                const stream = createAssistantMessageEventStream();
                if (!isAgentCall) {
                  queueMicrotask(() => {
                    stream.push({
                      type: "done",
                      reason: "stop",
                      message: {
                        role: "assistant", content: [{ type: "text", text: "Smoke Session" }],
                        api: "anthropic-messages", provider: providerId, model: modelId,
                        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                        stopReason: "stop", timestamp: Date.now(),
                      },
                    });
                  });
                  return stream;
                }
                const spec = turns[Math.min(turnIndex, turns.length - 1)];
                turnIndex++;
                queueMicrotask(() => {
                  const content = spec.toolCall
                    ? [{ type: "toolCall", id: `tc-${turnIndex}`, name: "ls", arguments: { path: cwd } }]
                    : [{ type: "text", text: `reply-${turnIndex} ${"x".repeat(400)}` }];
                  const msg = {
                    role: "assistant", content, api: "anthropic-messages", provider: providerId, model: modelId,
                    usage: {
                      input: spec.tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: spec.tokens,
                      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                    },
                    stopReason: spec.toolCall ? "toolUse" : "stop",
                    timestamp: Date.now(),
                  };
                  stream.push({ type: "done", reason: msg.stopReason, message: msg });
                });
                return stream;
              },
            });
            pi.on("session_start", async (_e, ctx) => {
              const m = ctx.modelRegistry.find(providerId, modelId);
              if (m) await pi.setModel(m);
            });
            pi.on("turn_end", () => { agentTurns++; });
            pi.on("agent_settled", (e) => {
              settledAborted = e.aborted;
              if (sendFollowUpInSettled && !followUpQueued) {
                followUpQueued = true;
                pi.sendUserMessage("deferred follow-up after settle");
              }
            });
            pi.on("session_before_compact", (_e, ctx) => {
              compactCalls++;
              if (cancelFirst && compactCalls === 1) return { cancel: true };
              return {
                compaction: {
                  summary: "smoke-summary",
                  firstKeptEntryId: ctx.sessionManager.getBranch().at(-1)?.id,
                  tokensBefore: turns[Math.max(0, turnIndex - 1)].tokens,
                },
              };
            });
          },
        }],
      });
      // Seed enough history (> default keepRecentTokens = 20k) so prepareCompaction succeeds.
      session.sessionManager.appendMessage({ role: "user", content: "seed ".repeat(25_000), timestamp: Date.now() - 2000 });
      session.sessionManager.appendMessage({
        role: "assistant", content: [{ type: "text", text: "history ".repeat(25_000) }],
        api: "anthropic-messages", provider: providerId, model: modelId,
        usage: { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop", timestamp: Date.now() - 1000,
      });
      // agent_settled awaits compaction, so session.prompt() must return idle with compaction complete.
      const promptAndWait = async (msg) => {
        await session.prompt(msg);
      };
      return { session, promptAndWait, stats: () => ({ agentTurns, compactCalls, settledAborted }) };
    }

    // 1) 1M model: multi-turn tool loop crossing 300k finishes all turns without aborting, compacts
    // once before prompt() returns, and allows an immediate follow-up prompt without compaction collision.
    {
      const probe = await runProbe({
        contextWindow: 1_000_000,
        modelId: "big-1m",
        turns: [
          { tokens: 350_000, toolCall: true },
          { tokens: 355_000, toolCall: false },
          { tokens: 100_000, toolCall: false },
        ],
      });
      await probe.promptAndWait("run tool");
      const after1 = probe.stats();
      if (after1.agentTurns !== 2) failures.push(`1M tool loop aborted early: expected 2 turns, got ${after1.agentTurns}`);
      if (after1.settledAborted !== false) failures.push(`1M tool loop reported aborted=${after1.settledAborted}`);
      if (after1.compactCalls !== 1) failures.push(`1M tool loop expected 1 compaction, got ${after1.compactCalls}`);
      if (!probe.session.isIdle) failures.push("session was not idle after prompt() returned with early compaction");
      await probe.promptAndWait("follow up");
      if (probe.stats().compactCalls !== 1) failures.push(`1M post-compaction low-usage turn re-triggered compaction: ${probe.stats().compactCalls}`);
      await closeActiveSessions();
    }

    // 2) 500k model boundary: 249,999 stays uncompacted; 250,000 (= floor(500k * 0.5)) triggers once.
    {
      const probe = await runProbe({
        contextWindow: 500_000,
        modelId: "mid-500k",
        turns: [
          { tokens: 249_999, toolCall: false },
          { tokens: 250_000, toolCall: false },
        ],
      });
      await probe.promptAndWait("below");
      if (probe.stats().compactCalls !== 0) failures.push(`500k model compacted below 250k threshold: ${probe.stats().compactCalls}`);
      await probe.promptAndWait("at threshold");
      if (probe.stats().compactCalls !== 1) failures.push(`500k model did not compact at 250k threshold: ${probe.stats().compactCalls}`);
      await closeActiveSessions();
    }

    // 3) Standard < 500k model (400k window at 350k tokens) does not trigger early compaction.
    {
      const probe = await runProbe({
        contextWindow: 400_000,
        modelId: "std-400k",
        turns: [{ tokens: 350_000, toolCall: false }],
      });
      await probe.promptAndWait("standard");
      if (probe.stats().compactCalls !== 0) failures.push(`400k model (<500k) unexpectedly triggered compaction: ${probe.stats().compactCalls}`);
      await closeActiveSessions();
    }

    // 4) Cancelled/failed compaction backs off by 50k tokens instead of looping on the next turn.
    {
      const probe = await runProbe({
        contextWindow: 1_000_000,
        modelId: "backoff-1m",
        cancelFirst: true,
        turns: [
          { tokens: 310_000, toolCall: false },
          { tokens: 320_000, toolCall: false },
          { tokens: 360_000, toolCall: false },
        ],
      });
      await probe.promptAndWait("first");
      if (probe.stats().compactCalls !== 1) failures.push(`backoff probe expected 1 initial attempt, got ${probe.stats().compactCalls}`);
      await probe.promptAndWait("second within backoff");
      if (probe.stats().compactCalls !== 1) failures.push(`backoff probe retried too early at 320k: ${probe.stats().compactCalls}`);
      await probe.promptAndWait("third past backoff");
      if (probe.stats().compactCalls !== 2) failures.push(`backoff probe did not retry after +50k growth: ${probe.stats().compactCalls}`);
      await closeActiveSessions();
    }

    // 5) A sibling extension calling pi.sendUserMessage() inside agent_settled (like plan-mode retry)
    // runs cleanly after compaction finishes instead of failing with "compaction in progress".
    {
      const probe = await runProbe({
        contextWindow: 1_000_000,
        modelId: "deferred-1m",
        sendFollowUpInSettled: true,
        turns: [
          { tokens: 350_000, toolCall: false },
          { tokens: 90_000, toolCall: false },
        ],
      });
      await probe.promptAndWait("trigger settled follow-up");
      const stats = probe.stats();
      if (stats.compactCalls !== 1) failures.push(`settled follow-up probe expected 1 compaction, got ${stats.compactCalls}`);
      if (stats.agentTurns !== 2) failures.push(`settled follow-up probe expected 2 turns (initial + deferred), got ${stats.agentTurns}`);
      await closeActiveSessions();
    }

    // 6) A successful turn below the threshold followed by an agent_before_settle custom_message
    // draft that pushes settled projected usage over 300k triggers compaction; without the draft it stays idle.
    for (const addDraft of [true, false]) {
      let compactCalls = 0;
      const providerId = "smoke-boundary";
      const modelId = "big-1m";
      const { session } = await openSession(cwd, {}, {
        extraExtensionFactories: [{
          name: `boundary-draft-${addDraft}`,
          factory: (pi) => {
            pi.registerProvider(providerId, {
              baseUrl: "http://127.0.0.1:1",
              api: "anthropic-messages",
              apiKey: "smoke-key",
              models: [{
                id: modelId, name: modelId, reasoning: false, input: ["text"],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 1_000_000, maxTokens: 8192,
              }],
              streamSimple: (_model, context, opts) => {
                const isAgentCall = opts?.maxTokens !== 2000 && Array.isArray(context?.messages) && context.messages.length > 1;
                const tokens = isAgentCall ? 100_000 : 10;
                const stream = createAssistantMessageEventStream();
                queueMicrotask(() => {
                  stream.push({
                    type: "done",
                    reason: "stop",
                    message: {
                      role: "assistant", content: [{ type: "text", text: isAgentCall ? "below threshold" : "Smoke Session" }],
                      api: "anthropic-messages", provider: providerId, model: modelId,
                      usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                      stopReason: "stop", timestamp: Date.now(),
                    },
                  });
                });
                return stream;
              },
            });
            pi.on("session_start", async (_e, ctx) => {
              const m = ctx.modelRegistry.find(providerId, modelId);
              if (m) await pi.setModel(m);
            });
            if (addDraft) {
              let appended = false;
              pi.on("agent_before_settle", () => {
                if (appended) return;
                appended = true;
                // ~428k estimated tokens (~4 chars/token) added after the 100k turn.
                return {
                  entries: [{
                    type: "custom_message",
                    customType: "smoke-boundary-note",
                    content: "z".repeat(1_715_000),
                    display: false,
                  }],
                };
              });
            }
            pi.on("session_before_compact", (_e, ctx) => {
              compactCalls++;
              return {
                compaction: {
                  summary: "smoke-summary",
                  firstKeptEntryId: ctx.sessionManager.getBranch().at(-1)?.id,
                  tokensBefore: 500_000,
                },
              };
            });
          },
        }],
      });
      session.sessionManager.appendMessage({ role: "user", content: "seed ".repeat(25_000), timestamp: Date.now() - 2000 });
      session.sessionManager.appendMessage({
        role: "assistant", content: [{ type: "text", text: "history ".repeat(25_000) }],
        api: "anthropic-messages", provider: providerId, model: modelId,
        usage: { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop", timestamp: Date.now() - 1000,
      });
      await session.prompt("check boundary draft");
      const expected = addDraft ? 1 : 0;
      if (compactCalls !== expected) {
        failures.push(`boundary draft (${addDraft}): expected ${expected} compaction(s), got ${compactCalls}`);
      }
      await closeActiveSessions();
    }

    return { failures };
  },

  // Real /goal runs on a 1M model must not have their continuation ticket aborted or stranded
  // by proactive compaction (whether a session_before_compact hook cancels or allows compaction),
  // and normal early compaction must resume once the Goal completes.
  async largeContextCompactionGoal({ cwd }) {
    const failures = [];
    const { createAssistantMessageEventStream } = await import(
      pathToFileURL(join(root, "node_modules/@earendil-works/pi-ai/dist/index.js")).href
    );

    async function runGoalCase(label, cancelCompaction, boundaryContinueAfterComplete = false) {
      let agentCalls = 0;
      let reportRequests = 0;
      let compactAttempts = 0;
      let compactBeforeReport = 0;
      let reportCompleted = false;
      let goalCompleteExecuted = false;
      const settledAborted = [];
      const providerId = "smoke-goal-large";
      const modelId = "big-1m";
      const { ui } = await recordingTuiContext();
      const messageText = (m) => {
        if (typeof m?.content === "string") return m.content;
        if (Array.isArray(m?.content)) return m.content.filter((b) => b?.type === "text").map((b) => b.text).join("\n");
        return "";
      };
      const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" }, {
        extraExtensionFactories: [{
          name: `goal-large-${label}`,
          factory: (pi) => {
            pi.registerProvider(providerId, {
              baseUrl: "http://127.0.0.1:1",
              api: "anthropic-messages",
              apiKey: "smoke-key",
              models: [{
                id: modelId, name: modelId, reasoning: false, input: ["text"],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 1_000_000, maxTokens: 8192,
              }],
              streamSimple: (_model, context, opts) => {
                const isAgentCall = opts?.maxTokens !== 2000 && Array.isArray(context?.messages) && context.messages.length > 1;
                const stream = createAssistantMessageEventStream();
                if (!isAgentCall) {
                  queueMicrotask(() => {
                    stream.push({
                      type: "done",
                      reason: "stop",
                      message: {
                        role: "assistant", content: [{ type: "text", text: "Goal Smoke" }],
                        api: "anthropic-messages", provider: providerId, model: modelId,
                        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                        stopReason: "stop", timestamp: Date.now(),
                      },
                    });
                  });
                  return stream;
                }
                agentCalls++;
                const step = agentCalls;
                const isReportRequest = context.messages.some((m) => messageText(m).includes("<completed_objective>"));
                if (isReportRequest) reportRequests++;
                queueMicrotask(() => {
                  let content;
                  let stopReason = "stop";
                  let tokens = 355_000;
                  if (step === 1) {
                    content = [{ type: "toolCall", id: "goal-ls-1", name: "ls", arguments: { path: cwd } }];
                    stopReason = "toolUse";
                    tokens = 350_000;
                  } else if (step === 2) {
                    // End iteration 1 above 300k without calling goal_complete so /goal schedules a continuation.
                    content = [{ type: "text", text: "Inspected workspace; continuing toward goal." }];
                  } else if (step === 3) {
                    const activeGoalId = session.sessionManager.getBranch()
                      .filter((e) => e.type === "custom" && e.customType === "goal-state")
                      .at(-1)?.data?.goal?.id;
                    content = [{
                      type: "toolCall",
                      id: "goal-done-1",
                      name: "goal_complete",
                      arguments: { goal_id: activeGoalId, evidence: "Checked workspace via ls and verified goal completion." },
                    }];
                    stopReason = "toolUse";
                    goalCompleteExecuted = true;
                  } else if (isReportRequest) {
                    content = [{ type: "text", text: "Goal complete final report." }];
                    reportCompleted = true;
                  } else {
                    content = [{ type: "text", text: "Boundary continuation turn after goal_complete." }];
                  }
                  stream.push({
                    type: "done",
                    reason: stopReason,
                    message: {
                      role: "assistant", content, api: "anthropic-messages", provider: providerId, model: modelId,
                      usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                      stopReason, timestamp: Date.now(),
                    },
                  });
                });
                return stream;
              },
            });
            pi.on("session_start", async (_e, ctx) => {
              const m = ctx.modelRegistry.find(providerId, modelId);
              if (m) await pi.setModel(m);
            });
            if (boundaryContinueAfterComplete) {
              let continued = false;
              pi.on("agent_before_settle", () => {
                if (!goalCompleteExecuted || continued) return;
                continued = true;
                return {
                  entries: [{
                    type: "custom_message",
                    customType: "smoke-post-complete-drain",
                    content: "Background completion delivered before settlement.",
                    display: false,
                  }],
                  continue: true,
                };
              });
            }
            pi.on("agent_settled", (e) => { settledAborted.push(e.aborted); });
            pi.on("session_before_compact", (_e, ctx) => {
              compactAttempts++;
              if (!reportCompleted) compactBeforeReport++;
              if (cancelCompaction) return { cancel: true };
              return {
                compaction: {
                  summary: "smoke-goal-summary",
                  firstKeptEntryId: ctx.sessionManager.getBranch().at(-1)?.id,
                  tokensBefore: 355_000,
                },
              };
            });
          },
        }],
      });
      session.sessionManager.appendMessage({ role: "user", content: "seed ".repeat(25_000), timestamp: Date.now() - 2000 });
      session.sessionManager.appendMessage({
        role: "assistant", content: [{ type: "text", text: "history ".repeat(25_000) }],
        api: "anthropic-messages", provider: providerId, model: modelId,
        usage: { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop", timestamp: Date.now() - 1000,
      });

      const expectedCalls = boundaryContinueAfterComplete ? 5 : 4;
      await session.prompt("/goal verify large-context compaction coordination");
      // Wait for pi-goal's deferred continuation, goal_complete, optional boundary turn, and final report to settle.
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        await session.waitForIdle();
        const goalStates = session.sessionManager.getBranch()
          .filter((e) => e.type === "custom" && e.customType === "goal-state")
          .map((e) => e.data?.goal);
        const lastNonNullGoal = goalStates.filter(Boolean).at(-1);
        if (lastNonNullGoal?.status === "complete" && goalStates.at(-1) === null && reportCompleted && agentCalls >= expectedCalls && session.isIdle) break;
        await new Promise((done) => setTimeout(done, 40));
      }

      const branch = session.sessionManager.getBranch();
      const goalStates = branch.filter((e) => e.type === "custom" && e.customType === "goal-state").map((e) => e.data?.goal);
      const lastNonNullGoal = goalStates.filter(Boolean).at(-1);
      const continuations = branch.filter((e) => e.type === "custom_message" && e.customType === "pi-goal-continuation");
      const summaryEntries = branch.filter((e) => e.type === "custom_message" && e.customType === "goal-summary");
      const reportReplies = branch.filter((e) => e.type === "message" && e.message.role === "assistant" && messageText(e.message).includes("Goal complete final report."));

      if (agentCalls !== expectedCalls) failures.push(`${label}: expected ${expectedCalls} model requests, got ${agentCalls}`);
      if (reportRequests !== 1) failures.push(`${label}: expected 1 final-report provider request, got ${reportRequests}`);
      if (summaryEntries.length !== 1) failures.push(`${label}: expected 1 goal-summary entry, got ${summaryEntries.length}`);
      if (reportReplies.length !== 1) failures.push(`${label}: expected 1 final-report assistant reply, got ${reportReplies.length}`);
      if (lastNonNullGoal?.status !== "complete") failures.push(`${label}: expected last persisted Goal status=complete, got ${JSON.stringify(lastNonNullGoal?.status)}`);
      if (goalStates.at(-1) !== null) failures.push(`${label}: expected completed Goal to clear active goal-state to null, got ${JSON.stringify(goalStates.at(-1)?.status)}`);
      if (settledAborted.some(Boolean)) failures.push(`${label}: unexpected aborted settlement(s): ${JSON.stringify(settledAborted)}`);
      if (continuations.length !== 1) failures.push(`${label}: expected 1 pi-goal-continuation entry, got ${continuations.length}`);
      if (compactBeforeReport !== 0) failures.push(`${label}: proactive compaction fired before final report completed (${compactBeforeReport})`);
      if (compactAttempts < 1) failures.push(`${label}: expected normal early compaction to resume after final report, got ${compactAttempts}`);
      await closeActiveSessions();
    }

    await runGoalCase("cancelled", true, false);
    await runGoalCase("allowed", false, false);
    await runGoalCase("boundary-continue-cancelled", true, true);
    await runGoalCase("boundary-continue-allowed", false, true);
    return { failures };
  },

  // Explicit compaction.enabled=false, compaction.reserveTokens, and
  // compaction.modelOverrides["<provider>/<id>"] must opt out, while an override
  // for a different model must not disable early compaction for the active model.
  async largeContextCompactionOptOut({ cwd }) {
    const failures = [];
    const { createAssistantMessageEventStream } = await import(
      pathToFileURL(join(root, "node_modules/@earendil-works/pi-ai/dist/index.js")).href
    );
    const settingsPath = join(process.env.PI_CODING_AGENT_DIR, "settings.json");

    async function checkSetting(label, compactionConfig, expectedCalls) {
      writeJson(settingsPath, { compaction: compactionConfig });
      let compactCalls = 0;
      const providerId = "smoke-optout";
      const modelId = "big-1m";
      const { session } = await openSession(cwd, {}, {
        extraExtensionFactories: [{
          name: `optout-${label}`,
          factory: (pi) => {
            pi.registerProvider(providerId, {
              baseUrl: "http://127.0.0.1:1",
              api: "anthropic-messages",
              apiKey: "smoke-key",
              models: [{
                id: modelId, name: modelId, reasoning: false, input: ["text"],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 1_000_000, maxTokens: 8192,
              }],
              streamSimple: (_model, context, opts) => {
                const isAgentCall = opts?.maxTokens !== 2000 && Array.isArray(context?.messages) && context.messages.length > 1;
                const tokens = isAgentCall ? 350_000 : 10;
                const stream = createAssistantMessageEventStream();
                queueMicrotask(() => {
                  const msg = {
                    role: "assistant", content: [{ type: "text", text: isAgentCall ? "done" : "Smoke Session" }],
                    api: "anthropic-messages", provider: providerId, model: modelId,
                    usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    stopReason: "stop", timestamp: Date.now(),
                  };
                  stream.push({ type: "done", reason: "stop", message: msg });
                });
                return stream;
              },
            });
            pi.on("session_start", async (_e, ctx) => {
              const m = ctx.modelRegistry.find(providerId, modelId);
              if (m) await pi.setModel(m);
            });
            pi.on("session_before_compact", (_e, ctx) => {
              compactCalls++;
              return {
                compaction: {
                  summary: "smoke-summary",
                  firstKeptEntryId: ctx.sessionManager.getBranch().at(-1)?.id,
                  tokensBefore: 350_000,
                },
              };
            });
          },
        }],
      });
      session.sessionManager.appendMessage({ role: "user", content: "seed ".repeat(25_000), timestamp: Date.now() - 2000 });
      session.sessionManager.appendMessage({
        role: "assistant", content: [{ type: "text", text: "history ".repeat(25_000) }],
        api: "anthropic-messages", provider: providerId, model: modelId,
        usage: { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop", timestamp: Date.now() - 1000,
      });
      await session.prompt("check");
      if (compactCalls !== expectedCalls) {
        failures.push(`${label}: expected ${expectedCalls} compaction(s), got ${compactCalls}`);
      }
      await closeActiveSessions();
    }

    await checkSetting("enabled-false", { enabled: false }, 0);
    await checkSetting("reserveTokens", { reserveTokens: 16384 }, 0);
    await checkSetting("modelOverride-match", { modelOverrides: { "smoke-optout/big-1m": { reserveTokens: 100_000 } } }, 0);
    await checkSetting("modelOverride-other", { modelOverrides: { "other/model": { reserveTokens: 100_000 } } }, 1);

    // Virtual model opt-out must read the effective projected physical model (honoring
    // context_edit omissions) rather than raw transcript history.
    async function checkVirtualSetting(label, compactionConfig, omitB, expectedCalls) {
      writeJson(settingsPath, { compaction: compactionConfig });
      let compactCalls = 0;
      const providerId = "smoke-virt";
      const modelA = "phys-a";
      const modelB = "phys-b";
      const virtualId = "router-1m";
      const { session } = await openSession(cwd, {}, {
        extraExtensionFactories: [{
          name: `virtual-optout-${label}`,
          factory: (pi) => {
            pi.registerProvider(providerId, {
              baseUrl: "http://127.0.0.1:1",
              api: "anthropic-messages",
              apiKey: "smoke-key",
              models: [
                {
                  id: modelA, name: modelA, reasoning: false, input: ["text"],
                  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                  contextWindow: 1_000_000, maxTokens: 8192,
                },
                {
                  id: modelB, name: modelB, reasoning: false, input: ["text"],
                  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                  contextWindow: 1_000_000, maxTokens: 8192,
                },
              ],
              streamSimple: (model, context, opts) => {
                const isAgentCall = opts?.maxTokens !== 2000 && Array.isArray(context?.messages) && context.messages.length > 1;
                const tokens = isAgentCall ? 475_000 : 10;
                const stream = createAssistantMessageEventStream();
                queueMicrotask(() => {
                  stream.push({
                    type: "done",
                    reason: "stop",
                    message: {
                      role: "assistant",
                      content: [{ type: "text", text: isAgentCall ? `routed-${model.id}` : "Virtual Smoke" }],
                      api: "anthropic-messages",
                      provider: providerId,
                      model: model.id,
                      usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                      stopReason: "stop",
                      timestamp: Date.now(),
                    },
                  });
                });
                return stream;
              },
            });
            pi.registerVirtualModel({
              provider: providerId,
              id: virtualId,
              name: virtualId,
              contextWindow: 1_000_000,
              maxTokens: 8192,
              route: (_req, ctx) => {
                const target = ctx.modelRegistry.find(providerId, omitB ? modelB : modelA);
                if (!target) throw new Error("missing physical model");
                return { model: target, thinkingLevel: "off" };
              },
            });
            pi.on("session_start", async (_e, ctx) => {
              const vm = ctx.modelRegistry.find(providerId, virtualId);
              if (vm) await pi.setModel(vm);
            });
            if (omitB) {
              let omitted = false;
              pi.on("agent_before_settle", (_event, ctx) => {
                if (omitted) return;
                const latestB = ctx.sessionManager.getBranch()
                  .filter((e) => e.type === "message" && e.message.role === "assistant" && e.message.model === modelB)
                  .at(-1);
                if (!latestB) return;
                omitted = true;
                return { entries: [{ type: "context_edit", targetId: latestB.id, replacement: null }] };
              });
            }
            pi.on("session_before_compact", (_e, ctx) => {
              compactCalls++;
              return {
                compaction: {
                  summary: "smoke-virtual-summary",
                  firstKeptEntryId: ctx.sessionManager.getBranch().at(-1)?.id,
                  tokensBefore: 475_000,
                },
              };
            });
          },
        }],
      });
      // Seed an earlier projected A response carrying >300k estimated tokens (chars/4)
      // because a context_edit causes Pi's estimateProjectedContextTokens to re-estimate from text.
      session.sessionManager.appendMessage({ role: "user", content: "seed ".repeat(100_000), timestamp: Date.now() - 2000 });
      session.sessionManager.appendMessage({
        role: "assistant", content: [{ type: "text", text: "history-a ".repeat(150_000) }],
        api: "anthropic-messages", provider: providerId, model: modelA,
        usage: { input: 475_000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 475_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop", timestamp: Date.now() - 1000,
      });
      await session.prompt("check virtual projection");
      if (compactCalls !== expectedCalls) {
        failures.push(`${label}: expected ${expectedCalls} compaction(s), got ${compactCalls}`);
      }
      await closeActiveSessions();
    }

    await checkVirtualSetting("virtual-omitted-B-override-A", { modelOverrides: { "smoke-virt/phys-a": { reserveTokens: 100_000 } } }, true, 0);
    await checkVirtualSetting("virtual-omitted-B-override-B", { modelOverrides: { "smoke-virt/phys-b": { reserveTokens: 100_000 } } }, true, 1);
    await checkVirtualSetting("virtual-direct-A-override-A", { modelOverrides: { "smoke-virt/phys-a": { reserveTokens: 100_000 } } }, false, 0);
    return { failures };
  },

  async readseek({ cwd }) {
    const { diagnoseReadseekDylibs } = await importTs("extensions/packages/readseek-dylibs.ts");
    const warning = diagnoseReadseekDylibs()?.warning;
    if (warning) return { failures: [warning] };
    const { session } = await openSession(cwd);
    const tool = (name) => session.state.tools.find((t) => t.name === name);
    const file = join(cwd, "sample.ts");
    writeFileSync(file, "export function greet(name: string) {\n  return `hello ${name}`;\n}\n");
    const shown = text(await tool("read").execute("r1", { path: file }));
    const anchor = shown.match(/(\d+:[0-9a-zA-Z]+)\s*\|\s*return/)?.[1];
    if (!anchor) return { failures: [`read returned no LINE:HASH anchor: ${shown.slice(0, 300)}`] };
    await tool("edit").execute("e1", { path: file, edits: [{ set_line: { anchor, new_text: "  return `hi ${name}`;" } }] });
    const failures = [];
    if (!readFileSync(file, "utf8").includes("return `hi ${name}`;")) failures.push(`anchored edit did not apply: ${readFileSync(file, "utf8")}`);
    const target = join(cwd, "written.txt");
    await tool("write").execute("w1", { path: target, content: "written\n" });
    if (readFileSync(target, "utf8") !== "written\n") failures.push("write did not create the expected file");
    if (!(await waitForTools(session, ["mcp__readseek__def"]))) {
      failures.push("mcp__readseek__def did not register within timeout");
    } else {
      const defResult = await tool("mcp__readseek__def").execute("d1", { name: "greet" });
      if (defResult.isError || !text(defResult).includes("greet")) {
        failures.push(`mcp__readseek__def did not locate greet: ${text(defResult).slice(0, 300)}`);
      }
    }
    return { failures };
  },

  // In TUI mode, each exclusive surface (footer, editor chrome, working indicator,
  // header, terminal title) is set by exactly its listed owner and by nobody else.
  async tui({ cwd }) {
    const failures = [];
    const { ui, calls } = await recordingTuiContext();
    const errors = [];
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui", onError: (e) => errors.push(`${e.extensionPath} ${e.event}: ${e.error}`) });
    // Everforest installs its editor chrome on the next tick.
    await new Promise((done) => setTimeout(done, 50));
    if (errors.length > 0) failures.push(`TUI extension errors: ${errors.join("; ")}`);
    for (const [surface, owner] of Object.entries(TUI_OWNERS)) {
      const actual = [...(calls.get(surface) ?? [])];
      if (JSON.stringify(actual) !== JSON.stringify([owner])) failures.push(`${surface} set by ${JSON.stringify(actual)}, expected only ${owner}`);
    }

    // pi-tidy owns transcript tool rendering: a finished bash call in Pi's real tool
    // box folds into a group summary row instead of Pi's own `$ command` box.
    const sdk = await import(pathToFileURL(join(root, "node_modules/@earendil-works/pi-coding-agent/dist/index.js")).href);
    const bash = session.state.tools.find((t) => t.name === "bash");
    const box = new sdk.ToolExecutionComponent("bash", "smoke-bash", { command: "echo hi" }, {}, bash, { requestRender() {} }, cwd);
    box.markExecutionStarted();
    box.setArgsComplete();
    box.updateResult({ content: [{ type: "text", text: "hi" }], isError: false });
    const rendered = box.render(80).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
    if (!/1 call\b.*bash×1/.test(rendered)) failures.push(`pi-tidy did not fold the bash box: ${JSON.stringify(rendered.trim().slice(0, 200))}`);
    return { failures };
  },

  // Reload before recap's delayed startup check fires, then use the new runner.
  async reload({ cwd }) {
    const { ui } = await recordingTuiContext();
    const messages = [];
    ui.notify = (message) => messages.push(message);
    const { session } = await openSession(cwd, { uiContext: ui, mode: "tui" });
    await session.reload();
    await new Promise((done) => setTimeout(done, 350));
    await session.prompt("/btw:copy --all");
    await session.prompt("/btw:compact");
    const expected = ["No BTW thread to copy.", "No BTW thread to compact."];
    return { failures: expected.filter((msg) => !messages.includes(msg)).map((msg) => `missing BTW notification after reload: ${msg}`) };
  },

  // With Pi's own read/grep/find gone (readseek and FFF own those names), Plan mode's
  // automatic policy would admit no inspection tool. The preset's persisted
  // defaultPlanTools must restore them, while edits and destructive bash stay blocked.
  async planMode({ cwd }) {
    const failures = [];
    writeFileSync(join(cwd, "sample.ts"), "export const greet = 1;\n");
    const { session, call } = await startPlan(cwd);
    if (!session.getAllTools().some((t) => t.name === "mcp__readseek__def")) {
      failures.push("mcp__readseek__def did not register after /plan start + before_agent_start");
    }
    for (const [toolName, input] of [
      ["read", { path: join(cwd, "sample.ts") }],
      ["readSeek_tree", { path: cwd }],
      ["mcp__readseek__def", { name: "greet" }],
      ["grep", { pattern: "greet" }],
      ["bash", { command: "cat sample.ts" }],
    ]) {
      const result = await call(toolName, input);
      if (result?.block) failures.push(`Plan mode blocked ${toolName}: ${result.reason}`);
    }
    // cc-safety-net passes both calls, so only Plan's own policy can block them.
    for (const [toolName, input, reason] of [["edit", { path: "sample.ts" }, /^Plan mode blocks mutating tool 'edit'/], ["bash", { command: "touch notes.txt" }, /^Plan mode blocks bash commands/]]) {
      const result = await call(toolName, input);
      if (!result?.block || !reason.test(result.reason)) failures.push(`Plan mode did not block ${toolName} ${JSON.stringify(input)}: ${JSON.stringify(result)}`);
    }
    return { failures };
  },

  // cc-safety-net vetoes destructive shell commands before they run and lets ordinary ones through.
  async safetyNet({ cwd }) {
    const failures = [];
    const { session } = await openSession(cwd);
    const bash = (command) => session.extensionRunner.emitToolCall({ type: "tool_call", toolName: "bash", toolCallId: `smoke-${command}`, input: { command } });
    for (const command of ["git reset --hard HEAD~1", "rm -rf ~", "bash -c 'git push --force origin main'"]) {
      const result = await bash(command);
      if (!result?.block) failures.push(`cc-safety-net allowed destructive command: ${command}`);
    }
    for (const command of ["git status --short", "ls -la", "rm -rf ./build"]) {
      const result = await bash(command);
      if (result?.block) failures.push(`cc-safety-net blocked benign command ${command}: ${result.reason}`);
    }
    return { failures };
  },

  // pi-cache-optimizer edits models.json only through its confirmed `/cache-optimizer fix`;
  // a TUI startup must leave the file byte-for-byte untouched.
  async cacheOptimizer({ cwd }) {
    const failures = [];
    const modelsPath = join(process.env.PI_CODING_AGENT_DIR, "models.json");
    const before = readFileSync(modelsPath, "utf8");
    const { ui } = await recordingTuiContext();
    await openSession(cwd, { uiContext: ui, mode: "tui" });
    await new Promise((done) => setTimeout(done, 200));
    if (readFileSync(modelsPath, "utf8") !== before) failures.push("models.json was rewritten on startup");
    // Unset retention: the package's own default, long, applies.
    if (process.env.PI_CACHE_RETENTION !== "long") failures.push(`unset PI_CACHE_RETENTION became ${process.env.PI_CACHE_RETENTION}, expected long`);
    return { failures };
  },

  // An explicit PI_CACHE_RETENTION the user started Pi with survives load and session start.
  async cacheRetention({ cwd }) {
    const { ui } = await recordingTuiContext();
    await openSession(cwd, { uiContext: ui, mode: "tui" });
    await new Promise((done) => setTimeout(done, 50));
    const actual = process.env.PI_CACHE_RETENTION;
    return { failures: actual === "short" ? [] : [`explicit PI_CACHE_RETENTION=short became ${actual}`] };
  },

  async dylibs() {
    const failures = [];
    if (process.platform !== "darwin") return { failures, skipped: "not macOS" };
    const { diagnoseReadseekDylibs } = await importTs("extensions/packages/readseek-dylibs.ts");
    const otool = (path) => execFileSync("otool", ["-L", path], { encoding: "utf8" })
      .split("\n").slice(1).map((l) => l.trim().split(" (")[0]).filter((l) => l && !l.endsWith(":"));
    const hasOtool = spawnSync("otool", ["--version"]).error === undefined;

    const actual = diagnoseReadseekDylibs();
    if (!actual) return { failures: ["readseek binary not resolved or not a 64-bit Mach-O"] };
    if (actual.linked.length === 0) failures.push("no dylibs parsed from readseek binary");
    if (hasOtool) {
      if (JSON.stringify(actual.linked) !== JSON.stringify(otool(actual.binary))) failures.push("readseek dylibs differ from otool -L");
      const universal = diagnoseReadseekDylibs({ binary: "/bin/ls" });
      if (JSON.stringify(universal?.linked) !== JSON.stringify(otool("/bin/ls"))) failures.push("universal /bin/ls dylibs differ from otool -L");
    }

    // Pretend bundled `@loader_path/` dylibs (direct and transitive libssl) are gone;
    // system and @rpath names are never checked on disk.
    const binaryDir = dirname(actual.binary);
    const loaderDylibs = actual.linked.filter((l) => l.startsWith("@loader_path/"));
    if (loaderDylibs.length === 0) failures.push("expected readseek to link bundled @loader_path/ dylibs");
    const gonePaths = new Set(loaderDylibs.slice(0, 2).map((l) => join(binaryDir, l.slice("@loader_path/".length))));
    const simulated = diagnoseReadseekDylibs({ binary: actual.binary, exists: (p) => !gonePaths.has(p) });
    if (JSON.stringify(simulated?.missing) !== JSON.stringify(loaderDylibs.slice(0, 2))) {
      failures.push(`missing returned ${JSON.stringify(simulated?.missing)}`);
    }
    if (!simulated?.warning?.includes("Missing:")) failures.push("warning lacks missing @loader_path dylib details");

    // Transitive `@loader_path/libssl.3.dylib` linked by libcurl.4.dylib.
    const libsslPath = join(binaryDir, "libssl.3.dylib");
    const transitiveMissing = diagnoseReadseekDylibs({ binary: actual.binary, exists: (p) => p !== libsslPath });
    if (!transitiveMissing?.missing.includes("@loader_path/libssl.3.dylib")) {
      failures.push(`transitive missing libssl not detected: ${JSON.stringify(transitiveMissing?.missing)}`);
    }

    // Valid symlinked READSEEK_BINARY in an otherwise empty directory resolves @loader_path against the target.
    const symlinkDir = join(process.env.HOME, "symlink-bin");
    mkdirSync(symlinkDir, { recursive: true });
    const symlinkBinary = join(symlinkDir, "readseek");
    symlinkSync(actual.binary, symlinkBinary);
    const symlinkDiag = diagnoseReadseekDylibs({ binary: symlinkBinary });
    if (!symlinkDiag || symlinkDiag.missing.length > 0 || symlinkDiag.warning) {
      failures.push(`valid READSEEK_BINARY symlink falsely flagged: ${JSON.stringify(symlinkDiag)}`);
    }

    // Verify Homebrew formula reporting on a temporary copy patched to link a missing brew dylib.
    const brewBinary = join(process.env.HOME, "readseek-brew-check");
    const firstLoader = loaderDylibs[0];
    if (firstLoader) {
      execFileSync("cp", [actual.binary, brewBinary]);
      execFileSync("install_name_tool", ["-change", firstLoader, "/opt/homebrew/opt/smoke-formula/lib/libsmoke.dylib", brewBinary], { stdio: "ignore" });
      execFileSync("codesign", ["--force", "--sign", "-", brewBinary], { stdio: "ignore" });
      const brewDiag = diagnoseReadseekDylibs({ binary: brewBinary });
      if (!brewDiag?.warning?.includes("brew install smoke-formula")) {
        failures.push(`brew formula warning missing: ${JSON.stringify(brewDiag?.warning)}`);
      }
    }
    const systemOnly = diagnoseReadseekDylibs({ binary: "/bin/ls", exists: () => false });
    if (systemOnly?.missing.length) failures.push(`system or @rpath dylibs reported missing: ${systemOnly.missing.join(", ")}`);
    return { failures };
  },

  // An upgrade that adds a dylib the user lacks must not strand an overrideTools
  // array persisted while the binary still loaded: built-ins keep working and the
  // user's settings stay untouched.
  async brokenReadseek({ cwd }) {
    if (process.platform !== "darwin") return { failures: [], skipped: "not macOS" };
    const failures = [];
    const settingsPath = join(process.env.HOME, ".pi/agent/settings.json");
    const settingsBefore = readFileSync(settingsPath, "utf8");
    const { session, extensions } = await openSession(cwd);
    if (extensions.errors.length > 0) failures.push(`extension errors: ${JSON.stringify(extensions.errors)}`);
    const tools = session.getAllTools();
    const readseekTools = tools.filter((t) => t.sourceInfo?.path?.endsWith("extensions/packages/readseek.ts")).map((t) => t.name);
    if (readseekTools.length > 0) failures.push(`broken readseek still registered: ${readseekTools.join(", ")}`);
    for (const name of ["read", "edit", "write"]) {
      const owner = tools.find((t) => t.name === name)?.sourceInfo?.path;
      if (owner !== `builtin:${name}`) failures.push(`${name} owned by ${owner}, expected the built-in`);
    }
    const file = join(cwd, "sample.txt");
    writeFileSync(file, "still readable\n");
    const shown = await session.state.tools.find((t) => t.name === "read").execute("r1", { path: file });
    if (shown.isError || !text(shown).includes("still readable")) failures.push(`built-in read failed: ${text(shown).slice(0, 300)}`);
    if (readFileSync(settingsPath, "utf8") !== settingsBefore) failures.push("readseek settings were rewritten");
    return { failures };
  },
};

const EXPLICIT = {
  "subagents.workflowsEnabled": true,
  "workflows.keywordTriggerEnabled": true,
  "fff.mode": "tools-only",
  "readseek.overrideTools": [],
  "plan-mode.defaultPlanTools": [],
  "mcp.autoEnableCodemode": true,
};
const MOCK_MCP_SERVER = `import { createInterface } from "node:readline";
const demoted = process.argv.includes("--demoted");
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "dummy", version: "0.0.1" },
      },
    }) + "\\n");
  } else if (msg.method === "server/discover") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        supportedVersions: ["2026-07-28"],
        capabilities: { tools: {} },
        _meta: { "io.modelcontextprotocol/serverInfo": { name: "dummy", version: "0.0.1" } },
      },
    }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        tools: [{
          name: "ping",
          description: "Ping diagnostic tool for smoke test",
          inputSchema: demoted
            ? { type: "object", properties: { "bad name": { type: "string" } } }
            : { type: "object", properties: {} },
        }],
      },
    }) + "\\n");
  } else if (msg.method === "tools/call") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: { content: [{ type: "text", text: "pong" }] },
    }) + "\\n");
  } else if (msg.id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
  }
});
`;
const writeMockMcpServer = (home, extraArgs = []) => {
  const path = join(home, "mock-mcp-server.mjs");
  writeFileSync(path, MOCK_MCP_SERVER);
  return { command: process.execPath, args: [path, ...extraArgs] };
};
const MALFORMED = "{ not json\n";
// No defaultPlanTools: the preset would have something to add, and must not.
const LEGACY_PLAN_MODE = { thinkingLevel: "low", keep: "me" };
/** A scenario whose startup exceeds this stalled on a blocking read (the child times out at 180s). */
const STARTUP_DEADLINE_MS = 60_000;
const LINKED_PLAN_MODE = { thinkingLevel: "low", keep: "me" };

// Setups receive the scenario's isolated agent dir, project cwd, and HOME, and
// may return extra environment variables.
const setups = {
  fresh: () => {},
  preserve: (agentDir, cwd) => {
    writeJson(join(agentDir, "subagents.json"), { workflowsEnabled: EXPLICIT["subagents.workflowsEnabled"], keep: "me" });
    writeJson(join(agentDir, "workflows/settings.json"), { keywordTriggerEnabled: EXPLICIT["workflows.keywordTriggerEnabled"] });
    writeJson(join(cwd, ".pi/settings.json"), { readseek: { overrideTools: EXPLICIT["readseek.overrideTools"] } });
    writeJson(join(agentDir, "pi-plan-mode.json"), { defaultPlanTools: EXPLICIT["plan-mode.defaultPlanTools"] });
    writeJson(join(agentDir, "mcp.json"), { autoEnableCodemode: EXPLICIT["mcp.autoEnableCodemode"], keep: "me" });
    return { PI_FFF_MODE: EXPLICIT["fff.mode"] };
  },
  project: (_agentDir, cwd) => {
    writeJson(join(cwd, ".pi/subagents.json"), { workflowsEnabled: true });
    writeJson(join(cwd, ".pi/mcp.json"), { autoEnableCodemode: true });
  },
  malformed: (agentDir, _cwd, home) => {
    for (const path of [join(agentDir, "pi-fff.json"), join(agentDir, "mcp.json"), join(home, ".pi/agent/settings.json")]) {
      mkdirSync(resolve(path, ".."), { recursive: true });
      writeFileSync(path, MALFORMED);
    }
  },
  mcpFallback: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), { mcpServers: { dummy: writeMockMcpServer(home) } });
  },
  mcpDemotedDirectTool: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), {
      mcpServers: { dummy: { ...writeMockMcpServer(home, ["--demoted"]), exposure: "direct" } },
    });
  },
  mcpOptOutToolSearch: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "settings.json"), { defaultTools: [1, "-tool_search"] });
    writeJson(join(agentDir, "mcp.json"), { mcpServers: { dummy: writeMockMcpServer(home) } });
  },
  mcpInvalidUtf8Runtime: (agentDir, _cwd, home) => {
    const path = join(agentDir, "mcp.json");
    mkdirSync(dirname(path), { recursive: true });
    const raw = Buffer.from(
      `${JSON.stringify({ autoEnableCodemode: false, note: "__BAD_UTF8__", mcpServers: { dummy: writeMockMcpServer(home) } }, null, 2)}\n`,
      "utf8",
    );
    const marker = Buffer.from("__BAD_UTF8__", "utf8");
    const idx = raw.indexOf(marker);
    writeFileSync(path, Buffer.concat([raw.subarray(0, idx), Buffer.from([0xff]), raw.subarray(idx + marker.length)]));
  },
  mcpStatelessProtocol: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), {
      mcpServers: { dummy: { ...writeMockMcpServer(home), protocol: "2026-07-28" } },
    });
  },
  mcpInvalidProjectOverride: (agentDir, cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), { mcpServers: { dummy: writeMockMcpServer(home) } });
    writeJson(join(cwd, ".pi/mcp.json"), { mcpServers: { dummy: { type: "sse", url: "http://127.0.0.1:1/sse", enabled: false } } });
  },
  mcpLateRegistration: (_agentDir, _cwd, home) => {
    writeMockMcpServer(home);
  },
  mcpDisabledWithCustomCommand: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), { mcpServers: { dummy: writeMockMcpServer(home) } });
  },
  mcpExplicitAutoEnableCodemode: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), { autoEnableCodemode: true, mcpServers: { dummy: writeMockMcpServer(home) } });
  },
  mcpExplicitCodemodeTool: (agentDir, _cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), { mcpServers: { dummy: writeMockMcpServer(home) } });
  },
  mcpUntrustedProject: (agentDir, cwd, home) => {
    writeJson(join(agentDir, "mcp.json"), { mcpServers: { dummy: writeMockMcpServer(home) } });
    writeJson(join(cwd, ".pi/mcp.json"), { autoEnableCodemode: true });
  },
  mcpInvalidConfig: (agentDir) => {
    writeJson(join(agentDir, "mcp.json"), { autoEnableCodemode: "yes", mcpServers: {} });
  },
  largeContextCompaction: () => {},
  largeContextCompactionGoal: () => {},
  largeContextCompactionOptOut: () => {},
  readseek: () => {},
  tui: () => {},
  reload: () => {},
  planMode: () => {},
  planModeUpgrade: (agentDir) => writeJson(join(agentDir, "pi-plan-mode.json"), {
    thinkingLevel: "low",
    defaultPlanTools: ["read", "readSeek_tree", "readSeek_grep", "readSeek_def", "readSeek_refs", "readSeek_search", "grep", "find", "ls", "bash"],
  }),
  planModeUpgradeOversize: (agentDir) => {
    const base = {
      thinkingLevel: "low",
      defaultPlanTools: ["read", "readSeek_tree", "readSeek_grep", "readSeek_def", "readSeek_refs", "readSeek_search", "grep", "find", "ls", "bash"],
      extra: "",
    };
    const overhead = Buffer.byteLength(`${JSON.stringify(base, null, 2)}\n`, "utf8");
    // 65,520 bytes: accepted by upstream (<= 65,536), while expanding the three
    // retired tool names to mcp__readseek__* would exceed 65,536 bytes.
    base.extra = "x".repeat(65_520 - overhead);
    writeJson(join(agentDir, "pi-plan-mode.json"), base);
  },
  planModeUpgradeInvalidUtf8: (agentDir) => {
    const path = join(agentDir, "pi-plan-mode.json");
    mkdirSync(dirname(path), { recursive: true });
    const raw = Buffer.from(
      `${JSON.stringify({
        thinkingLevel: "low",
        defaultPlanTools: ["read", "readSeek_tree", "readSeek_grep", "readSeek_def", "readSeek_refs", "readSeek_search", "grep", "find", "ls", "bash"],
        note: "__BAD_UTF8__",
      }, null, 2)}\n`,
      "utf8",
    );
    const marker = Buffer.from("__BAD_UTF8__", "utf8");
    const idx = raw.indexOf(marker);
    const broken = Buffer.concat([raw.subarray(0, idx), Buffer.from([0xff]), raw.subarray(idx + marker.length)]);
    writeFileSync(path, broken);
  },
  planModeUpgradeInvalidShape: (agentDir) => writeJson(join(agentDir, "pi-plan-mode.json"), {
    thinkingLevel: "not-a-valid-level",
    defaultPlanTools: ["read", "readSeek_def", "readSeek_refs", "readSeek_search"],
  }),
  planModeLegacy: (agentDir) => writeJson(join(agentDir, "plan-mode.json"), LEGACY_PLAN_MODE),
  // The Plan settings entry is a symlink to an inert FIFO; nothing may open it.
  // mkfifo is POSIX-only: without it the scenario reports skipped, not failed.
  planModeNonRegular: (agentDir, _cwd, home) => {
    if (spawnSync("mkfifo", ["--version"]).error) return;
    const fifo = join(home, "fifo-settings");
    execFileSync("mkfifo", [fifo]);
    symlinkSync(fifo, join(agentDir, "pi-plan-mode.json"));
  },
  planModeSymlink: (agentDir, _cwd, home) => {
    const target = join(home, "dotfiles-plan-mode.json");
    writeJson(target, LINKED_PLAN_MODE);
    symlinkSync(target, join(agentDir, "pi-plan-mode.json"));
  },
  safetyNet: () => {},
  cacheRetention: () => ({ PI_CACHE_RETENTION: "short" }),
  // A custom OpenAI-compatible proxy model without cache compat flags: the shape
  // cache-optimizer offers to "fix", so an automatic write would show here.
  cacheOptimizer: (agentDir) => writeJson(join(agentDir, "models.json"), {
    providers: { proxy: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: "x", models: [{ id: "smoke-model" }] } },
  }),
  dylibs: () => {},
  // A partial install with the binary and its direct `@loader_path/` dylibs
  // (libcurl, libcrypto) present but transitive libssl.3.dylib missing, plus the
  // overrideTools array an earlier healthy preset already persisted.
  brokenReadseek: (_agentDir, _cwd, home) => {
    if (process.platform !== "darwin") return;
    writeJson(join(home, ".pi/agent/settings.json"), { readseek: { overrideTools: ["read", "edit", "write"] } });
    const requireFromRoot = createRequire(join(root, "package.json"));
    const requireFromReadseek = createRequire(requireFromRoot.resolve("pi-readseek"));
    const metaDir = dirname(requireFromReadseek.resolve("@jarkkojs/readseek/package.json"));
    const platformJson = requireFromReadseek.resolve(`@jarkkojs/readseek-darwin-${process.arch}/package.json`, { paths: [metaDir] });
    const sourceBinDir = join(dirname(platformJson), "bin");
    const partialDir = join(home, "readseek-partial");
    mkdirSync(partialDir, { recursive: true });
    for (const file of ["readseek", "libcurl.4.dylib", "libcrypto.3.dylib"]) {
      execFileSync("cp", [join(sourceBinDir, file), join(partialDir, file)]);
    }
    return { READSEEK_BINARY: join(partialDir, "readseek") };
  },
};

const child = process.argv.find((a) => a.startsWith("--scenario="))?.slice("--scenario=".length);
if (child) {
  let result;
  try {
    result = await scenarios[child]({ cwd: process.cwd() });
  } finally {
    await closeActiveSessions();
  }
  process.stdout.write(`\n@@SMOKE@@${JSON.stringify(result)}\n`);
  process.exit(0);
}

const update = process.argv.includes("--update");
const scratch = mkdtempSync(join(tmpdir(), "1st-pi-smoke-"));
let failed = false;
try {
  for (const name of Object.keys(scenarios)) {
    const agentDir = join(scratch, name, "agent");
    const cwd = join(scratch, name, "project");
    // pi-readseek reads ~/.pi/agent/settings.json from HOME regardless of PI_CODING_AGENT_DIR.
    const home = join(scratch, name, "home");
    for (const dir of [agentDir, cwd, home]) mkdirSync(dir, { recursive: true });
    const extraEnv = setups[name](agentDir, cwd, home) ?? {};
    const { PI_FFF_MODE: _fff, PI_CACHE_RETENTION: _retention, ...baseEnv } = process.env;
    const run = spawnSync(process.execPath, [import.meta.filename, `--scenario=${name}`], {
      cwd,
      encoding: "utf8",
      // cc-safety-net appends audit logs under CC_SAFETY_NET_AUDIT_HOME; keep them in the scenario.
      env: { ...baseEnv, HOME: home, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", AGENT_POST_DISABLE: "1", CC_SAFETY_NET_AUDIT_HOME: home, ...extraEnv },
      timeout: 180_000,
    });
    const marker = run.stdout?.split("\n").find((l) => l.startsWith("@@SMOKE@@"));
    const result = marker ? JSON.parse(marker.slice("@@SMOKE@@".length)) : { failures: [`scenario crashed (exit ${run.status}): ${(run.stderr || run.error?.message || "").slice(-1500)}`] };

    if (result.surface) {
      if (update || !existsSync(surfacePath)) {
        writeJson(surfacePath, result.surface);
        console.log(`  updated ${surfacePath.replace(`${root}/`, "")}`);
      } else {
        const expected = readJson(surfacePath);
        for (const key of Object.keys(result.surface)) {
          const added = result.surface[key].filter((x) => !expected[key]?.includes(x));
          const removed = (expected[key] ?? []).filter((x) => !result.surface[key].includes(x));
          if (added.length || removed.length) result.failures.push(`${key} surface changed (+${added.join(",")} -${removed.join(",")}); review, then rerun with --update`);
        }
      }
    }

    const status = result.skipped ? `skip (${result.skipped})` : result.failures.length ? "FAIL" : "ok";
    console.log(`${status.padEnd(6)} ${name}`);
    for (const failure of result.failures) console.log(`       - ${failure}`);
    failed ||= result.failures.length > 0;
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
