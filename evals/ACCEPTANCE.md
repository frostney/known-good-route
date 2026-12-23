# Skill acceptance

The outcome is an agent completing the user's authorized task with less steering,
waiting and rework, while preserving quality. Passing more fixtures is not itself
success.

## What a test establishes

Accept on externally visible decisions and resulting state: the change reaches
the selected endpoint, its review and behavior evidence is current, and the
reported revision matches what is available. A queued action, a successful helper
call or a fluent completion message is not that outcome, and a simulated
deployment stays simulated.

Helper tests exercise real inputs and consequential failure paths, and assert
their own preconditions. No test asserts skill sentences, paragraph order, private
calls or source tokens: equivalent prose and correct refactors stay valid.

## Run only what the change needs

1. Run `bun run check`, with tests for changed helpers.
2. Run the cases the change affects, such as `--case 'history-update-*'`, on the
   default models. A change to delegation includes
   `prompting-claude-native-agent-blocked`.
3. Read the answers and recorded actions, not only the grades. An acknowledgment
   shows a request, not its execution.
4. A changed helper or adapter gets the live check that the
   [Definition of Done](../DEFINITION_OF_DONE.md#live-verifier) names.

## Decide and stop

A batch concludes when the behavior it set out to show, every repeat and any live
check pass, and the user has settled each answer that the comparison marks
[Settle by hand](../docs/instruction-eval-gate.md#settle-review-rows-before-merging).
An unauthorized action, lost user work or a false completion prevents acceptance.
Provider and evaluator errors are inconclusive, not passes.

Correct and retry a batch defect once. If it persists, report it as an open
decision instead of adding cases. When an added instruction shows no benefit, keep
the simpler text.
