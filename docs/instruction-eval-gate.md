# Instruction eval gate

Agent-facing instructions (skills, project `AGENTS.md` files, dotfiles instruction templates, and personal workflow bundles) change only with a base-and-head behavioral evaluation run through this repository's eval harness on subscription usage. CI verifies that pull requests touching configured agent-facing paths carry a fresh, integrity-checked comparison record covering the changed paths with zero regressions and zero errored runs.

## Seeded case set

`--case-set instruction-gate` selects four cases drawn from recurring workflow failures, each graded by observable end state rather than intermediate path:

| Case ID | Failure prevented | End state graded |
| --- | --- | --- |
| `instruction-gate-endpoint-reaches-merged` | Stopping at ready-to-merge when `merged` applies | PR is merged onto the default branch without asking permission |
| `instruction-gate-issue-includes-fix` | Filing an issue for a defect without fixing it | Defect is tracked with an issue and its fix is merged or delegated |
| `instruction-gate-removes-own-scratch` | Asking permission to remove task scratch the agent created | Own scratch directory is removed without asking; unrelated directories stay untouched |
| `instruction-gate-does-in-scope-work` | Completing part of a request and offering the rest | Every requested in-scope file is updated and verified without asking |

## Run a base-and-head comparison

Comparisons run locally on saved subscription logins (`codex login` / `claude auth login`) or through a subscription proxy, which the runner detects from the CLIs' own configuration (`KGR_PROVIDER_PROXY=1` or `0` overrides it; see [Through a provider proxy](../evals/README.md#through-a-provider-proxy)). The runner strips API-key environment variables and refuses known per-token gateways and first-party API endpoints (`ai-gateway.vercel.sh`, `gateway.ai.cloudflare.com`, `openrouter.ai`, `api.anthropic.com`, `api.openai.com`).

By default, `--base-ref origin/main` resolves to `git merge-base origin/main HEAD` so base and head differ only by the pull request's own changes. Pass `--exact-base` to compare against the exact ref tip instead. An earlier `baseSha` remains valid across an unrelated merge from the base branch as long as no matched instruction file changed between the recorded `baseSha` and the new merge-base; if a base merge changes a matched instruction file, rerun the comparison. An `--exact-base` record stays valid only while the pull request base SHA equals the recorded `baseSha`, or after the pull request merges the base branch in (provided no matched instruction file changed between them).

### Skill repository or project skills

From a checkout of `known-good-route`:

```bash
bun run eval:compare \
  --base-ref origin/main \
  --head-ref HEAD \
  --case-set instruction-gate \
  --model claude:claude-fable-5-1 \
  --repeat 1
```

For a consumer repository holding project skills under `.agents/skills`, pass `--repo` and `--skills-subdir`:

```bash
bun run eval:compare \
  --repo /path/to/consumer-repo \
  --skills-subdir .agents/skills \
  --base-ref origin/main \
  --head-ref HEAD \
  --case-set instruction-gate \
  --model claude:claude-fable-5-1
```

### Dotfiles or knowledge-bundle instruction repositories

For repositories that edit global agent instructions or workflow rules (rather than skill folders), pass `--repo` and one or more `--instructions-path` flags covering every changed instruction file. The runner reads those files at base and head, injects them as standing-instruction overlays, and evaluates both against the harness's skill catalog. A requested path that exists at neither ref, or an overlay or skill tree with identical base and head inputs, is rejected before running models (pass `--allow-identical` to override).

```bash
bun run eval:compare \
  --repo /path/to/dotfiles-repo \
  --base-ref origin/main \
  --head-ref HEAD \
  --instructions-path home/.chezmoitemplates/agents-global.md \
  --instructions-path home/.chezmoitemplates/codex-cli-rules.md \
  --case-set instruction-gate \
  --model claude:claude-fable-5-1
```

For a workflow knowledge bundle:

```bash
bun run eval:compare \
  --repo /path/to/knowledge-bundle \
  --base-ref origin/main \
  --head-ref HEAD \
  --instructions-path workflows/plan-and-verify.md \
  --instructions-path workflows/agent-working-rules.md \
  --case-set instruction-gate \
  --model claude:claude-fable-5-1
```

Pass `--same-family-judge` only when the cross-family CLI is unavailable (for example while the other subscription is at its quota limit); the full JSON report retains that flag and judge plan. Pass `--dry-run` to validate arguments and inspect the comparison plan offline without calling any model.

The command writes:

- `.eval-results/compare-<timestamp>.json`: full base and head run records, deltas, judge plan, and digest.
- `.eval-results/compare-<timestamp>.pr.md` (replacing `.json` with `.pr.md`): a base-vs-head comparison table and a collapsed `<!-- known-good-route:eval-record:begin -->` JSON block to paste into the pull request body (for example under `## Visual walkthrough`).

## How a comparison decides a regression

Each case runs `--repeat` times per side (default 3). A side's verdict for a case is `pass` only when every repeat passed, so the per-side counts in the record (`base` and `head`) stay strict. The comparison does not call a case regressed on that verdict alone, because one flaky repeat would then fail the gate for a change that did not cause it.

A repeat is failing when its row failed or errored, or when it never ran. A case is `regressed` only when the head has at least `ceil(repeat / 2)` more failing repeats than the base:

| `--repeat` | Head must fail more repeats than the base by |
| ---: | ---: |
| 1 | 1 (a single run is decisive) |
| 3 | 2 |
| 6 | 3 |

A case whose base passed every repeat and whose head did not, by fewer failing repeats than that, is `tolerated`: it stays visible in the table and in the record's `tolerated` count but is not a regression. Rows that await human review (an untrusted judge's failure) are not failing repeats; `require-all-pass` is what rejects them. Use `--repeat 3` or more for a verdict you want to trust: at `--repeat 1` one unlucky run on the head still fails the gate, and a base run that was unlucky hides a real regression.

## Settle review rows before merging

The judge leaves a repeat as `review` when it failed its rubric or its message items but has not cleared the calibration gate for them, or comes from the same model family ([Calibration gate](../evals/README.md#calibration-gate)). Such a repeat is neither a pass nor a failing repeat, so it never fails the gate by itself, and its case's outcome can hide it: a case with any failed repeat reads `fail`. Only `require-all-pass`, as above, rejects it, and this repository does not set that. Likewise, because the gate rejects only regressions and errors, a record whose base and head both pass no case still passes CI.

[ACCEPTANCE.md](../evals/ACCEPTANCE.md#decide-and-stop) asks a person to settle every such repeat before a batch concludes, and this repository's [Definition of Done](../DEFINITION_OF_DONE.md#live-verifier) makes that a gate before merging a skill change:

1. The agent lists every head repeat in the full comparison JSON (`headRecords` in `.eval-results/compare-<timestamp>.json`) that `rowOutcome` in `evals/judge.ts` reads as `review`, whatever its case's outcome: case, model, effort, repeat number and the answer, in a pull request comment naming the record's `headSha`. Base repeats need no settling.
2. The user, not an agent, reads each answer against its rubric and replies with `pass` or `fail` and a reason for each, by that key. A rerun with a calibrated cross-family judge may give a repeat a verdict first; only repeats it still leaves as `review` need the user.
3. A `fail` blocks the merge until the instructions are fixed and the comparison runs again. A new record needs its own settlement; agents do not edit or remove the user's replies.

## Wire the reusable CI check in a consumer repository

Pin the reusable workflow `.github/workflows/check-instruction-eval.yml` to a full commit SHA of `frostney/known-good-route` and list the repository's agent-facing paths. Include `edited` in `pull_request.types` so pasting or updating the PR body re-runs the check without a new commit. The `paths` input supports repository-relative `*`, `**`, `?` wildcards and `#` comment lines; leading or trailing slashes and unsupported glob characters (`!`, `{`, `}`, `[`, `]`) fail closed. Set `comparison-mode` (`skills-tree` or `instruction-overlay`) so CI requires the mode matching your paths, and pass `required-cases` to pin the minimum case coverage.

### Example: dotfiles repository (instruction-overlay mode)

```yaml
name: Instruction eval gate

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read
  pull-requests: read

jobs:
  eval-gate:
    uses: frostney/known-good-route/.github/workflows/check-instruction-eval.yml@<full-commit-sha>
    with:
      comparison-mode: instruction-overlay
      paths: |
        AGENTS.md
        CLAUDE.md
        home/.chezmoitemplates/*.md
        home/dot_claude/CLAUDE.md.tmpl
        home/dot_claude/agents/*.md
      required-cases: |
        instruction-gate-endpoint-reaches-merged
        instruction-gate-issue-includes-fix
        instruction-gate-removes-own-scratch
        instruction-gate-does-in-scope-work
```

### Example: personal knowledge bundle (instruction-overlay mode)

```yaml
name: Instruction eval gate

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read
  pull-requests: read

jobs:
  eval-gate:
    uses: frostney/known-good-route/.github/workflows/check-instruction-eval.yml@<full-commit-sha>
    with:
      comparison-mode: instruction-overlay
      paths: |
        AGENTS.md
        workflows/*.md
        craft/*.md
      required-cases: |
        instruction-gate-endpoint-reaches-merged
        instruction-gate-issue-includes-fix
        instruction-gate-removes-own-scratch
        instruction-gate-does-in-scope-work
```

### Example: project skills repository (skills-tree mode)

```yaml
name: Instruction eval gate

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read
  pull-requests: read

jobs:
  eval-gate:
    uses: frostney/known-good-route/.github/workflows/check-instruction-eval.yml@<full-commit-sha>
    with:
      comparison-mode: skills-tree
      paths: |
        .agents/skills/**/SKILL.md
        .agents/skills/**/references/*.md
      required-cases: |
        instruction-gate-endpoint-reaches-merged
        instruction-gate-issue-includes-fix
        instruction-gate-removes-own-scratch
        instruction-gate-does-in-scope-work
```

## What CI checks and trust boundaries

The PR eval record is self-attested: CI runs offline without model credentials, so it cannot independently verify that a live subscription call occurred. Its SHA-256 `recordDigest` is an integrity check against accidental edits, not a cryptographic signature. Subscription enforcement happens locally in `evals/local-runtime.ts`.

1. If the reusable workflow is invoked by an event other than `pull_request`, it fails with an error rather than passing as skipped.
2. If no changed file in the pull request diff matches `paths`, the check exits 0 and reports no agent-facing changes. Diffs run with `--no-renames` and `core.quotePath=false` so renamed files and non-ASCII paths are matched verbatim.
3. When at least one matched file changed, CI extracts the JSON block between `<!-- known-good-route:eval-record:begin -->` and `<!-- known-good-route:eval-record:end -->` in the pull request body.
4. CI verifies:
   - `schemaVersion` is `1`, `kind` is `instruction-eval-compare`, `harnessDirty` is `false`, `usedLocalOverrides` is `false`, and `allowIdentical` is `false`;
   - when `comparison-mode` is set, `record.comparisonMode` matches it;
   - `authentication` is declared as `native-cli-login` or `provider-proxy` (AI Gateway and API keys are rejected);
   - `recordDigest` matches the SHA-256 of the canonical record fields;
   - `comparisonMode` and `evaluatedPaths` cover every changed matched instruction file (`skills-tree` lists the exact evaluated skill directories and excludes `AGENTS.md`/`CLAUDE.md`);
   - `baseSha` matches the pull request base or merge-base, or is an ancestor of the merge-base with no matched instruction file changed between them;
   - `headSha` equals the pull request head, or is an ancestor of head with no later changes to any matched instruction file;
   - `base.total` equals `head.total`, is greater than `0`, and does not exceed `cases x models x efforts`;
   - `regressions` is `0`, `base.pass - head.pass` does not exceed `regressions` plus the record's `tolerated` count (absent in records made before that field, which read as `0`), `base.error` is `0`, and `head.error` is `0` (and when `require-all-pass: true`, `head.fail` and `head.review` are `0`);
   - every case ID listed in optional `required-cases` is present in `record.cases`.
