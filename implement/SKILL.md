---
name: implement
description: >-
  Develops a GitHub issue or idea until its requirements and fidelity criteria
  are verified. Use when asked to implement, build, or fix a described change
  or GitHub issue, or when the user runs /implement.
license: Unlicense OR MIT
compatibility: >-
  Requires git and authenticated GitHub access when an issue supplies the scope.
  Network access is needed for forge operations and current external evidence.
  An unresolved non-automatic comparison requires the registered grilling skill.
  Verification uses the project's declared commands and completion contracts.
metadata:
  agents-role: entry-point
  agents-text: Develop an issue or idea until its requirements are verified.
---

# Implement

Develop the complete, correct change that satisfies the agreed requirements.
A smaller diff never outranks correctness or completeness.
Reuse settled scope, approach and authorization. A failed check, diagnosis or
available fix does not end implementation. Only a
[material](../deliver/SKILL.md#decisions-that-belong-to-the-person)
unresolved decision, new authority or an external blocker after safe
alternatives are exhausted can stop dependent work; complete independent work before asking. If
a skill requires a pause, link its loaded file as a Markdown link and quote the
rule verbatim in a block quote; a paraphrase or a bare path does not let the
user check the rule.

## Establish the work

Infer the target from the request, conversation, handoff and repository; no
issue/idea selector is required. Verify an identified issue's repository,
requirements, comments, readiness and current state. A failed lookup does not
make it an unfiled idea. For a described outcome, search for matching work and
reuse its decisions. Otherwise establish a concise mini-spec with the outcome,
scope, constraints and testable success measures; do not file an issue merely
to implement it. Resolve conflicting or ambiguous targets before editing.

Read project instructions, relevant code, tests and durable decisions. Use the
nearest Definitions of Ready and Done; if absent after a real search, use the
workflow's checks and declared project commands and record the acceptance gap.
Inspect the selected toolkit's overall capabilities before adding machinery.
Run the named reproduction or inspect the artifact. If an issue is already
fixed, verify its current behavior and regression coverage rather than duplicate
it; add missing coverage when that is the remaining requirement.

Judge the code the change will build on against the bar `/code-review`
applies to its [finding scope](../code-review/SKILL.md#finding-scope). When
that code is broken, duplicated or more complicated than the problem earns in
a way that would make the result incorrect, incomplete or fragile, repairing or
simplifying it is part of this change: build on the repaired design, not around
it. A documented reason for that code is a claim to test, as
[documented decisions](../code-review/SKILL.md#documented-decisions)
describes. A problem there that does not reach the result follows the defect
route under [Finish](#finish).

Reuse a settled approach after checking it against current evidence. Research
primary sources when a decision depends on current external facts and reconcile
them with the installed version. For an unresolved material choice or requested
comparison, read [references/approach-selection.md](references/approach-selection.md).
It owns comparison evidence and the registered `grilling` loop. Explicit
`automatic` mode skips that interview while preserving investigation and the
user's ownership of material product, architecture, security or scope choices.
If a search or source for required external evidence fails, reach the same
primary source another way, such as the installed package's documentation URL
or shipped declarations, and report that route. Stop the dependent work only
when no route works; continue independent investigation and any established
in-scope correction. A conclusively failed readiness threshold blocks dependent
work the same way.

## Develop and verify

This loop covers development: `/deliver` owns end-to-end delivery and
`/create-pr` owns publication. Reuse the confirmed requirements and approach.

1. Reuse or create a focused branch/worktree under `git-workflow`. Apply its
   clean-worktree, fresh-base and default-branch health gates before new work;
   preserve owned in-progress changes when resuming the same implementation.
2. Implement the complete change, then run and inspect the real result.
   For UI/UX work, compare affected states with the requested appearance,
   interactions and fidelity; include relevant accessibility and viewports.
   Run focused developer checks while fixing observed gaps. Run long builds and
   tests under the shared
   [long-command and lane rules](../delivery-wait/SKILL.md#long-commands-and-delegated-lanes);
   ending a turn with a tracked pending command does not finish implementation.
3. Apply `/code-review fix-all` and `/test-against-spec fix`. Review the actual
   change against the agreed requirements and, rule by rule, against the
   repository's binding guides, recording the review's
   [binding-guide ledger](../code-review/SKILL.md#binding-guides); test
   observable behavior against explicit specification sources. Use their
   direct documented equivalents if unavailable. Reuse matching evidence
   without repeating already-covered work.
4. Repair every verified requirement gap, including visual or behavioral fidelity,
   regardless of a finding's severity, every instance of a broken guide rule,
   and every `builds-on` finding, which sits in code outside the diff. An
   improvement to code the change neither touches nor depends on does not
   become a requirement. Any edit invalidates affected evidence, including the ledger
   rows for what it touches: repeat the necessary review, inspection and behavior checks until they agree
   on the unchanged result. Own the final applicable Definition of Done and
   project gate; run only its missing or invalidated checks.

Continue safe in-scope repair; reconsider an approach that is not advancing
acceptance. If required behavior needs an unavailable exact-revision preview,
return the specific publication need to the active delivery or PR caller, which
owns that operation and resumes testing afterward.

## Finish

Finish when every verified requirement gap is resolved, the binding-guide
ledger covers the final diff with no broken rule left, and applicable gates
pass. Improvements to code the change neither touches nor depends on do not
extend the task. A different defect found, one the change neither caused,
addresses nor builds on, and a `pre-existing` review finding, do not extend it
either: each is
[filed and fixed](../deliver/SKILL.md#defects-the-work-did-not-cause)
as its own work item, unless its fix needs the person's decision: then report
it, with that decision, without filing it. Return the implemented
result, observed requirement evidence, the ledger and any route that replaced
a failed source to the caller, or continue under the
[delivery settings](../deliver/SKILL.md#delivery-settings) when started
directly. Report unresolved required behavior as incomplete; never waive it because its finding is low
severity.
