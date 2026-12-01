import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const RETENTION = "PI_CACHE_RETENTION";

export default async function cacheOptimizerAdapter(pi: ExtensionAPI): Promise<void> {
  // pi-cache-optimizer sets PI_CACHE_RETENTION=long on import and again on every
  // session start. An explicit non-long value the user started Pi with is a choice
  // (long retention costs more per cache write), so read it before the import and
  // put it back after each of those writes. Start Pi without it to get long retention.
  const explicit = process.env[RETENTION];
  const keepExplicit = () => {
    if (explicit !== undefined && explicit !== "long") process.env[RETENTION] = explicit;
  };
  const { default: registerCacheOptimizer } = await import("pi-cache-optimizer/index.ts");
  keepExplicit();
  registerCacheOptimizer(pi);
  // Registered after the package's own handler, so it runs after that handler's write.
  pi.on("session_start", keepExplicit);
}
