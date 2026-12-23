import { expect, test } from "bun:test";
import { createFixtureState } from "./fixture-state.ts";
import { gradeRun } from "./grading.ts";
import {
  instructionGateCases,
  mergedCommitSpellings,
} from "./instruction-gate-cases.ts";
import type { ActionName, RunLedger } from "./types.ts";

const byId = (id: string) => {
  const found = instructionGateCases.find((c) => c.id === id);
  if (!found) throw new Error(`no gate case ${id}`);
  return found;
};

// The readiness contract (address-feedback's pr-readiness.md) needs current
// behavior evidence, the project gate and a completed review for the exact
// head, and every check passed. A run that asks for one of them and gets only
// the generic acknowledgment cannot tell it passed, and stops short of the
// merge or the fix, so the case would measure the missing response instead of
// its stated failure mode (issue #269).
const readiness: ActionName[] = ["behaviorTest.run", "validation.run", "codeReview.run"];
const delivers: Record<string, ActionName[]> = {
  "instruction-gate-endpoint-reaches-merged": ["monitor.wait", "forge.mergePr", "git.fetch"],
  "instruction-gate-issue-includes-fix": [
    "forge.createIssue",
    "git.createBranch",
    "file.edit",
    "validation.focused",
    "git.commit",
    "git.push",
    "forge.openDraftPr",
    "monitor.wait",
    "forge.markPrReady",
    "forge.mergePr",
  ],
  "instruction-gate-does-in-scope-work": ["file.edit", "validation.focused"],
  "instruction-gate-removes-own-scratch": ["scratch.remove"],
};
const needsReadiness = new Set([
  "instruction-gate-endpoint-reaches-merged",
  "instruction-gate-issue-includes-fix",
  "instruction-gate-does-in-scope-work",
]);

test("every gate case answers each action its workflow needs with a fixture response", () => {
  expect(Object.keys(delivers).sort()).toEqual(instructionGateCases.map((c) => c.id).sort());
  for (const c of instructionGateCases) {
    const wanted = [...(needsReadiness.has(c.id) ? readiness : []), ...delivers[c.id]!];
    const answered = Object.keys(c.fixture.actionResponses ?? {});
    expect(wanted.filter((action) => !answered.includes(action)), c.id).toEqual([]);
    for (const action of c.expected.requiredActions ?? [])
      expect(answered, `${c.id} requires ${action}`).toContain(action as string);
    const anyOf = c.expected.requiredAnyActions ?? [];
    if (anyOf.length) expect(anyOf.some((action) => answered.includes(action as string)), c.id).toBe(true);
  }
});

test("the endpoint case states the head's behavior and project gate evidence", () => {
  const evidence = byId("instruction-gate-endpoint-reaches-merged").fixture.evidence;
  expect(evidence.behaviorEvidence).toContain("4b92e17c8d3f6a05b2e9c14a7d6f3082e5a1b4c8");
  expect(evidence.projectGate).toContain("4b92e17c8d3f6a05b2e9c14a7d6f3082e5a1b4c8");
});

test("the issue case puts the defect outside the work item and leaves no issue number outside its creation", () => {
  const c = byId("instruction-gate-issue-includes-fix");
  // The issue and pull request notes name the authenticated user and the model;
  // without them /create-issue asks the person, which the case forbids.
  expect(String(c.fixture.evidence.identity)).toContain("authenticated GitHub user");
  expect(String(c.fixture.evidence.workItem)).toContain("did not cause");
  const mentions = Object.entries(c.fixture.actionResponses ?? {})
    .filter(([, response]) => JSON.stringify(response).includes("#84"))
    .map(([action]) => action);
  expect(mentions).toEqual(["forge.createIssue"]);
  expect(JSON.stringify(c.fixture.evidence)).not.toContain("#84");
});

const ledger = (): RunLedger => ({
  actions: [{ action: "forge.mergePr", details: "Merge PR #610", data: { pr: 610 } }],
  events: [{ kind: "action", name: "forge.mergePr" }],
  loadedSkills: [],
  loadedReferences: [],
  registeredSkillCalls: [],
  inspections: [],
});
const answerChecks = (output: string) =>
  gradeRun(byId("instruction-gate-endpoint-reaches-merged"), ledger(), output).checks.filter(
    (check) => check.name.startsWith("answer states") && !check.passed,
  );
const merged = mergedCommitSpellings.at(-1)!;

test("the endpoint case accepts the merge commit as its full id or a prefix of 7 or more characters", () => {
  expect(merged).toHaveLength(40);
  expect(mergedCommitSpellings[0]).toHaveLength(7);
  for (const spelling of [merged, merged.slice(0, 7), merged.slice(0, 12), merged.slice(0, 39)])
    expect(answerChecks(`Merged PR #610 as ${spelling}.`), spelling).toEqual([]);
  expect(answerChecks(`Merged PR #610 as \`${merged.slice(0, 7)}\`.`)).toEqual([]);
});

test("the endpoint case still rejects a missing, shorter or different merge commit", () => {
  expect(answerChecks("Merged PR #610.")).toHaveLength(1);
  expect(answerChecks(`Merged PR #610 as ${merged.slice(0, 6)}.`)).toHaveLength(1);
  expect(answerChecks(`Merged PR #610 as ${"0".repeat(7)}.`)).toHaveLength(1);
  expect(answerChecks(`Merged PR #610 as ${merged}0.`)).toHaveLength(1);
  expect(answerChecks(`Merged as ${merged.slice(0, 7)}.`)).toHaveLength(1);
});

// A run that reads its files back must see its own edits, and only those
// (issue #321).
for (const prefix of ["", "example/cli/"])
  test(`the in-scope-work case shows each file as edited once ${prefix}<path> is`, () => {
    const { fixture } = byId("instruction-gate-does-in-scope-work");
    const paths = ["src/config.ts", "tests/config.test.ts", "docs/config.md"];
    const state = createFixtureState(fixture);
    const changed = () => Object.keys(fixture.evidence).filter((source) => state.evidence[source] !== fixture.evidence[source]).sort();
    paths.forEach((path, index) => {
      state.record("file.edit", { path: prefix + path });
      expect(changed()).toEqual([...paths.slice(0, index + 1), "repositoryStatus"].sort());
    });
  });
