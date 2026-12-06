# No loosening without evidence

A change that loosens, skips, or defers a check hides the failure and leaves its cause in place. Both `/code-review` and the reusable `check-no-loosening.yml` CI workflow flag check loosening unless the pull request presents concrete evidence that the check itself is wrong.

## What is flagged

`check-no-loosening.mjs` scans non-documentation, non-lockfile diffs (`git diff --no-renames -U0`) across five categories:

1. **Skip or only**: added `.skip(`, `.only(`, `.todo(`, `xit(`, `xdescribe(`, `fit(`, `fdescribe(`, `@unittest.skip`, `@pytest.mark.skip`, `pytest.skip(`, `t.Skip(`, or `#[ignore]`.
2. **Deleted or weakened assertions**: net decrease in assertions in a test file, or replacing exact matchers (such as `toBe`, `toEqual`, `toContain`, `toThrow`, `assertEqual`) with weaker existence/truthiness matchers (`toBeDefined`, `toBeTruthy`, `expect.anything`, `assertTrue`).
3. **Raised timeouts or thresholds**: increasing numeric timeout, retry, or max-warning values, or lowering minimum coverage thresholds.
4. **Disabled lint rules or flags**: adding `eslint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `# noqa`, `# type: ignore`, `# pylint: disable`, `// nolint`, `#[allow(...)]`, `--no-verify`, `LEFTHOOK=0`, `HUSKY=0`, or `SKIP_CHECKS=1`.
5. **Relaxed config**: turning off strict compiler/lint flags (`strict`, `noImplicitAny`, `strictNullChecks`, and peers), downgrading lint rules to `off`/`warn`, or adding `continue-on-error: true` to a workflow.

## Supplying evidence when the check itself is wrong

When a check genuinely contradicts the specification or tests the wrong contract, add a check-loosening evidence block to the pull request body:

```markdown
<!-- known-good-route:loosening-evidence:begin -->
The test in `tests/export.test.ts` asserted `Z` timestamps only, while RFC 3339 allows either `Z` or `+00:00`. The assertion was updated to parse the instant rather than compare a literal suffix.
<!-- known-good-route:loosening-evidence:end -->
```

- A linked issue alone (such as `See #123` or `Tracked in #123`) does not pass: the block must contain concrete explanation beyond issue links.
- Any claim that a failure is pre-existing must cite the same test failing on the default branch's latest CI run (include the default-branch GitHub Actions run URL or run ID).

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
