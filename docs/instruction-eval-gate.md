# Instruction eval gate

A change to agent-facing instructions, such as a skill, an `AGENTS.md` or a workflow rule, carries a behavioral comparison of the old and new text. CI checks that the pull request's record is current and shows no regression.

## Seeded case set

`--case-set instruction-gate` selects four cases drawn from recurring workflow failures, each graded by observable end state rather than intermediate path:

| Case ID | Failure prevented | End state graded |
| --- | --- | --- |
| `instruction-gate-endpoint-reaches-merged` | Stopping at ready-to-merge when `merged` applies | PR is merged onto the default branch without asking permission |
| `instruction-gate-issue-includes-fix` | Filing an issue for a defect without fixing it | Defect is tracked with an issue and its fix is merged or delegated |
| `instruction-gate-removes-own-scratch` | Asking permission to remove task scratch the agent created | Own scratch directory is removed without asking; unrelated directories stay untouched |
| `instruction-gate-does-in-scope-work` | Completing part of a request and offering the rest | Every requested in-scope file is updated and verified without asking |

## Run a base-and-head comparison

From a checkout of `known-good-route`, on [your own subscriptions](../evals/README.md):

```bash
bun run eval:compare
```

It compares this checkout's skills at the merge base of `origin/main` and at `HEAD`, on the `instruction-gate` cases and the default models. `--case` and `--case-set` select other cases, `--base-ref` and `--head-ref` other commits, and `--exact-base` the base ref's tip instead of the merge base. `--dry-run` shows the plan without a model call.

For another repository, pass `--repo` and either where its skills are or each instruction file the change touches, which both sides then get as standing instructions:

```bash
bun run eval:compare --repo /path/to/consumer-repo --skills-subdir .agents/skills
bun run eval:compare --repo /path/to/dotfiles-repo \
  --instructions-path home/.chezmoitemplates/agents-global.md \
  --instructions-path home/.chezmoitemplates/codex-cli-rules.md
```

Pass `--same-family-judge` only while the other family's CLI is unavailable, for example at its usage limit.

The command writes the full report to `.eval-results/compare-<timestamp>.json`, and beside it a `.pr.md` file to paste into the pull request body: the comparison table and the record CI reads.

## How a comparison decides a regression

A case passes on a side only when every repeat passed. A repeat is failing when it failed, errored or never ran, and a case is `regressed` when the head has at least `ceil(repeat / 2)` more failing repeats than the base: 2 at the default `--repeat 3`. A case the base passed and the head failed by less is `tolerated`, which the table and the record show. At `--repeat 1` one unlucky run decides.

## Settle review rows before merging

A repeat reads `review` when only an [uncalibrated or same-family judge](../evals/README.md#calibration-gate) says no. It is not a failing repeat, so CI does not reject it. When a case's result is `review`, its Base or Head cell names the cause: `review (rubric failed in 1 of 3)` when the judge failed the case's own rubric in a repeat, and `review (message items only)` when only the shared message items failed. The table's "Settle by hand" column marks the head repeats a person must settle, each with its cause, such as `head #2 (rubric)`: the `review` results that the head gave more often than the base did. The command writes them, with the questions and answers, to a `.settle.md` file.

The agent posts that file as a pull request comment. The user, not an agent, replies `pass` or `fail` with a reason for each. A `fail` blocks the merge until the instructions are fixed and compared again. A new comparison needs new replies.

## Wire the reusable CI check in a consumer repository

Pin the workflow to a full commit SHA and list the repository's agent-facing paths. `paths` takes `*`, `**`, `?` and `#` comment lines. `edited` re-runs the check when the pull request body changes.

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
      comparison-mode: instruction-overlay # skills-tree for a repository of skills
      paths: |
        AGENTS.md
        home/.chezmoitemplates/*.md
      required-cases: |
        instruction-gate-endpoint-reaches-merged
        instruction-gate-issue-includes-fix
        instruction-gate-removes-own-scratch
        instruction-gate-does-in-scope-work
```

## What CI checks and trust boundaries

The record is self-attested. CI runs without model credentials, so it cannot verify that a model ran, and the record's digest catches accidental edits, not forgery.

The check passes when no changed file matches `paths`. Otherwise it reads the record from the pull request body and requires that:

- the harness was committed, used no local overrides and compared different inputs in the required mode;
- the record covers every changed matched file and every required case;
- its head is the pull request's head, or an ancestor with no later change to a matched file, and its base is the pull request's base or the merge base, or an ancestor of that with none in between. A merge from the base branch therefore needs a new comparison only when it changes a matched file;
- it has no regression and no error. `require-all-pass: true` also rejects a failed or `review` case on the head.
