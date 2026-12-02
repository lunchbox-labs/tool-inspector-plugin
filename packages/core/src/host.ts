import type { PermissionAction } from "./access.ts";

/** Notes shown above a tool's agent access, each as one muted line. */
export interface AccessNotes {
  /** Shown for every tool. */
  readonly always?: readonly string[];
  /** Shown for tools checked under these permission names, such as `edit` for `write`. */
  readonly permission?: Readonly<Record<string, readonly string[]>>;
  /** Shown for these tool ids. */
  readonly tool?: Readonly<Record<string, readonly string[]>>;
}

/** What differs between the hosts Tool Inspector runs in. */
export interface Host {
  /** The host's name in messages, such as "OpenCode". */
  readonly name: string;
  /** How a tool's detail words each configured permission action. */
  readonly actionLabels: Readonly<Record<PermissionAction, string>>;
  /** Host behaviour that the configured rules alone don't show. */
  readonly accessNotes: AccessNotes;
  /** Notes about a tool that hold whichever agent uses it, by tool id, shown under its name. */
  readonly toolNotes?: Readonly<Record<string, readonly string[]>>;
  /**
   * Ids of the host's own agents, for hosts whose agent list doesn't mark them. A tool's detail
   * leaves out the hidden ones, such as `title`, which never take tool calls.
   */
  readonly nativeAgents?: readonly string[];
  /**
   * For hosts that list tools to server plugins only: what to do when the TUI part gets no
   * answer from this plugin's server part.
   */
  readonly serverPartHint?: string;
}
