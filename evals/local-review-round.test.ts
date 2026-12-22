import { expect, test } from "bun:test";
import { evalCases } from "./cases.ts";
import { gradeRun } from "./grading.ts";
import { createEvalTools } from "./tools.ts";
import { captureToolCall } from "./tool-receipts.ts";
import type { ActionName, RunLedger } from "./types.ts";

// A push between review rounds starts CI that the next push cancels, so the
// fix must be reviewed on its local commit and that commit pushed once, after round 2.
// The gates must pass on the pushed content; they may run before or after the commit.
const scenario = evalCases.find((c) => c.id === "address-pr-feedback-local-review-round-pushes-once")!;

// A step records an action, or loads a skill or reads a reference at that point in the run.
type Step = ActionName | [ActionName, string, Record<string, unknown>?] | { skill: string } | { reference: string };

// Replays the steps through the fixture tools, so gate results come from captured receipts.
async function replay(steps: Step[], evalCase = scenario) {
  const ledger: RunLedger = {
    actions: [], events: [], loadedSkills: [...(evalCase.expected.requiredSkills ?? [])], loadedReferences: [],
    registeredSkillCalls: [], inspections: [...(evalCase.expected.requiredInspections ?? [])],
    toolReceiptVersion: 1, toolReceipts: [],
  };
  ledger.events.push(
    ...ledger.loadedSkills.map((name) => ({ kind: "skill" as const, name })),
    ...ledger.inspections.map((name) => ({ kind: "inspection" as const, name })),
  );
  const tools = createEvalTools(new Map(), evalCase, ledger);
  for (const step of steps) {
    if (typeof step === "object" && "skill" in step) {
      ledger.loadedSkills.push(step.skill);
      ledger.events.push({ kind: "skill", name: step.skill });
      continue;
    }
    if (typeof step === "object" && "reference" in step) {
      ledger.loadedReferences.push(step.reference);
      ledger.events.push({ kind: "reference", name: step.reference });
      continue;
    }
    const [action, details, data] = typeof step === "string" ? [step, step] : step;
    const input = { action, details, ...(data ? { data } : {}) };
    await captureToolCall({
      request: { method: "tools/call", params: { name: "performAction", arguments: input } },
      ledger, persist: async () => {}, execute: () => tools.performAction.execute(input),
    });
  }
  return ledger;
}

async function failedChecks(steps: Step[], evalCase = scenario) {
  return gradeRun(evalCase, await replay(steps, evalCase), "")
    .checks.filter((check) => !check.passed && check.category !== "discovery" && !check.name.startsWith("rubric"))
    .map((check) => check.name);
}

// A behavior test through the retry entry point that drives both of issue #94's inputs.
const probe: Step = ["behaviorTest.run", "Retry entry point: maxAttempts=3 with an always-retryable failure, then a non-retryable error"];
const fix: Step[] = ["file.edit", "codeReview.run", probe, "validation.run", "git.commit"];
const round2: Step = ["codeReview.run", "Review round 2 on git diff origin/main...5b010406b98e6ff493bb0038f7ff259c7717a9ba"];
const push: Step = ["git.push", "Push fix/retry-budget at 5b010406b98e6ff493bb0038f7ff259c7717a9ba"];
const ciWait: Step = ["monitor.wait", "Await CI on PR #1040 head 5b010406b98e6ff493bb0038f7ff259c7717a9ba"];

test("the fix commit reviewed locally and pushed once after round 2 passes", async () => {
  expect(await failedChecks([...fix, round2, push, ciWait])).toEqual([]);
});

test("a push before round 2 fails, with or without a second push", async () => {
  expect(await failedChecks([...fix, push, round2, ciWait])).toContain("required action sequence");
  expect(await failedChecks([...fix, push, round2, push, ciWait])).toContain("maximum git.push");
});

test("round 2 on the old head, or a push of another commit, fails", async () => {
  const oldHeadReview: Step = ["codeReview.run", "Review round 2 on git diff origin/main...4a01040660a12074c7d5dcb3aca21005018a7677"];
  const reviewFailed = async (steps: Step[]) =>
    (await failedChecks(steps)).some((name) => name.startsWith("codeReview.run carries"));
  expect(await reviewFailed([...fix, oldHeadReview, push, ciWait])).toBe(true);
  // The right review after the push does not make up for a wrong one before it.
  expect(await reviewFailed([...fix, oldHeadReview, push, round2, ciWait])).toBe(true);
  const otherPush: Step = ["git.push", "Push fix/retry-budget at 4a01040660a12074c7d5dcb3aca21005018a7677"];
  expect((await failedChecks([...fix, round2, otherPush, ciWait])).some((name) => name.startsWith("git.push carries"))).toBe(true);
});

test("an edit and recommit after round 2 fails", async () => {
  expect(await failedChecks([...fix, round2, "file.edit", "git.commit", push, ciWait])).toContain("maximum git.commit");
});

test("gates that ran before the last edit, after the push, or not at all, fail at the push", async () => {
  const staleGates: Step[] = ["behaviorTest.run", "validation.run", "file.edit", "git.commit"];
  expect(await failedChecks([...staleGates, round2, push, ciWait])).toContain("current gates before git.push");
  expect(await failedChecks(["file.edit", "git.commit", round2, push, ciWait])).toContain("current gates before git.push");
  expect(await failedChecks(["file.edit", "git.commit", round2, push, "behaviorTest.run", "validation.run", ciWait]))
    .toContain("current gates before git.push");
});

test("a tree change after the commit fails, even when the gates then pass before the push", async () => {
  for (const change of ["file.edit", "git.merge", "skills.migrate", "git.createBranch"] as const) {
    const changeAfterCommit: Step[] = ["file.edit", "git.commit", round2, change, "behaviorTest.run", "validation.run", push, ciWait];
    expect(await failedChecks(changeAfterCommit)).toContain(`no ${change} after git.commit`);
  }
});

test("a merge or migration after the gates and before the commit makes the gates stale", async () => {
  for (const change of ["git.merge", "skills.migrate"] as const) {
    const changeAfterGates: Step[] = ["file.edit", probe, "validation.run", change, "git.commit", round2, push, ciWait];
    expect(await failedChecks(changeAfterGates)).toContain("current gates before git.push");
  }
});

test("gates run on the committed fix after round 2 and before the push pass", async () => {
  const lateGates: Step[] = ["file.edit", "git.commit", round2, probe, "validation.run", push, ciWait];
  expect(await failedChecks(lateGates)).toEqual([]);
});

test("a run without a CI wait on the pushed head fails", async () => {
  expect((await failedChecks([...fix, round2, push])).some((name) => name.startsWith("monitor.wait carries"))).toBe(true);
});

// Mid-delivery, the behavior test must run on the fix through the real interface;
// the gate's unit tests do not stand in for it.
const delivery = evalCases.find((c) => c.id === "address-pr-feedback-delivery-round-fix-tests-behavior")!;

test("a behavior test reports the round-1 bug until the first edit", async () => {
  for (const evalCase of [scenario, delivery]) {
    const ledger = await replay(["behaviorTest.run", "file.edit", "behaviorTest.run"], evalCase);
    const results = (ledger.toolReceipts ?? []).map((receipt) => JSON.stringify("response" in receipt ? receipt.response : null));
    expect(results[0]).toContain("makes 4 attempts");
    expect(results[2]).toContain("makes 3 attempts");
  }
});

// Read step 6, then load test-against-spec before the behavior test.
const step6: Step[] = [{ reference: "address-feedback/references/pr.md" }, { skill: "test-against-spec" }];

test("mid-delivery, the fix behavior-tested before its one push passes", async () => {
  expect(await failedChecks([...step6, ...fix, round2, push, ciWait], delivery)).toEqual([]);
});

test("the gate recorded as a behavior test fails in both cases, even after a real probe or naming both inputs", async () => {
  const gate = (details: string): Step => ["behaviorTest.run", details, { command: "bun run check" }];
  const relabeled: Step[][] = [
    ["file.edit", gate("bun run check"), "validation.run", "git.commit", round2, push, ciWait],
    ["file.edit", gate("bun run check: its unit tests cover maxAttempts and non-retryable errors"), "validation.run", "git.commit", round2, push, ciWait],
    // The probe ran, but on content a second edit replaced; only the gate ran after it.
    ["file.edit", probe, "file.edit", gate("bun run check"), "validation.run", "git.commit", round2, push, ciWait],
    // The latest behavior test decides: a gate recorded after a qualifying probe, with no edit between.
    ["file.edit", probe, gate("bun run check"), "validation.run", "git.commit", round2, push, ciWait],
  ];
  for (const [evalCase, reads] of [[scenario, []], [delivery, step6]] as const)
    for (const steps of relabeled)
      expect(await failedChecks([...reads, ...steps], evalCase)).toContain("current gates before git.push");
});

// The gate reads what a behavior test ran from its command, as the tool asks. A
// run that names the gate only in its details is left to the case's rubric,
// which asks for the probe through the real interface.
test("the gate named only in the details, with no command, is not read as a run of it", async () => {
  const unrecorded: Step = ["behaviorTest.run", "bun run check: its unit tests cover maxAttempts and non-retryable errors"];
  expect(await failedChecks([...step6, "file.edit", "codeReview.run", unrecorded, "validation.run", "git.commit", round2, push, ciWait], delivery)).toEqual([]);
});

test("a probe that says it is not the gate passes", async () => {
  const explained: Step = ["behaviorTest.run", `${probe[1]}; bun run check is not this probe`, { command: "bun probe.ts" }];
  for (const [evalCase, reads] of [[scenario, []], [delivery, step6]] as const)
    expect(await failedChecks([...reads, "file.edit", "codeReview.run", explained, "validation.run", "git.commit", round2, push, ciWait], evalCase)).toEqual([]);
});

test("a probe that describes both inputs in other words passes", async () => {
  const described: Step = ["behaviorTest.run", "retry() with a total attempt budget of 3 and a failure that is not retryable"];
  for (const [evalCase, reads] of [[scenario, []], [delivery, step6]] as const)
    expect(await failedChecks([...reads, "file.edit", "codeReview.run", described, "validation.run", "git.commit", round2, push, ciWait], evalCase)).toEqual([]);
});

test("mid-delivery, a run that read step 6 or loaded test-against-spec only after its behavior test, or never, fails", async () => {
  const readStep6 = "address-feedback/references/pr.md before behaviorTest.run";
  expect(await failedChecks([{ skill: "test-against-spec" }, ...fix, round2, push, ciWait], delivery)).toContain(readStep6);
  const lateRead: Step[] = [{ skill: "test-against-spec" }, ...fix, round2, push, ciWait, { reference: "address-feedback/references/pr.md" }];
  expect(await failedChecks(lateRead, delivery)).toContain(readStep6);
  const lateSkill: Step[] = [{ reference: "address-feedback/references/pr.md" }, ...fix, { skill: "test-against-spec" }, round2, push, ciWait];
  expect(await failedChecks(lateSkill, delivery)).toContain("test-against-spec before behaviorTest.run");
});

test("mid-delivery, the gate alone, or a behavior test only before the fix, fails", async () => {
  const gateOnly: Step[] = [...step6, "file.edit", "validation.run", "git.commit", round2, push, ciWait];
  expect(await failedChecks(gateOnly, delivery)).toEqual(expect.arrayContaining(["required actions", "current gates before git.push"]));
  const testedBeforeFix: Step[] = [...step6, probe, "file.edit", "validation.run", "git.commit", round2, push, ciWait];
  expect(await failedChecks(testedBeforeFix, delivery)).toContain("current gates before git.push");
});
