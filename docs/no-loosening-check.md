# No loosening without evidence

A change that loosens, skips, or defers a check hides the failure and leaves its cause in place. Both `/code-review` and the reusable `check-no-loosening.yml` CI workflow flag check loosening unless the pull request presents concrete evidence that the check itself is wrong.

## What is flagged

`check-no-loosening.mjs` is a deterministic heuristic scan for CI that checks non-documentation, non-lockfile diffs (`git diff --no-renames -U0`) across five categories:

1. **Skip or only**: added `.skip(`, `.skipIf(`, `.only(`, `.onlyIf(`, `.todo(`, `.todoIf(`, `xit(`, `xdescribe(`, `xtest(`, `fit(`, `fdescribe(`, `ftest(` (in test files), `@unittest.skip`, `@pytest.mark.skip`, `pytest.skip(`, `t.Skip(`, or `#[ignore]`.
2. **Deleted or weakened assertions**: net decrease in assertions across test files (including deleted test files), or replacing exact matchers (such as `toBe`, `toEqual`, `toContain`, `toThrow`, `assertEqual`) with weaker existence/truthiness matchers (`toBeDefined`, `toBeTruthy`, `expect.anything`, `assertTrue`).
3. **Raised timeouts or thresholds**: increasing numeric timeout, `setTimeout`, retry, or max-warning values, or lowering minimum coverage thresholds.
4. **Disabled lint rules or flags**: adding `eslint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `# noqa`, `# type: ignore`, `# pylint: disable`, `// nolint`, `#[allow(...)]`, `--no-verify`, `LEFTHOOK=0`, `HUSKY=0`, or `SKIP_CHECKS=1`.
5. **Relaxed config**: disabling or removing strict compiler/lint flags (`strict`, `noImplicitAny`, `strictNullChecks`, and peers), enabling check-skipping flags (`skipLibCheck`, `allowUnreachableCode`, and peers), downgrading lint rules to `off`/`warn` (`0`/`1`), adding `continue-on-error: true`, `if: false`, or `|| true` in workflows, or removing CI check steps.

Tests or fixtures that must embed literal skip or suppression directives as sample data can split the literal string (for example `["test", ".skip"].join("")`) so the diff scanner does not flag the fixture itself.

## Supplying evidence when the check itself is wrong

When a check genuinely contradicts the specification or tests the wrong contract, add a check-loosening evidence block to the pull request body:

```markdown
<!-- known-good-route:loosening-evidence:begin -->
The test in `tests/export.test.ts` asserted `Z` timestamps only, while RFC 3339 allows either `Z` or `+00:00`. The assertion was updated to parse the instant rather than compare a literal suffix.
<!-- known-good-route:loosening-evidence:end -->
```

- A linked issue alone (such as `See #123` or `Tracked in #123`) does not pass: CI verifies that the block contains at least 40 characters of explanation beyond issue links, while `/code-review` judges whether the explanation actually proves the check itself is wrong.
- Any claim inside the evidence block that a failure is pre-existing must cite the same test failing on the default branch's latest CI run: CI verifies that a repository-scoped GitHub Actions run URL (or default-branch run ID) is present, and `/code-review` verifies that the cited run is the default branch's latest CI with the same test failing.

## Wire the reusable CI check in a consumer repository

Pin `.github/workflows/check-no-loosening.yml` to a full commit SHA of `frostney/known-good-route`, and include `edited` in `pull_request.types` so adding evidence to the PR body re-runs the check:

```yaml
name: No loosening without evidence

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read
  pull-requests: read

jobs:
  no-loosening:
    uses: frostney/known-good-route/.github/workflows/check-no-loosening.yml@<full-commit-sha>
```
