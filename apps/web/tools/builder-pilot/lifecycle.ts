export function pilotLifecycle() {
  const handlers: Array<() => void | Promise<void>> = [];
  let closing: Promise<void> | undefined;
  async function release() {
    let failed = false;
    for (const close of handlers.reverse()) {
      try {
        await close();
      } catch {
        failed = true;
      }
    }
    if (failed) throw Error('PILOT_CLOSE_FAILED');
  }
  return {
    add(close: () => void | Promise<void>) {
      if (closing) throw Error('PILOT_CLOSING');
      handlers.push(close);
    },
    close() {
      closing ??= release();
      return closing;
    },
  };
}
