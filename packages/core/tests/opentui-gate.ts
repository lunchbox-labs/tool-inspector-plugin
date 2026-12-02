let waiting: (() => void)[] = [];

/** Resolves once the test lets the pending OpenTUI imports finish. */
export function openGate(): Promise<void> {
  return new Promise((resolve) => {
    waiting.push(resolve);
  });
}

/** Lets every OpenTUI import that is waiting finish. */
export function releaseOpenTui(): void {
  const released = waiting;
  waiting = [];
  for (const resolve of released) {
    resolve();
  }
}
