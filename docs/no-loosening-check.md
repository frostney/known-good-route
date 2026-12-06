# No loosening without evidence

A change that loosens, skips, or defers a check hides the failure and leaves its cause in place. Both `/code-review` and the reusable `check-no-loosening.yml` CI workflow flag check loosening unless the pull request presents concrete evidence that the check itself is wrong.

## What is flagged

`.github/actions/check-no-loosening/check-no-loosening.mjs` is the authoritative deterministic heuristic scan for CI. It checks non-documentation, non-lockfile diffs (`git diff --no-ext-diff --no-textconv --text --no-color --no-renames -U0`) across five categories:

1. **Skip or only**: skipped, focused, or deferred test directives (such as `.skip(`, `.skipIf(`, `.only(`, `.todo(`, `.fixme(`, `.failing(`, chained modifiers like `describe.concurrent.skip(`, test-file `xit`/`fit` prefixes, `unittest.skip`, `pytest.mark.skip`/`xfail`, `pytest.skip(`, `t.Skip(`, or `#[ignore]`).
2. **Deleted or weakened assertions**: net decrease in assertions across test files (including deleted test files and Python `assert`, Rust `assert!`/`assert_eq!`, Go `t.Error`/`assert.*`/`require.*`, and JS `expect`/`assert`), or replacing exact matchers with weaker existence/truthiness matchers (`toBeDefined`, `toBeTruthy`, `toBeFalsy`, `expect.anything`, `assertTrue`, `assertIsNotNone`).
3. **Raised timeouts or thresholds**: increasing timeout, `setTimeout`, retry, tolerance, budget, or max-warning values in test, config, or workflow files, or lowering coverage thresholds (`minCoverage`, `coverageThreshold`, `lines`, `branches`, `functions`, `statements`, `fail_under`, `--cov-fail-under`) in config or workflow files.
4. **Disabled lint rules or flags**: adding inline lint/typecheck suppressions (`eslint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `# noqa`, `# type: ignore`, `# pylint: disable`, `// nolint`, `#[allow(...)]`) or check-skipping flags (`--no-verify`, `LEFTHOOK=0`, `HUSKY=0`, `SKIP_CHECKS=1`).
5. **Relaxed config**: disabling or removing strict compiler flags (`strict`, `noImplicitAny`, `strictNullChecks`, and peers), enabling check-skipping flags (`skipLibCheck`, `allowUnreachableCode`, and peers), downgrading lint rules to `off`/`warn` (`0`/`1`), disabling `.markdownlint` `MDxxx` or Biome `recommended` checks, adding `continue-on-error: true`, `if: false`, or `|| true` in workflows, or removing single-line, multi-line (`run: |` / `run: >`), or `uses:` CI check steps.

### File scopes

- **Ignored**: Markdown/text docs (`*.md`, `*.mdx`, `*.txt`, `*.rst`) and lockfiles (`bun.lock`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`).
- **Test files**: paths under `test/`, `tests/`, `__tests__/`, `spec/`, `specs/`, or `cypress/`, plus `*.test.*`, `*.spec.*`, `*.cy.*`, `test_*.py`, and `*_test.{go,rs,py}`.
- **Config files**: `tsconfig*.json`, `package.json`, `vitest.config.*`, `jest.config.*`, `playwright.config.*`, `.coveragerc`, `setup.cfg`, `tox.ini`, `pytest.ini`, `biome.json`/`biome.jsonc`, `pyproject.toml`, `ruff.toml`, `.eslintrc*`, `eslint.config.*`, `.markdownlint*`, and `.github/workflows/*.yml`/`.yaml`.
- **Workflow files**: `.github/workflows/*.yml` and `.github/workflows/*.yaml`.

Tests or fixtures that must embed literal skip or suppression directives as sample data can split the literal string (for example `["test", ".skip"].join("")`) so the diff scanner does not flag the fixture itself.

## Supplying evidence when the check itself is wrong

When a check genuinely contradicts the specification or tests the wrong contract, add a check-loosening evidence block to the pull request body:

```markdown
<!-- known-good-route:loosening-evidence:begin -->
The test in `tests/export.test.ts` asserted `Z` timestamps only, while RFC 3339 allows either `Z` or `+00:00`. The assertion was updated to parse the instant rather than compare a literal suffix.
<!-- known-good-route:loosening-evidence:end -->
```

- A linked issue, PR link, or bare URL alone does not pass: CI verifies that the block contains at least 40 characters of explanation after stripping links and issue references, while `/code-review` judges whether the explanation actually proves the check itself is wrong.
- Any claim inside the evidence block that a failure is pre-existing must cite the same test failing on the default branch's latest CI run: CI verifies that a repository-scoped GitHub Actions run URL (or default-branch run ID) is present, and `/code-review` verifies that the cited run is the default branch's latest CI with the same test failing.
- Markers inside Markdown fenced code blocks are ignored when parsing the evidence block.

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
