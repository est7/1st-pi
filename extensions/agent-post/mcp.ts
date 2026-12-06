import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const version = "2026-07-28";
const extension = "io.modelcontextprotocol/events";
const protocolMeta = { "io.modelcontextprotocol/protocolVersion": version };
const subscriptionKey = "io.modelcontextprotocol/subscriptionId";
export const wakeHint = "run: ap read";

export type WakeFrame = {
  kind: "active" | "event" | "heartbeat";
  cursor: string;
  truncated?: boolean;
};

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

// The relay owns these request IDs. A replacement relay can reuse them because
// callbacks from the old relay are fenced by its abort signal.
export function streamWake(
  binary: string,
  cwd: string,
  session: string,
  cursor: string | null,
  signal: AbortSignal,
  receive: (frame: WakeFrame) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ["mcp"], { cwd, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let phase: "discover" | "list" | "subscribing" | "active" = "discover";
    let ending = false;
    let failure: Error | undefined;
    let deadline: ReturnType<typeof setTimeout>;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let heartbeatMs = 30_000;

    function send(method: string, params: object, id?: number) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    }
    function expectFrame(ms: number) {
      clearTimeout(deadline);
      deadline = setTimeout(() => stop(new Error(`MCP timed out during ${phase}`)), ms);
    }
    function stop(error?: Error) {
      if (ending) return;
      ending = true;
      failure = error;
      clearTimeout(deadline);
      lines.close();
      if (!child.stdin.destroyed && (phase === "subscribing" || phase === "active")) {
        send("notifications/cancelled", { requestId: 3 });
      }
      child.stdin.end();
      killTimer = setTimeout(() => child.kill("SIGKILL"), 500);
      killTimer.unref();
    }
    const abort = () => stop();
    signal.addEventListener("abort", abort, { once: true });
    child.stdin.on("error", stop);
    child.on("error", stop);
    child.on("close", (code, exitSignal) => {
      clearTimeout(deadline);
      clearTimeout(killTimer);
      signal.removeEventListener("abort", abort);
      if (signal.aborted) resolve();
      else reject(failure ?? new Error(`ap mcp disconnected (${exitSignal ?? code})`));
    });

    lines.on("line", (line) => {
      if (ending || signal.aborted) return;
      try {
        const frame = object(JSON.parse(line));
        if (frame?.jsonrpc !== "2.0") throw new Error("Invalid MCP JSON-RPC frame");
        if (frame.error && frame.id === (phase === "discover" ? 1 : phase === "list" ? 2 : 3)) {
          throw new Error(`MCP ${phase}: ${object(frame.error)?.message ?? "request failed"}`);
        }
        const result = object(frame.result);
        if (phase === "discover" && frame.id === 1) {
          const extensions = object(object(result?.capabilities)?.extensions);
          if (result?.resultType !== "complete" || !Array.isArray(result.supportedVersions)
            || !result.supportedVersions.includes(version) || !object(extensions?.[extension])) {
            throw new Error(`ap mcp must advertise MCP ${version} with Events`);
          }
          phase = "list";
          expectFrame(5_000);
          send("events/list", { _meta: protocolMeta }, 2);
          return;
        }
        if (phase === "list" && frame.id === 2) {
          const wake = Array.isArray(result?.events)
            && result.events.map(object).find((event) => event?.name === "wake");
          if (result?.resultType !== "complete" || !wake || !Array.isArray(wake.delivery)
            || !wake.delivery.includes("push")) throw new Error("MCP wake push is unavailable");
          phase = "subscribing";
          expectFrame(5_000);
          send("events/stream", { name: "wake", arguments: { session }, cursor, _meta: protocolMeta }, 3);
          return;
        }
        const params = object(frame.params);
        if (object(params?._meta)?.[subscriptionKey] !== 3) return;
        if (typeof params?.cursor !== "string" || !params.cursor) throw new Error("MCP wake cursor is missing");
        if (frame.method === "notifications/events/active" && (phase === "subscribing" || phase === "active")) {
          if (typeof params.truncated !== "boolean" || typeof params.heartbeatMs !== "number"
            || params.heartbeatMs < 1 || params.heartbeatMs > 120_000) throw new Error("Invalid MCP active frame");
          phase = "active";
          heartbeatMs = params.heartbeatMs;
          expectFrame(heartbeatMs + 5_000);
          receive({ kind: "active", cursor: params.cursor, truncated: params.truncated });
          return;
        }
        if (phase !== "active") return;
        if (frame.method === "notifications/events/heartbeat") {
          expectFrame(heartbeatMs + 5_000);
          receive({ kind: "heartbeat", cursor: params.cursor });
        }
        if (frame.method === "notifications/events/event") {
          const data = object(params.data);
          if (params.name !== "wake" || typeof params.eventId !== "string" || !data
            || Object.keys(data).length !== 1 || data.hint !== wakeHint) throw new Error("Invalid MCP wake event");
          expectFrame(heartbeatMs + 5_000);
          receive({ kind: "event", cursor: params.cursor });
        }
      } catch (error) {
        stop(error instanceof Error ? error : new Error(String(error)));
      }
    });

    if (signal.aborted) abort();
    else {
      expectFrame(5_000);
      send("server/discover", {}, 1);
    }
  });
}
