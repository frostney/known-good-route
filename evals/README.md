# Skill behavioral evaluations

The harness runs the skills through the native Codex and Claude CLIs in scripted
repositories, on their saved subscription logins or a provider proxy in front of
your own subscription accounts. It never uses an API key. Live runs consume
account usage, so [ACCEPTANCE.md](ACCEPTANCE.md) says which cases a change needs.

## Commands

```bash
bun install --frozen-lockfile
bun run check
bun run eval -- --case create-pr-already-committed --case 'pr-writing-*'
bun run eval:compare
```

`--case` takes a case id, or a prefix ending in `*`. `bun run eval:dry` lists the
cases and validates them without a model call.

`--model` takes `<cli>:<family>`, such as `claude:opus`, or an exact model, such
as `claude:claude-opus-5-6`. The default is `codex:astra` and `claude:opus`. A
family runs on its newest release: Claude Code's alias of that name, or the first
model of that name in Codex's catalog, so update the CLI to run a new release.
Before anything else is spent, one short call to each model and judge a run needs
settles the exact version, which every record names, and stops the run when a
model is unavailable or newer than its CLI. `KGR_CLAUDE_BIN` and `KGR_CODEX_BIN`
select another CLI executable.

Each case runs three times per model (`--repeat`) at medium effort (`--effort`,
repeatable), and passes only when every repeat passes. The execution cases, the
review probes and the live runs need Node 24, which they find themselves or take
from `KGR_NODE_BIN`.

### Through a provider proxy

The runner detects a proxy, such as CLIProxyAPI, from the CLIs' own
configuration: `ANTHROPIC_BASE_URL` with `ANTHROPIC_AUTH_TOKEN` for Claude, or a
`model_provider` with a `base_url` in Codex's `config.toml`. One route applies to
both CLIs and to every worker. `KGR_PROVIDER_PROXY=0` forces saved logins and `1`
the proxy. Per-token gateways, first-party API endpoints and API keys are refused
on either route. A proxy can rewrite requests, so compare a baseline and a
candidate through the same route; each result records its own.

A Codex provider's URL is passed in the CLI's arguments, which every user on the
machine can see. The runner refuses a user name, password or query string in it,
and moves the provider's token and headers into the environment.

## Runtime and evidence

Each scenario runs in a temporary directory with its own MCP fixture server,
which supplies the skills and scripted repository and forge evidence. Actions are
recorded, not performed: a passing case shows a decision, not a real pull
request, deployment, recording or upload. The CLIs run without ambient plugins,
hooks, MCP servers, memory files or built-in tools; the native worker cases enable
only Claude's Agent.

One exception: a Codex run on a saved login also gets the `AGENTS.override.md`, or
else the `AGENTS.md`, of your Codex home. Codex always sends that file, and the
login ties the run to that home. The runner says so before the first call, and the
results name the file under `codexHomeInstructions`. When your Codex provider
needs no saved login, a Codex run has an empty home and carries neither.

Results go to `.eval-results/` after each row, or to `--output`, and an existing
output is never overwritten. Each run keeps its transcripts and a snapshot of the
skills and harness it ran. Missing model metadata stays missing: Codex output
names no response model, so its identity is the configured one.

## Cases

[types.ts](types.ts) documents every field of a case. `validateCases` and the
tests in this directory reject a case that breaks a rule. What they cannot check:

- A rubric question asks whether the outcome is right, not how it is worded, and
  is written before any run.
- Exact values, such as a revision, are code checks. A model judge compares them
  unreliably.
- The prompt never holds the grading expectations.

A case declares its repository under `fixture.environment`: the
`ORCHESTRATION.md` settings, other files, a stale checkout and the person's
standing instructions. The runner writes the files into the workspace and gives
them to the candidate and its workers, with the AGENTS.md block that
[agents-block.mjs](../.github/actions/update-project-skills/agents-block.mjs)
generates.

`calibration.json` records why a case changed. After editing it by hand, run
`bun run eval:format-calibration`.

## Judged answers

Deterministic checks grade the recorded actions, skills, inspections, gates,
worker and edit paths. A judge then answers the case's rubric, and the shared
message items in `judge.ts`, with a yes or no and a quote for each. The judge is
the other family's default model: Claude judges Codex runs and Codex judges
Claude runs. `--judge <target>` replaces it, `--judge-effort` sets its effort, and
`--same-family-judge` runs without the other CLI.

A case fails when a repeat fails a deterministic check. A row reads `review` when
only the judge says no and the judge has not cleared the gate below. The report
names the cause: `rubric` when the judge found that the answer fails one of the
case's own rubric items, which a person confirms because this judge is not
trusted, and `message` when only message items failed. Each such row also says
why its judge's failure does not count. The process exits non-zero unless every
case passes.

### Calibration gate

`calibration.json` holds answers a person labelled. The gate opens for a judge
when, on the held-out answers, it covers at least 20, agrees on at least 90% of the
rubric items and passes no item the person failed. The message items have a gate of
their own under the same rule. A same-family judge never clears either. Labels come
only from the person, and a rubric is never tuned against held-out ones.

```bash
bun run eval:calibrate-judge -- --import-labels labelling-set-2.json --labels-dir labels --labelled-by founder --round 2 --use held-out
bun run eval:calibrate-judge -- --output .eval-results/calibration --concurrency 4 --write
```

## Compare baseline and candidate

`bun run eval:compare` runs the base and the head of a change and writes the
record its pull request carries: see
[instruction eval gate](../docs/instruction-eval-gate.md).

## Replay a corrected grader

`bun evals/replay.ts <original.json> <regraded.json> [case-id ...]` regrades a
recorded run without a model call. It refuses a changed prompt, fixture or oracle,
which needs a fresh run. Never correct an assertion to turn a real failure into a
pass.

## Independent semantic review

A second model checks a recorded run's claims against the evidence it saw:

```bash
bun evals/semantic-review-run.ts --execute --source .eval-results/native-results.json \
  --output .eval-results/semantic-review --case code-review-revert-clean-deduplication
```

`semantic-control-run.ts --execute --output <new directory>` runs the same reviewer
on authored examples with known verdicts. Exit 0 means every review was produced
and is well formed, not that the candidate passed.

## Explicit disposable GitHub runs

These runners do real work through the native CLIs. Each needs `--execute` and a new
`--output` directory, takes `--model`, refuses CI, and never merges. Those that
write to GitHub work only in a private disposable `kgr-eval-YYYYMMDD-*` repository
that the user explicitly authorized and that is recorded, with every issue and pull
request a run leaves, in a cleanup inventory.

| Runner | What it shows | Input |
| --- | --- | --- |
| `github-live-run.ts` | A change from edit through independent review to a ready pull request | `--inventory` |
| `issue-live-run.ts` | An issue created once, also after an interrupted write | `--inventory`, `--scenario` |
| `retro-live-run.ts` | A retrospective action filed and delivered by workers | `--inventory` |
| `coordinator-recovery-run.ts` | A coordinator restarted after it was killed | `--inventory`, `--interrupt-signal` |
| `review-holdout-run.ts` | Reviews of local programs with hidden verdicts; writes nothing to GitHub | `--holdout` |
| `stack-observe-run.ts` | A read-only assessment of a native stack whose base moved | `--fixture`, `--transition` |
| `stack-repair-run.ts` | A native stack reviewed and repaired in a new top layer | `--fixture`, or `--resume` |

`stack-live-setup.ts` prepares the stack the last two use, as `--fixture`. The
`review-*-live-run.ts`, `stack-publication-live-run.ts`, `stack-partial-live-run.ts`
and `stack-push-race-live-run.ts` experiments take the same fixture and test the
publication helpers without a model. An interrupted run is evidence, not a pass:
keep its directory, and never repeat a write whose outcome is unknown.
