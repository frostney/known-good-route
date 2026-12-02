// How long a test waits for something that happens at once on an idle
// machine, such as a process writing a file or exiting, before it calls the
// wait a hang. It only catches a hang, so it sits far above the seconds load
// can add. The per-test limit in bunfig.toml is twice it, so a test's own
// message comes before the runner's timeout.
export const hangGuardMs = 60_000;
