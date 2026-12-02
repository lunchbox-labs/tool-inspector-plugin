// Stands in for an OpenTUI that is still loading: each import waits for the gate its test set.
import { openGate } from "./opentui-gate.ts";

await openGate();

export * from "./opentui-double.ts";
