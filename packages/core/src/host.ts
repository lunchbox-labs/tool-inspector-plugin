export interface AccessNotes {
  readonly always: readonly string[];
  /** Shown for tools checked under these permission names, such as `edit` for `write`. */
  readonly permission: Readonly<Record<string, readonly string[]>>;
}

export interface Host {
  readonly name: string;
  /** Host behaviour that the configured rules alone don't show. */
  readonly accessNotes: AccessNotes;
}
