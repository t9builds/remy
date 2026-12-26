/** Batches the daemon's refreshes: `run` goes `ms` after the first call for that delay, and calls for the same delay in between share it. */

export function coalesce(run: () => void) {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  return (ms: number) => {
    if (timers.has(ms)) return;
    timers.set(
      ms,
      setTimeout(() => {
        timers.delete(ms);
        run();
      }, ms),
    );
  };
}
