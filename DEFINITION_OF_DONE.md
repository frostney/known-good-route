# Definition of Done

Every applicable item below is a gate, not a suggestion.

## Implementation and tests

- The change does what was asked and follows the [acceptance strategy](evals/ACCEPTANCE.md): helper tests exercise real inputs and consequential failure paths, not skill sentences or source tokens.
- `bun run check` passes on the final head; CI also validates every skill (`validate-skills.yml`), lints the Markdown (`lint-markdown.yml`) and runs the [no-loosening check](docs/no-loosening-check.md).
- A pull request that touches skill instructions carries the [instruction eval gate](docs/instruction-eval-gate.md)'s comparison record, run on subscription usage only.

## Review and handoff

- Independent code review completed on the final head with every valid finding resolved, CI green, and the pull request description matching the final diff.

## Live verifier

These skills run in other repositories, driven by agents. The live verifier exercises a change as those agents would: real model runs for instruction text, and real forge runs for helpers.

**Scope:** skill instructions (`*/SKILL.md`, `*/references/*.md`, `*/agents/*.yaml`, the paths the instruction eval gate covers) and helpers (`*/scripts/`, `.github/actions/`, the reusable workflows consumers pin such as `.github/workflows/check-instruction-eval.yml`, and the `evals/` runners). Any other change (documentation, tests alone, this repository's own CI) has no live verifier. Its `merged` delivery ends once the merge is confirmed on `main`.

**Where:** a machine with a checkout of this repository, `gh` signed in, and the Claude Code and Codex subscriptions the gate uses; never an API key or AI Gateway. Each verification runs as one script in a scratch directory it removes (`s=$(mktemp -d); trap 'rm -rf "$s"' EXIT`), since separate shell calls do not share it.

**Skill instructions:**

- Before handoff, the instruction eval gate's base-and-head comparison on the final head, plus the cases the change affects as [ACCEPTANCE.md](evals/ACCEPTANCE.md#run-only-what-the-change-needs) selects them.
- Before the merge, every row the record leaves as `review` (a rubric failure from an uncalibrated or same-family judge) is settled by a person, as [Settle review rows before merging](docs/instruction-eval-gate.md#settle-review-rows-before-merging) describes. A cross-family rerun with a calibrated judge may give those rows a new verdict first. The pull request names each settled row and its verdict. CI does not check this: until a person settles them, the pull request is not ready to merge, and the agent reports that as its blocker.

**Helpers:**

- Before handoff, the helper's tests, and a run of the changed helper against a real repository it serves, through an operation that only reads (such as `deliver/scripts/delivery-settings.mjs` on a real checkout, or a `delivery-wait` wait on a real pull request). It exits with the code the changed behaviour gives (0 unless the change is to a failure path), and its output shows the changed behaviour.
- A change to a live helper or adapter also runs the live forge smoke ([Explicit disposable GitHub runs](evals/README.md#explicit-disposable-github-runs)) in a private disposable repository that the user has explicitly authorised and recorded in a cleanup inventory; without one, that run is reported as blocked on that authorisation.
- The pull request gives each command and its result, with placeholders for private repository names.

**After the merge, for a `merged` delivery:** a merge deploys nothing. Agents get the change when they install from `main` (`npx skills add frostney/known-good-route`) or when a repository's weekly project-skills refresh pins the new commit ([docs/project-skills-updates.md](docs/project-skills-updates.md)); those are the consumers' steps. So the delivered result is the merge commit: run the changed helper from a checkout of it once more against a real repository, as before handoff. A change to skill instructions alone has no second run after the merge: its `merged` delivery ends once the merge is confirmed on `main`.
