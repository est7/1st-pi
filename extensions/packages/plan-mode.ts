import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import registerPlanMode from "@narumitw/pi-plan-mode/dist/index.ts";
import { applyPresetDefault, migrateRetiredPlanModeTools, planModeToolsDefault } from "./preset-defaults.ts";

export default function planModeAdapter(pi: ExtensionAPI): void {
  // The package reads its settings file when /plan starts, so migrate/persist first.
  migrateRetiredPlanModeTools();
  applyPresetDefault(planModeToolsDefault, process.cwd());
  registerPlanMode(pi);
}
