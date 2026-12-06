import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startModel } from "./fixtures/agent-post-model.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const execute = promisify(execFile);
const activation = "notifications/events/active";
const occurrence = "notifications/events/event";
const cancel = "notifications/cancelled";
const subscriptionKey = "io.modelcontextprotocol/subscriptionId";
const cursorType = "agent-post-wake-cursor";
const root = mkdtempSync("/tmp/pi-ap-e2e-");
const hold = join(root, "hold-wake");
const holdStatus = join(root, "hold-status");
const children = new Set();
const samples = [];
const scenarios = [];
const paths = join(root, "bin");
const wirePath = join(root, "wire.jsonl");
const storedEnv = {
  HOME: root, TMPDIR: root, PATH: `${paths}${delimiter}${process.env.PATH}`,
  AGENT_POST_HOME: join(root, "store"), AGENT_POST_RUNTIME_DIR: join(root, "run"),
};
const waitTimeout = 5_000;
let binary;
let model;
let daemon;

function readLines(path) {
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

async function waitFor(label, read, timeout = waitTimeout) {
  const deadline = performance.now() + timeout;
  for (;;) {
    const result = await read();
    if (result) return result;
    if (performance.now() >= deadline) throw Error(`Timed out: ${label}`);
    await delay(15);
  }
}

function start(command, args, env) {
  const child = spawn(command, args, { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
  const frames = [];
  const output = createInterface({ input: child.stdout });
  let errorText = "";
  output.on("line", (line) => {
    try { frames.push(JSON.parse(line)); } catch { errorText += line + "\n"; }
  });
  child.stderr.on("data", (chunk) => { errorText += chunk; });
  child.stdin.on("error", () => {});
  child.on("error", (error) => { errorText += String(error); });
  const closed = new Promise((resolve) => child.once("close", (code, signal) => {
    children.delete(process);
    resolve({ code, signal });
  }));
  const process = {
    child, frames, closed, get errorText() { return errorText; },
    async stop(signal) {
      if (!children.has(process)) return closed;
      if (signal) child.kill(signal);
      else child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 1_000);
      try { return await closed; } finally { clearTimeout(timer); }
    },
  };
  children.add(process);
  return process;
}

async function ap(args, sessionId) {
  const { stdout } = await execute(binary, args, {
    cwd: root, env: { ...storedEnv, PI_SESSION_ID: sessionId }, timeout: 4_000,
  });
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true, stdout);
  return result;
}

async function startDaemon() {
  daemon = start(binary, ["daemon", "--foreground"], storedEnv);
  await waitFor("foreground daemon", async () => {
    assert(children.has(daemon), daemon.errorText);
    return (await ap(["status"])).data.daemon === "running";
  });
}

function createPi(name, { enabled = true, file, fresh = false } = {}) {
  const agentDir = join(root, name);
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: {
    fixture: { api: "openai-completions", baseUrl: model.url, apiKey: "loopback-fixture", models: [{ id: "agent-post-e2e" }] },
  } }));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ shellPath: "/bin/bash", retry: { enabled: false } }));
  const args = ["--mode", "rpc", "--agent-dir", agentDir, "--no-extensions", "--no-skills",
    "--no-prompt-templates", "--no-themes", "--provider", "fixture", "--model", "agent-post-e2e"];
  if (enabled) args.push("-e", join(repo, "extensions/agent-post/index.ts"));
  if (file) args.push("--session", file);
  if (fresh) args.push("--session-dir", join(agentDir, "fresh"));
  const pi = start(join(repo, "node_modules/.bin/pi"), args, {
    ...storedEnv, AP_BIN: join(paths, "ap"), E2E_REAL_AP: binary, E2E_WIRE: wirePath, E2E_HOLD_WAKE: hold,
    E2E_HOLD_STATUS: holdStatus,
  });
  let commandId = 0;
  return Object.assign(pi, {
    async call(type, args = {}) {
      const id = `${name}-${++commandId}`;
      pi.child.stdin.write(JSON.stringify({ id, type, ...args }) + "\n");
      const result = await waitFor(`${name} ${type}`, () => {
        assert(children.has(pi), pi.errorText);
        return pi.frames.find((entry) => entry.type === "response" && entry.id === id);
      });
      assert(result.success, JSON.stringify(result));
      return result.data;
    },
  });
}

function wire() { return readLines(wirePath); }
function currentState(pi) { return pi.call("get_state"); }
function streamFor(sessionId, from = 0) {
  return wire().slice(from).find(({ frame }) => frame.method === "events/stream"
    && frame.params.arguments.session === `pi:${sessionId}`);
}
function onStream(stream, method, direction = "←") {
  return wire().find((row) => row.relay === stream.relay && row.direction === direction && row.frame.method === method
    && (direction === "→" ? row.frame.params.requestId === stream.frame.id
      : row.frame.params._meta[subscriptionKey] === stream.frame.id));
}
function assertOpaqueWake(row) {
  assert(row, "expected a wake on the recipient's subscription");
  assert.deepEqual(row.frame.params.data, { hint: "run: ap read" });
  assert.equal(row.frame.params.name, "wake");
  assert.equal(typeof row.frame.params.eventId, "string");
}
async function activeFor(sessionId, from = 0) {
  const stream = await waitFor("scoped events/stream", () => streamFor(sessionId, from));
  const active = await waitFor("correlated active", () => onStream(stream, activation));
  const frames = wire().filter((row) => row.relay === stream.relay);
  for (const [method, verify] of [
    ["server/discover", (result) => result.supportedVersions.includes("2026-07-28")
      && result.capabilities.extensions["io.modelcontextprotocol/events"]],
    ["events/list", (result) => result.events.some((event) => event.name === "wake" && event.delivery.includes("push"))],
  ]) {
    const request = frames.find((row) => row.frame.method === method)?.frame;
    const response = frames.find((row) => row.direction === "←" && row.frame.id === request?.id)?.frame;
    assert(request && response?.result && verify(response.result), `${method} did not negotiate the published protocol`);
  }
  assert.equal(active.frame.params.truncated, false);
  return { stream, active };
}

function toolResult(pi, from, accepts) {
  return pi.frames.slice(from).find((frame) => {
    if (frame.type !== "tool_execution_end" || frame.toolName !== "bash" || frame.isError) return false;
    try { return accepts(JSON.parse(frame.result.content[0].text.trim())); } catch { return false; }
  });
}

async function prompt(pi, text, accepts) {
  const from = pi.frames.length;
  const disposition = await pi.call("prompt", { message: `e2e: ${text}` });
  assert.equal(disposition.disposition, "started");
  const result = accepts && await waitFor(`Bash result for ${text}`, () => toolResult(pi, from, accepts));
  await waitFor(`agent settled after ${text}`, () => pi.frames.slice(from).some((frame) => frame.type === "agent_end"));
  await waitFor("Pi idle", async () => !(await currentState(pi)).isStreaming);
  return result && JSON.parse(result.result.content[0].text.trim());
}

async function readWake(pi, from, body, timeout) {
  const result = await waitFor("real ap read tool result", () => toolResult(pi, from, (value) => value.ok
    && value.data.items?.some((item) => item.body.includes(body))), timeout);
  const payload = JSON.parse(result.result.content[0].text.trim());
  const request = model.requests.find((request) => request.wake && `call_${request.index}` === result.toolCallId);
  assert(request, "Bash tool result must follow a real inference request carrying the wake hint");
  await waitFor("Pi sent the Bash result back to the model", () => model.requests.some((followup) =>
    followup.index > request.index && followup.messages.at(-1)?.tool_call_id === result.toolCallId));
  await waitFor("read turn settled", () => pi.frames.slice(pi.frames.indexOf(result)).some((frame) => frame.type === "agent_end"));
  await waitFor("Pi idle after read", async () => !(await currentState(pi)).isStreaming);
  return { request: request.index, toolCall: result.toolCallId, item: payload.data.items.find((item) => item.body.includes(body)),
    acceptance: payload.data.acceptance };
}

function savedCursor(state) {
  return readLines(state.sessionFile).findLast((entry) => entry.type === "custom" && entry.customType === cursorType
    && entry.data.sessionId === state.sessionId)?.data.cursor;
}

async function scenario(name, run) {
  const from = wire().length;
  try {
    const details = await run(from);
    scenarios.push({ name, from, to: wire().length, details });
    console.log(`ok ${name}`);
  } catch (error) {
    scenarios.push({ name, from, to: wire().length, details: { failed: error.message } });
    throw error;
  }
}

async function withLatency(name, disconnect, observe) {
  const attempt = { scenario: name, start: Date.now() };
  samples.push(attempt);
  try {
    await disconnect();
    const { active, stream } = await observe();
    attempt.ms = active.at - attempt.start;
    assert(attempt.ms >= 0, "clock moved backward while measuring reconnect");
    return { active, stream };
  } catch (error) {
    attempt.error = error.message;
    throw error;
  }
}

function report() {
  const frames = wire();
  const values = samples.filter(({ error }) => !error).map(({ ms }) => ms).sort((left, right) => left - right);
  const middle = Math.floor(values.length / 2);
  const median = (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2;
  const distribution = values.length
    ? `Observed minimum, median and maximum were ${values[0]}, ${median} and ${values.at(-1)} ms.`
    : "No reconnect completed in this run.";
  const lines = ["# Agent Post end-to-end evidence", "", `Run at ${new Date().toISOString()} with ${process.platform}/${process.arch}.`,
    `Pi ${piVersion}. Goal 05 release binary SHA-256 \`${createHash("sha256").update(readFileSync(binary)).digest("hex")}\`.`, "",
    "Two Pi RPC processes sent real inference requests to a deterministic HTTP endpoint on loopback. The endpoint returned Bash tool calls. The stdio fixture recorded frames exchanged with the real `ap mcp` child. It delayed selected wake frames and one CLI response to reproduce specific event orderings.", "",
    "Run `AP_BIN=/absolute/path/to/ap npm run e2e:agent-post`. Set `AGENT_POST_E2E_REPORT` to save the wire and evidence from that run.", "",
    "## Disconnect to active", "", "The timer starts when the driver commands disconnect and ends when the relay records the next correlated `active`. Resume and switch timings include Pi's RPC session replacement. Restart includes killing the daemon and the relay reconnect delay.", "",
    `${values.length} successful samples in ${samples.length} attempts. ${samples.length - values.length} failed attempts. ${distribution}`, "",
    "| Scenario | Milliseconds | Failure |", "| --- | ---: | --- |",
    ...samples.map(({ scenario, ms, error }) => `| ${scenario} | ${ms ?? "—"} | ${error ?? "—"} |`), "",
    "These local samples use the default 10 s departure grace. The scenarios have different recovery costs. The daemon case includes the initial 250 ms client reconnect delay. Production tail latency remains unmeasured.", "",
    "## Scenario evidence", "", "`→` is Pi to `ap mcp`. `←` is a frame forwarded by the relay to Pi. `held` is a real frame captured before delivery. Relay IDs distinguish connections that reuse JSON-RPC request ID 3.", ""];
  for (const { name, from, to, details } of scenarios) {
    lines.push(`### ${name}`, "", "```json", JSON.stringify(details, null, 2), "```", "", "```jsonl");
    for (const row of frames.slice(from, to)) lines.push(JSON.stringify(row));
    lines.push("```", "");
  }
  return lines.join("\n");
}

let piVersion;
try {
  const manifest = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
  const optInDirectory = join(repo, "extensions/agent-post");
  assert(manifest.pi.extensions.every((entry) => {
    const path = resolve(repo, entry);
    return path !== optInDirectory && !path.startsWith(`${optInDirectory}${sep}`);
  }), "Agent Post must remain outside the preset default extension inventory");
  const configured = process.env.AP_BIN || "ap";
  const candidates = configured.includes("/") ? [resolve(configured)]
    : process.env.PATH.split(delimiter).map((directory) => resolve(directory, configured));
  binary = candidates.find((candidate) => {
    try { accessSync(candidate, constants.X_OK); return true; } catch { return false; }
  });
  assert(binary, "Set AP_BIN to the executable Goal 05 ap binary or put ap on PATH");
  ({ stdout: piVersion } = await execute(join(repo, "node_modules/.bin/pi"), ["--version"], { env: storedEnv }));
  piVersion = piVersion.trim();
  mkdirSync(paths);
  const shim = join(repo, "scripts/fixtures/agent-post-relay.mjs");
  writeFileSync(join(paths, "ap"), readFileSync(shim), { mode: 0o700 });
  model = await startModel();
  await startDaemon();

  let alice, bob, a, b, bobAddress, aliceAddress, old;
  await scenario("Negotiate stdio and join through Pi Bash", async (from) => {
    alice = createPi("alice");
    bob = createPi("bob");
    [a, b] = await Promise.all([currentState(alice), currentState(bob)]);
    const connections = await Promise.all([activeFor(a.sessionId, from), activeFor(b.sessionId, from)]);
    for (const { stream } of connections) assert.equal(stream.frame.params.cursor, null);
    aliceAddress = (await prompt(alice, "ap join proof", (r) => r.ok && r.data.address)).data.address;
    bobAddress = (await prompt(bob, "ap join proof", (r) => r.ok && r.data.address)).data.address;
    return { piProcesses: [alice.child.pid, bob.child.pid], a: a.sessionId, b: b.sessionId, aliceAddress, bobAddress };
  });
  async function post(body) {
    return (await prompt(alice, `ap post proof --to ${bobAddress} --body '${body}'`,
      (r) => r.ok && r.data.targets?.length === 1)).data;
  }
  const bobWake = (from, body) => readWake(bob, from, body);
  const bobUnread = async () => (await ap(["status"], b.sessionId)).meta.unread;
  await scenario("Idle wake and no turn in the unrelated Pi", async (from) => {
    assert.equal((await currentState(bob)).isStreaming, false);
    const bobFrom = bob.frames.length;
    const modelFrom = model.requests.length;
    const sent = await post("idle-only");
    const received = await bobWake(bobFrom, "idle-only");
    await delay(150);
    const wakeRequests = model.requests.slice(modelFrom).filter((request) => request.wake);
    assert.deepEqual(wakeRequests.map((request) => request.index), [received.request]);
    assertOpaqueWake(onStream(streamFor(b.sessionId), occurrence));
    assert.equal(wire().slice(from).some((row) => row.relay === streamFor(a.sessionId).relay
      && row.frame.method === occurrence), false);
    assert.equal(received.item.id, sent.id);
    assert.equal(await bobUnread(), 0);
    return { recipientWasIdle: true, delivered: received, wakeRequestCount: wakeRequests.length };
  });
  await scenario("Busy steer through the in-flight Pi tool loop", async () => {
    const gate = model.holdBusy();
    const bobFrom = bob.frames.length;
    assert.equal((await bob.call("prompt", { message: "e2e: busy" })).disposition, "started");
    await waitFor("blocked inference", () => Number.isInteger(gate.request));
    assert.equal((await currentState(bob)).isStreaming, true);
    try {
      await post("busy-only");
      await waitFor("Pi processed the wake while inference was blocked", () => bob.frames.slice(bobFrom)
        .some((frame) => frame.type === "entry_appended" && frame.entry.customType === cursorType));
    } finally { gate.release(); }
    const received = await bobWake(bobFrom, "busy-only");
    const starts = bob.frames.slice(bobFrom).filter((frame) => frame.type === "agent_start");
    assert.equal(starts.length, 1, "steer must run within the existing agent run");
    const continuation = model.requests.find((request) => request.index > gate.request
      && request.messages.some((message) => message.tool_call_id === `call_${gate.request}`));
    assert.equal(continuation?.index, received.request, "wake must steer the first tool continuation");
    return { blockedInference: gate.request, steeredContinuation: continuation.index, agentStarts: starts.length, delivered: received };
  });
  await scenario("Session switch fences an old wake and resume replays it", async (from) => {
    old = streamFor(b.sessionId);
    const previousCursor = savedCursor(b);
    assert(previousCursor, "B must persist a cursor before detaching");
    writeFileSync(hold, "");
    const beforeRequest = model.requests.length;
    await post("resume-only");
    const delayed = await waitFor("relay held the old wake", () => onStream(old, occurrence, "held"));
    const next = await withLatency("B → new unrelated session in B process", () => bob.call("new_session"), async () => {
      const state = await currentState(bob);
      assert.notEqual(state.sessionId, b.sessionId);
      return activeFor(state.sessionId, from);
    });
    assert.equal(next.stream.frame.id, old.frame.id, "fixture must exercise request ID reuse");
    const frames = wire();
    const cancelled = frames.findIndex((row) => row.relay === old.relay && row.direction === "→"
      && row.frame.method === cancel && row.frame.params.requestId === old.frame.id);
    const forwarded = frames.findIndex((row) => row.relay === old.relay && row.direction === "←"
      && row.frame.params?.eventId === delayed.frame.params.eventId);
    assert(cancelled >= 0 && forwarded > cancelled, "fixture must forward the old wake after cancellation");
    await post("after-switch-only");
    await delay(200);
    assert.equal(model.requests.slice(beforeRequest).filter((request) => request.wake).length, 0);
    assert.equal(await bobUnread(), 2);
    const bobFrom = bob.frames.length;
    const resumeFrom = wire().length;
    const resumed = await withLatency("unrelated session → resume B", () => bob.call("switch_session", { sessionPath: b.sessionFile }),
      () => activeFor(b.sessionId, resumeFrom));
    assert.equal(resumed.stream.frame.params.cursor, previousCursor);
    const replay = await waitFor("resume replays the held event ID", () => onStream(resumed.stream, occurrence));
    assertOpaqueWake(replay);
    assert.equal(replay.frame.params.eventId, delayed.frame.params.eventId);
    const received = await bobWake(bobFrom, "resume-only");
    assert.equal(await bobUnread(), 0);
    return { oldSubscription: old.frame.id, newSubscription: next.stream.frame.id, pendingDuringSwitch: 2,
      lateEvent: delayed.frame.params.eventId, replayedEvent: replay.frame.params.eventId, delivered: received };
  });
  await scenario("Daemon crash and restart replay a committed wake", async (from) => {
    const before = wire();
    const current = before.findLast(({ frame }) => frame.method === "events/stream"
      && frame.params.arguments.session === `pi:${b.sessionId}`);
    const previousCursor = savedCursor(b);
    const bobFrom = bob.frames.length;
    writeFileSync(hold, "");
    await post("restart-only");
    const delayed = await waitFor("relay held the pre-crash wake", () => onStream(current, occurrence, "held"));
    const recovered = await withLatency("daemon SIGKILL and automatic relay reconnect", async () => {
      const exit = await daemon.stop("SIGKILL");
      assert.equal(exit.signal, "SIGKILL");
    }, () => activeFor(b.sessionId, from));
    assert.equal(recovered.stream.frame.params.cursor, previousCursor);
    const replay = await waitFor("restarted daemon replays the held event ID", () => onStream(recovered.stream, occurrence));
    assertOpaqueWake(replay);
    assert.equal(replay.frame.params.eventId, delayed.frame.params.eventId);
    const received = await bobWake(bobFrom, "restart-only");
    assert.equal(await bobUnread(), 0);
    return { signal: "SIGKILL", replayedEvent: replay.frame.params.eventId, delivered: received };
  });
  await scenario("Departure wakes the unfetched post's author", async () => {
    const aliceFrom = alice.frames.length;
    const bobFrom = bob.frames.length;
    const current = streamFor(b.sessionId, scenarios.at(-1).from);
    writeFileSync(hold, "");
    const sent = await post("pending-at-departure");
    await waitFor("pending wake held until recipient exits", () => onStream(current, occurrence, "held"));
    assert.equal(await bobUnread(), 1);
    const start = Date.now();
    assert.deepEqual(await bob.stop(), { code: 0, signal: null });
    assert(onStream(current, cancel, "→"), "leaving Pi must cancel its wake stream");
    assert.equal(toolResult(bob, bobFrom, (r) => r.data?.items?.length), undefined);
    const delivered = await readWake(alice, aliceFrom, "disconnected", 15_000);
    assert.equal(delivered.item.author, "system");
    assert(delivered.item.body.includes(bobAddress));
    assert.equal((await ap(["status"], a.sessionId)).meta.unread, 0);
    return { unfetched: sent.id, noticeAfterMs: Date.now() - start, delivered };
  });
  await scenario("Cold start reconciles pending attention without a later post", async (from) => {
    bob = createPi("bob", { fresh: true, enabled: false });
    b = await currentState(bob);
    bobAddress = (await prompt(bob, "ap join proof", (r) => r.ok && r.data.address)).data.address;
    assert(b.sessionFile && existsSync(b.sessionFile));
    assert.equal(savedCursor(b), undefined);
    assert.equal(streamFor(b.sessionId, from), undefined, "the cold-start session must have no previous subscription");
    assert.deepEqual(await bob.stop(), { code: 0, signal: null });
    const sent = await post("cold-only");
    assert.equal(await bobUnread(), 1);
    const coldFrom = wire().length;
    bob = createPi("bob", { file: b.sessionFile });
    const { stream } = await activeFor(b.sessionId, coldFrom);
    assert.equal(stream.frame.params.cursor, null);
    const received = await bobWake(0, "cold-only");
    assert.equal(received.item.id, sent.id);
    assert.equal(onStream(stream, occurrence), undefined, "cold start must wake from unread reconciliation");
    assert.equal(await bobUnread(), 0);
    return { pendingCount: 1, streamCursor: null, delivered: received };
  });
  await scenario("A wake arrives after the reconciliation snapshot", async (from) => {
    writeFileSync(holdStatus, "");
    const snapshot = `${holdStatus}.json`;
    let sent, event, bobFrom;
    try {
      await bob.call("new_session");
      b = await currentState(bob);
      const { stream } = await activeFor(b.sessionId, from);
      const status = await waitFor("real status returned before the mention",
        () => existsSync(snapshot) && JSON.parse(readFileSync(snapshot, "utf8")));
      assert.equal(status.meta.unread_known, true);
      assert.equal(status.meta.unread, 0);
      bobAddress = (await prompt(bob, "ap join proof", (r) => r.ok && r.data.address)).data.address;
      bobFrom = bob.frames.length;
      sent = await post("after-unread-snapshot");
      event = await waitFor("wake reached the open stream while the snapshot was held", () => onStream(stream, occurrence));
      assertOpaqueWake(event);
      // Let the separate Pi process drain the MCP pipe before unblocking CLI stdout.
      await delay(100);
      assert.equal(bob.frames.slice(bobFrom).some((entry) => entry.type === "agent_start"), false);
    } finally {
      unlinkSync(holdStatus);
    }
    const received = await bobWake(bobFrom, "after-unread-snapshot");
    assert.equal(received.item.id, sent.id);
    assert.equal(await bobUnread(), 0);
    return { snapshotUnread: 0, event: event.frame.params.eventId, delivered: received };
  });
  await scenario("Both Pi processes cancel their current streams on shutdown", async () => {
    const activeStreams = [a, b].map(({ sessionId }) => wire().findLast(({ frame }) =>
      frame.method === "events/stream" && frame.params.arguments.session === `pi:${sessionId}`));
    const exits = await Promise.all([alice.stop(), bob.stop()]);
    for (const exit of exits) assert.deepEqual(exit, { code: 0, signal: null });
    for (const stream of activeStreams) assert(onStream(stream, cancel, "→"));
    return { exits, cancelledRelays: activeStreams.map(({ relay }) => relay) };
  });
  assert.deepEqual(model.errors, []);
} catch (error) {
  console.error(error);
  for (const child of children) if (child.errorText) console.error(child.errorText);
  process.exitCode = 1;
} finally {
  model?.close();
  await Promise.all([...children].filter((child) => child !== daemon).map((child) => child.stop()));
  if (binary && daemon) {
    try { await ap(["daemon", "stop"]); } catch (error) { console.error(error.message); process.exitCode = 1; }
    await daemon.stop("SIGTERM");
  }
  try {
    if (binary && process.env.AGENT_POST_E2E_REPORT) writeFileSync(resolve(process.env.AGENT_POST_E2E_REPORT), report());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
