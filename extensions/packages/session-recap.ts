import type { ExtensionAPI, ExtensionContext, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import registerRecap from "@tmustier/pi-session-recap/index.ts";

export default function sessionRecapAdapter(pi: ExtensionAPI): void {
  // Recap 0.6.1 checks hasUI from a startup timer that survives shutdown.
  // Pi 1.9 throws on that getter once the originating runner is invalidated.
  let activeStart: ExtensionContext | undefined;
  pi.on("session_shutdown", () => { activeStart = undefined; });

  const on = new Proxy(pi.on, {
    apply(register, receiver, [name, handler]) {
      if (name !== "session_start") return Reflect.apply(register, receiver, [name, handler]);
      return pi.on("session_start", (event: SessionStartEvent, ctx: ExtensionContext) => {
        activeStart = ctx;
        const recapContext = Object.create(ctx, {
          hasUI: { get: () => activeStart === ctx && ctx.hasUI },
        });
        return handler(event, recapContext);
      });
    },
  });
  registerRecap({ ...pi, on });
}
