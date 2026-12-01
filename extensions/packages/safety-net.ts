import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default async function safetyNetAdapter(pi: ExtensionAPI): Promise<void> {
  // cc-safety-net exports only its library entry; its Pi extension ships beside it
  // in dist/pi. Resolve it relative to the public export so hoisted installs work.
  const packageEntry = import.meta.resolve("cc-safety-net");
  const { default: registerSafetyNet } = await import(new URL("./pi/index.js", packageEntry).href);
  registerSafetyNet(pi);
}
