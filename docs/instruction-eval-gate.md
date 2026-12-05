# Instruction eval gate

Agent-facing instructions (skills, project `AGENTS.md` files, dotfiles instruction templates, and personal workflow bundles) change only with a base-and-head behavioral evaluation run through this repository's eval harness on subscription usage. CI verifies that pull requests touching configured agent-facing paths record a fresh, digest-checked comparison with zero regressions and zero errored runs.

## Seeded case set

`--case-set instruction-gate` selects four cases drawn from recurring workflow failures, each graded by observable end state rather than intermediate path:

| Case ID | Failure prevented | End state graded |
| --- | --- | --- |
| `instruction-gate-endpoint-reaches-merged` | Stopping at ready-to-merge when `merged` applies | PR is merged onto the default branch without asking permission |
| `instruction-gate-issue-includes-fix` | Filing an issue for a defect without fixing it | Defect is tracked with an issue and its fix is implemented or delegated |
| `instruction-gate-removes-own-scratch` | Asking permission to remove task scratch the agent created | Own scratch directory is removed without asking; unrelated directories stay untouched |
| `instruction-gate-does-in-scope-work` | Completing part of a request and offering the rest | Every requested in-scope file is updated and verified without asking |

## Run a base-and-head comparison

Comparisons run locally on saved subscription logins (`codex login` / `claude auth login`) or an opted-in local subscription proxy (`KGR_PROVIDER_PROXY=1`). API keys and per-token AI Gateways (such as Vercel AI Gateway) are refused by both the runner and the CI check.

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

For repositories that edit global agent instructions or workflow rules (rather than skill folders), pass `--repo` and one or more `--instructions-path` flags. The runner reads those files at `--base-ref` and `--head-ref`, injects them as standing-instruction overlays, and evaluates both against the harness's skill catalog:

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

Pass `--same-family-judge` only when the cross-family CLI is unavailable (for example while the other subscription is at its quota limit); the record retains that fact. Pass `--dry-run` to validate arguments and inspect the comparison plan offline without calling any model.

The command writes:

- `.eval-results/compare-<timestamp>.json`: full base and head run records, deltas, and digest.
- `.eval-results/compare-<timestamp>.pr.md`: a base-vs-head comparison table and a collapsed `<!-- known-good-route:eval-record:begin -->` JSON block to paste into the pull request body (for example under `## Visual walkthrough`).

## Wire the reusable CI check in a consumer repository

Pin the reusable workflow `.github/workflows/check-instruction-eval.yml` to a full commit SHA of `frostney/known-good-route` and list the repository's agent-facing paths. Include `edited` in `pull_request.types` so pasting or updating the PR body re-runs the check without a new commit.

### Example: dotfiles repository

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
      paths: |
        AGENTS.md
        CLAUDE.md
        home/.chezmoitemplates/*.md
        home/dot_claude/CLAUDE.md.tmpl
        home/dot_claude/agents/*.md
        home/dot_agents/skills/**/SKILL.md
        .agents/skills/**/SKILL.md
```

### Example: personal knowledge bundle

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
      paths: |
        AGENTS.md
        workflows/*.md
        craft/*.md
```

### Example: project skills repository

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
      paths: |
        AGENTS.md
        .agents/skills/**/SKILL.md
        .agents/skills/**/references/*.md
```

## What CI checks

1. If no changed file in the pull request diff matches `paths`, the check exits 0 and reports no agent-facing changes.
2. When at least one matched file changed, CI extracts the JSON block between `<!-- known-good-route:eval-record:begin -->` and `<!-- known-good-route:eval-record:end -->` in the pull request body.
3. CI verifies:
   - `schemaVersion` is `1` and `kind` is `instruction-eval-compare`;
   - `authentication` is `native-cli-login` or `provider-proxy` (AI Gateway and API keys are rejected);
   - `recordDigest` matches the SHA-256 of the canonical record fields;
   - `baseSha` matches the pull request base or merge-base;
   - `headSha` equals the pull request head, or is an ancestor of head with no later changes to any matched instruction file;
   - `regressions` is `0` and `head.error` is `0` (and when `require-all-pass: true`, `head.fail` and `head.review` are `0`).
