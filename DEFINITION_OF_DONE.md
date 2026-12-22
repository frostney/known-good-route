# Definition of Done

Every applicable item below is a gate, not a suggestion.

## Implementation and tests

- The change does what was asked and follows the [acceptance strategy](evals/ACCEPTANCE.md): helper tests exercise real inputs and consequential failure paths, not skill sentences or source tokens.
- `bun run check` passes on the final head; CI also validates every skill (`validate-skills.yml`), lints the Markdown (`lint-markdown.yml`) and runs the [no-loosening check](docs/no-loosening-check.md).
- A pull request that touches skill instructions carries the [instruction eval gate](docs/instruction-eval-gate.md)'s comparison record.
- The docs the change affects ([README.md](README.md), `docs/`, `evals/README.md`, a skill's references) are current on the final head.

## Review and handoff

- Independent code review completed on the final head with every valid finding resolved, CI green, and the pull request description matching the final diff.

## Live verifier

These skills run in other repositories, driven by agents. The live verifier exercises a change as those agents would: real model runs for instruction text, and real runs of a helper against a real repository. Its limit for instruction text: the eval cases run real models in scripted repositories, not in a real one.

**Scope:**

- Skill instructions: `*/SKILL.md`, `*/references/*.md` and `*/agents/*.yaml`, the paths the instruction eval gate covers.
- Helpers: `*/scripts/`, `.github/actions/`, the reusable workflows consumers pin (such as `.github/workflows/check-instruction-eval.yml`), and the `evals/` harness (runners, cases, judge and calibration). An action consumers pin is a helper even where this repository's CI runs it too.

Any other change has no live verifier: documentation, tests alone (`*.test.ts` and `*/tests/`, in `evals/` too), and the workflows only this repository runs, such as `validate-skills.yml` and `lint-markdown.yml`. Its `merged` delivery ends once the merge is confirmed on `main`.

**Where:** a machine with a checkout of this repository and `gh` signed in. Skill instructions and the `evals/` harness also need the Claude Code and Codex subscriptions the gate uses, never an API key or AI Gateway. Each verification runs as one bash script (`bash verify.sh`) from the checkout, so `bun run eval:compare` and the helpers find the repository and write their evidence there. Only temporary files go in a scratch directory the script removes, even when interrupted:

```bash
s=$(mktemp -d)
trap 'rm -rf "$s"' EXIT
trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP
```

**Skill instructions:** the comparison record above is this verifier: the `instruction-gate` case set plus the cases the change affects as [ACCEPTANCE.md](evals/ACCEPTANCE.md#run-only-what-the-change-needs) selects them, run before handoff on the final head or on an ancestor with no later instruction-file change, as CI accepts. Before the merge, the user settles the record's `review` repeats as [Settle review rows before merging](docs/instruction-eval-gate.md#settle-review-rows-before-merging) says. CI does not check this. Until it is done, the pull request is not ready to merge, and the agent reports that as its blocker.

**Helpers, before handoff:**

- Run the helper's tests. Then run the changed helper against a repository it is used on outside its test fixtures, this one included, through an operation that writes nothing to the forge or the working tree (it may fetch), such as `node deliver/scripts/delivery-settings.mjs <checkout>` or `python3 delivery-wait/scripts/delivery_wait.py inspect checks-terminal --repo <owner/repo> --pr <n> --head <sha> --all-workflows --json`. An action runs its script the same way, with the inputs its `action.yml` passes. Before the run, state the exit code and the output fields the change affects, with their expected values; the run passes when it gives them.
- A change to the `evals/` harness also runs a real comparison on the cases it affects, from the head checkout: `bun run eval:compare --allow-identical --case <id>`, since a change to the harness alone leaves the base and head skill trees identical.
- This is how this repository applies [ACCEPTANCE.md](evals/ACCEPTANCE.md#run-only-what-the-change-needs)'s live smoke: a change that only a write can show, such as a reply, a push or a publish, and a reusable workflow, which runs only from a consumer's workflow on GitHub, run in a private disposable repository that the user has explicitly authorized and recorded in a cleanup inventory ([Explicit disposable GitHub runs](evals/README.md#explicit-disposable-github-runs)), a workflow pinned to the head commit. Without one, that check is reported as blocked on the authorization.
- The pull request's review note gives each command and its result, with placeholders for private repository names.

**After the merge, for a `merged` delivery:** a merge deploys nothing. Agents get a skill change when they install from `main` (`npx skills add frostney/known-good-route`) or when a repository merges its scheduled project-skills refresh pull request ([docs/project-skills-updates.md](docs/project-skills-updates.md)). A reusable workflow or action reaches a consumer only when the consumer moves its SHA pin to the merge commit. Those are the consumers' steps, so the delivered result is the merge commit itself. For a helper change, run the check that writes nothing once more from a checkout of the merge commit. Nothing else runs again: the eval comparison and the disposable-repository run were made before the merge, so a skill-instruction change and a reusable workflow are delivered by the confirmed merge.
