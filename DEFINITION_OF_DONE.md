# Definition of Done

Every applicable item below is a gate, not a suggestion.

## Implementation and tests

- The change does what was asked and follows the [acceptance strategy](evals/ACCEPTANCE.md): helper tests exercise real inputs and consequential failure paths, not skill sentences or source tokens.
- `bun run check` passes on the final head; CI also validates every skill (`validate-skills.yml`), lints the Markdown (`lint-markdown.yml`) and runs the [no-loosening check](docs/no-loosening-check.md).
- A pull request that touches skill instructions carries the [instruction eval gate](docs/instruction-eval-gate.md)'s comparison record.
- The docs the change affects (this README, `docs/`, `evals/README.md`, a skill's references) are current on the final head.

## Review and handoff

- Independent code review completed on the final head with every valid finding resolved, CI green, and the pull request description matching the final diff.

## Live verifier

These skills run in other repositories, driven by agents. The live verifier exercises a change as those agents would: real model runs for instruction text, and real runs of a helper against a real repository.

**Scope:**

- Skill instructions: `*/SKILL.md`, `*/references/*.md` and `*/agents/*.yaml`, the paths the instruction eval gate covers.
- Helpers: `*/scripts/`, `.github/actions/`, the reusable workflows consumers pin (such as `.github/workflows/check-instruction-eval.yml`), and the `evals/` harness (runners, cases, judge and calibration).

Any other change (documentation, tests alone, this repository's own CI) has no live verifier. Its `merged` delivery ends once the merge is confirmed on `main`.

**Where:** a machine with a checkout of this repository and `gh` signed in. Skill instructions and the `evals/` harness also need the Claude Code and Codex subscriptions the gate uses, never an API key or AI Gateway. Each verification runs as one bash script (`bash verify.sh`) in a scratch directory it removes, `s=$(mktemp -d); trap 'rm -rf "$s"' EXIT INT TERM HUP`, because separate shell calls do not share that directory. Evidence the pull request needs, such as an eval record, is written outside it.

**Skill instructions:** the comparison record above is this verifier, run before handoff on the final head with the cases the change affects as [ACCEPTANCE.md](evals/ACCEPTANCE.md#run-only-what-the-change-needs) selects them. Before the merge, the user settles every head repeat the judge left as `review`, as [Settle review rows before merging](docs/instruction-eval-gate.md#settle-review-rows-before-merging) says. CI does not check this. Until it is done, the pull request is not ready to merge, and the agent reports that as its blocker.

**Helpers, before handoff:**

- Run the helper's tests. Then run the changed helper against a repository it is used on outside its test fixtures, this one included, through an operation that only reads, such as `deliver/scripts/delivery-settings.mjs` on a real checkout or `delivery_wait.py inspect` on a real pull request. Before the run, state the exit code and output the changed behavior should give; the run passes when it gives both.
- A change to the `evals/` harness also runs a real `bun run eval:compare` on the cases it affects.
- A change that only a write can show, such as a reply, a push or a publish, runs in a private disposable repository that the user has explicitly authorized and recorded in a cleanup inventory ([Explicit disposable GitHub runs](evals/README.md#explicit-disposable-github-runs)). Without one, that check is reported as blocked on the authorization.
- The pull request gives each command and its result, with placeholders for private repository names.

**After the merge, for a `merged` delivery:** a merge deploys nothing. Agents get a skill change when they install from `main` (`npx skills add frostney/known-good-route`) or when a repository's scheduled project-skills refresh pins the new commit ([docs/project-skills-updates.md](docs/project-skills-updates.md)). A reusable workflow or action reaches a consumer only when the consumer moves its SHA pin to the merge commit. Those are the consumers' steps, so the delivered result is the merge commit itself. For a helper change, run the read-only check from before handoff once more from a checkout of the merge commit. Nothing else runs again: the eval comparison and the disposable-repository run were made before the merge, so a skill-instruction change is delivered by the confirmed merge.
