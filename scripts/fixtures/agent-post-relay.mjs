#!/usr/bin/env node
import { appendFileSync, existsSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const child = spawn(process.env.E2E_REAL_AP, args, { stdio: ["pipe", "pipe", "inherit"] });
child.on("error", (error) => { console.error(error); process.exitCode = 1; });
child.on("close", (code) => { process.exitCode = code ?? 1; process.stdin.destroy(); });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.stdin.on("error", () => {});
process.stdout.on("error", () => { child.kill(); });

if (args[0] === "status" && existsSync(process.env.E2E_HOLD_STATUS)) {
  let response = "";
  const hold = process.env.E2E_HOLD_STATUS;
  child.stdin.end();
  child.stdout.setEncoding("utf8").on("data", (chunk) => { response += chunk; });
  child.on("close", (code) => {
    if (code !== 0) {
      process.stdout.write(response);
      return;
    }
    writeFileSync(`${hold}.tmp`, response);
    renameSync(`${hold}.tmp`, `${hold}.json`);
    const timer = setInterval(() => {
      if (existsSync(hold)) return;
      clearInterval(timer);
      process.stdout.write(response);
    }, 10);
  });
} else if (args[0] !== "mcp") {
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout);
} else {
  const relay = process.pid;
  const input = createInterface({ input: process.stdin });
  const output = createInterface({ input: child.stdout });
  let held;
  function record(direction, frame) {
    appendFileSync(process.env.E2E_WIRE, JSON.stringify({ relay, at: Date.now(), direction, frame }) + "\n");
  }
  function forward(line) {
    record("←", JSON.parse(line));
    process.stdout.write(line + "\n");
  }
  input.on("line", (line) => {
    const frame = JSON.parse(line);
    record("→", frame);
    if (frame.method === "notifications/cancelled" && held) {
      forward(held);
      held = undefined;
    }
    child.stdin.write(line + "\n");
  });
  input.on("close", () => child.stdin.end());
  output.on("line", (line) => {
    const frame = JSON.parse(line);
    if (frame.method === "notifications/events/event" && existsSync(process.env.E2E_HOLD_WAKE)) {
      unlinkSync(process.env.E2E_HOLD_WAKE);
      held = line;
      record("held", frame);
      return;
    }
    forward(line);
  });
}
