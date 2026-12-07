import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { streamWake, wakeHint, type WakeFrame } from "./mcp.ts";

const exec = promisify(execFile);
const cursorEntry = "agent-post-wake-cursor";

async function unread(binary: string, cwd: string, sessionId: string, signal: AbortSignal): Promise<number> {
  const env: NodeJS.ProcessEnv = { ...process.env, PI_SESSION_ID: sessionId };
  for (const key of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "ANTIGRAVITY_CONVERSATION_ID", "AGENT_POST_SESSION"]) {
    delete env[key];
  }
  const { stdout } = await exec(binary, ["status"], { cwd, env, signal, timeout: 5_000 });
  const status = JSON.parse(stdout);
  const count = status?.meta?.unread;
  if (status?.ok !== true || status.meta?.unread_known !== true || !Number.isSafeInteger(count) || count < 0) {
    throw new Error("ap status did not return a known unread count");
  }
  return count;
}

async function follow(pi: ExtensionAPI, ctx: ExtensionContext, binary: string, signal: AbortSignal) {
  const sessionId = ctx.sessionManager.getSessionId();
  let cursor: string | null = null;
  for (const entry of ctx.sessionManager.getEntries().reverse()) {
    if (entry.type !== "custom" || entry.customType !== cursorEntry) continue;
    const data = entry.data as { sessionId?: unknown; cursor?: unknown } | null;
    if (data?.sessionId === sessionId && typeof data.cursor === "string") {
      cursor = data.cursor;
      break;
    }
  }

  let backoff = 250;
  let warned = false;
  while (!signal.aborted) {
    const attempt = new AbortController();
    const attemptSignal = AbortSignal.any([signal, attempt.signal]);
    let pending: string | undefined;
    let reconciliation: Promise<void> | undefined;
    let reconciliationError: unknown;
    let sawEvent = false;
    let active = false;

    function save(next: string) {
      if (cursor === next) return;
      pi.appendEntry(cursorEntry, { sessionId, cursor: next });
      cursor = next;
    }
    function hint() {
      if (attemptSignal.aborted || ctx.sessionManager.getSessionId() !== sessionId) return;
      pi.sendMessage({ customType: "agent-post-wake", content: wakeHint, display: true },
        ctx.isIdle() ? { triggerTurn: true } : { deliverAs: "steer" });
    }
    function receive(frame: WakeFrame) {
      if (attemptSignal.aborted) return;
      if (frame.kind === "active" && (!active || frame.truncated)) {
        active = true;
        pending = frame.cursor;
        if (reconciliation) return;
        reconciliation = unread(binary, ctx.cwd, sessionId, attemptSignal).then((count) => {
          if (attemptSignal.aborted) return;
          if (count > 0 || sawEvent) hint();
          if (pending) save(pending);
          sawEvent = false;
          warned = false;
          backoff = 250;
          reconciliation = undefined;
        }).catch((error) => {
          if (attemptSignal.aborted) return;
          reconciliationError = error;
          attempt.abort();
        });
        return;
      }
      if (reconciliation) {
        pending = frame.cursor;
        sawEvent ||= frame.kind === "event";
        return;
      }
      if (frame.kind === "event") hint();
      save(frame.cursor);
    }

    try {
      await streamWake(binary, ctx.cwd, `pi:${sessionId}`, cursor, attemptSignal, receive);
      if (reconciliationError) throw reconciliationError;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
      if (!signal.aborted && !warned) {
        ctx.ui.notify(`Agent Post wake disconnected: ${String(error)}`, "warning");
        warned = true;
      }
    } finally {
      attempt.abort();
      await reconciliation;
    }
    if (signal.aborted) return;
    await delay(backoff, undefined, { signal }).catch(() => {});
    backoff = Math.min(backoff * 2, 5_000);
  }
}

export default function agentPost(pi: ExtensionAPI) {
  let current: { abort: AbortController; done: Promise<void> } | undefined;
  pi.on("session_start", (_event, ctx) => {
    current?.abort.abort();
    if (process.env.AGENT_POST_DISABLE === "1") {
      current = undefined;
      return;
    }
    const abort = new AbortController();
    const configured = process.env.AP_BIN || "ap";
    const binary = configured.includes("/") ? resolve(configured) : configured;
    current = { abort, done: follow(pi, ctx, binary, abort.signal).catch((error) => {
      if (!abort.signal.aborted) ctx.ui.notify(`Agent Post wake stopped: ${String(error)}`, "warning");
    }) };
  });
  pi.on("session_shutdown", async () => {
    const binding = current;
    current = undefined;
    binding?.abort.abort();
    await binding?.done;
  });
}
