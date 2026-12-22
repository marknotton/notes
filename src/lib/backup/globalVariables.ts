import { globalDefs, sanitiseGlobals, type GlobalVars } from "../../../shared/variables"
import { exportGlobals, importGlobals } from "../variables/library"
import { registerBackupExtension } from "./extensions"

// ── Global variables in a backup ──────────────────────────────────────────────
// The definitions only (kind, formula, address, headers and so on). Secrets are
// never included, so a restored web variable names {secret.x} and needs the secret
// added on that device. Restored web and script variables don't run until they've
// been looked over in Settings → Variables.

export interface GlobalVariablesBackup { version: 1, globals: GlobalVars }

registerBackupExtension({
  key: "globalVariables",
  collect: () => ({ data: { version: 1, globals: exportGlobals() } satisfies GlobalVariablesBackup }),
  restore: (_store, raw) => {
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<GlobalVariablesBackup>
    const theirs = sanitiseGlobals(r.globals)
    if (globalDefs(theirs).size || Object.keys(theirs).length) importGlobals(theirs)
  }
})
