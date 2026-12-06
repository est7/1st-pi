import { createServer } from "node:http";
import { once } from "node:events";

const hint = "run: ap read";

export async function startModel() {
  let busy;
  function holdBusy() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    busy = { request: undefined, release, gate };
    return busy;
  }
  const requests = [];
  const errors = [];
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") throw Error(`Unexpected inference route ${req.url}`);
      let body = "";
      for await (const chunk of req) body += chunk;
      const { messages, tools } = JSON.parse(body);
      const index = requests.length;
      const last = messages.at(-1);
      const text = typeof last.content === "string" ? last.content : last.content?.map((part) => part.text).join("");
      const wake = last.role === "user" && text === hint;
      requests.push({ index, at: Date.now(), messages, wake, lastRole: last.role });
      let command;
      if (wake) {
        command = "ap read";
      } else if (last.role === "user" && text?.startsWith("e2e: ")) {
        const input = text.slice(5);
        if (input === "busy") {
          if (!busy) throw Error("Busy request arrived without a gate");
          busy.request = index;
          await busy.gate;
          command = "printf 'busy tool completed'";
        } else if (input !== "settle") command = input;
      }
      if (command && !tools?.some((tool) => tool.function?.name === "bash")) throw Error("Pi request has no Bash tool");
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({
        id: `chatcmpl-${index}`, object: "chat.completion.chunk", created: 0, model: "agent-post-e2e",
        choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`);
      event({ role: "assistant" });
      if (command) {
        event({ tool_calls: [{ index: 0, id: `call_${index}`, type: "function", function: {
          name: "bash", arguments: JSON.stringify({ command }),
        } }] });
        event({}, "tool_calls");
      } else {
        event({ content: "e2e done" });
        event({}, "stop");
      }
      res.end("data: [DONE]\n\n");
    } catch (error) {
      errors.push(String(error));
      res.writeHead(500).end(String(error));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    requests, errors, holdBusy, url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => { busy?.release(); server.closeAllConnections(); server.close(); },
  };
}
