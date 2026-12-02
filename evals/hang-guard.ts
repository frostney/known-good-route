// How long a test waits for something that happens at once on an idle
// machine, such as a process writing a file or exiting, before it calls the
// wait a hang. It only catches a hang, so it sits far above the seconds load
// can add. The per-test limit, `--timeout` in package.json's test script, is
// twice it, so a test that waits once gives its own message before the
// runner's timeout; one that waits twice may meet the runner's limit first.
// The limit is on the command line because Bun 1.4.4, run locally, ignored
// `[test] timeout` in bunfig.toml; CI's Bun takes the flag too.
export const hangGuardMs = 60_000;

/**
 * Waits until DONE returns true, checking every INTERVAL milliseconds, and
 * fails naming WHAT once the hang guard has passed. DONE may throw to fail
 * at once, such as when a process it waits on has exited.
 */
export async function untilOrHang(done: () => boolean | Promise<boolean>, what: string, intervalMs = 10) {
  const end = Date.now() + hangGuardMs;
  while (!(await done())) {
    if (Date.now() > end) throw new Error(`${what} did not happen within the ${hangGuardMs / 1000}-second hang guard`);
    await Bun.sleep(intervalMs);
  }
}
