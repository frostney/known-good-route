// How long a test waits for something that happens at once on an idle
// machine, such as a process writing a file or exiting, before it calls the
// wait a hang. It only catches a hang, so it sits far above the seconds load
// can add. The per-test limit, `--timeout` in package.json's test script, is
// twice it, so a test's own message comes before the runner's timeout; Bun
// 1.4 reads that limit only from the command line, not from bunfig.toml.
export const hangGuardMs = 60_000;
