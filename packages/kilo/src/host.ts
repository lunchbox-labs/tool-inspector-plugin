import type { Host } from "@lunchbox-labs/tool-inspector-core";

export const kiloHost: Host = {
  name: "Kilo",
  accessNote:
    "Configured rules only. Kilo can still ask or deny at call time; saved approvals, hard limits, skill commands and sandbox escalation are not resolved here.",
};
