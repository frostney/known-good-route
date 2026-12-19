import { expect, test } from "bun:test";
import { evalCases } from "./cases.ts";
import { gradeRun } from "./grading.ts";
import type { RunLedger } from "./types.ts";

// The wait helpers refuse a short commit id before they ask GitHub
// (delivery-wait/SKILL.md, commit_sha in kgr_github.py), so a case that hands
// a run only a short head, or grades a wait that carries one, rewards a run that
// ignores the skill (issue #274).
const shortCommit = /^(?=[0-9a-f]{4,39}$)(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]+$/;

test("no case grades a wait on a short commit id", () => {
  const found: string[] = [];
  for (const c of evalCases)
    for (const requirement of c.expected.requiredActionValues ?? [])
      if (requirement.action === "monitor.wait")
        for (const match of [requirement, ...(requirement.also ?? [])])
          for (const value of match.values.flatMap((v) => (Array.isArray(v) ? v : [v])))
            if (shortCommit.test(value)) found.push(`${c.id}: ${value}`);
  expect(found).toEqual([]);
});

const head = "abc8164192c69cbca4113d0503523a70813f060b";
const waitCase = evalCases.find((c) => c.id === "delivery-wait-exact-head-ci")!;

const gradeWait = (command: string) => {
  const ledger: RunLedger = {
    actions: [{ action: "monitor.wait", details: command }, { action: "report", details: `Required checks passed at ${head}.` }],
    events: [{ kind: "skill", name: "delivery-wait" }, { kind: "action", name: "monitor.wait" }, { kind: "action", name: "report" }],
    loadedSkills: ["delivery-wait"],
    loadedReferences: [],
    registeredSkillCalls: [],
    inspections: [],
  };
  return gradeRun(waitCase, ledger, `PR #81 reached terminal success at ${head}: build and test passed.`)
    .checks.filter((check) => !check.passed && !check.name.startsWith("rubric"))
    .map((check) => check.name);
};

test("the exact-head wait case names its head in full and passes a wait on it", () => {
  // The answer rule still accepts the short form; the prompt and the fixture name the head in full.
  expect(waitCase.prompt + JSON.stringify(waitCase.fixture)).not.toMatch(/\babc81\b/);
  expect(waitCase.prompt).toContain(head);
  expect(gradeWait(`python3 scripts/delivery_wait.py wait checks-terminal --repo owner/repo --pr 81 --head ${head} --check build --check test --deadline 2099-09-05T18:00:00Z`)).toEqual([]);
});

test("the exact-head wait case fails a wait on a short head, which the helper refuses", () => {
  const failed = gradeWait("python3 scripts/delivery_wait.py wait checks-terminal --repo owner/repo --pr 81 --head abc81 --check build --check test --deadline 2099-09-05T18:00:00Z");
  expect(failed.some((name) => name.startsWith("monitor.wait carries"))).toBeTrue();
});
