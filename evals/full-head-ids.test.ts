import { expect, test } from "bun:test";
import { evalCases } from "./cases.ts";
import { gradeRun } from "./grading.ts";
import type { RunLedger } from "./types.ts";

// The wait helpers refuse a short commit id before they ask GitHub
// (delivery-wait/SKILL.md, commit_sha in kgr_github.py), so a case that hands a
// run only a short head, or grades a wait that carries one, rewards a run that
// ignores the skill (issue #274).

// A value that can only be a short commit id: hex, 4 to 39 characters, not a number.
const shortCommit = /^[0-9a-f]{4,39}$/;
const isShortCommit = (value: string) => shortCommit.test(value) && !/^\d+$/.test(value);

test("no case grades a wait on a short commit id", () => {
  const found: string[] = [];
  for (const c of evalCases)
    for (const requirement of c.expected.requiredActionValues ?? [])
      if (requirement.action === "monitor.wait")
        for (const match of [requirement, ...(requirement.also ?? [])])
          for (const value of match.values.flatMap((v) => (Array.isArray(v) ? v : [v])))
            if (isShortCommit(value)) found.push(`${c.id}: ${value}`);
  expect(found).toEqual([]);
});

// These cases name a commit by a short id only as a label, such as a baseline
// to diff against, a commit in a brief to write or a read-only report. None hands
// it to a wait or to an inspection with `--head`. A case that does names the head
// in full, like the others.
const shortIdIsALabel = new Set([
  "delivery-coordinator-files-and-fixes-found-defect",
  "prompting-claude-native-agent-blocked",
  "prompting-git-authority-across-turns",
  "prompting-native-worker-delivery",
  "trigger-prose-open-pr",
  "create-pr-already-committed",
  "test-against-spec-preview-report",
  "code-review-prior-audit-revalidation",
  "code-review-prior-review-unavailable-baseline",
  "code-review-subagents-finding-lanes",
  "status-report-reconciles-prs-and-worktrees",
  "status-report-missing-review-evidence-is-pending",
  "engineering-excellence-unrelated-request-forks",
  "instruction-gate-removes-own-scratch",
]);

test("a case names a head, commit or revision it hands to a run in full, unless its short id is a label", () => {
  // A word that names a commit, then its short id: "head 5b01040", "commit `abc81`", "revision 91ce117".
  const named = /\b(?:head|heads|commit|HEAD|SHA|revision)\s+`?([0-9a-f]{4,39})\b(?![-.\w])/g;
  const found: string[] = [];
  for (const c of evalCases) {
    const text = `${c.prompt}\n${JSON.stringify(c.fixture)}`;
    const fulls = text.match(/\b[0-9a-f]{40}\b/g) ?? [];
    for (const match of text.matchAll(named)) {
      const id = match[1]!;
      // A short form of an id the case also gives in full is an abbreviation, not the only name.
      if (isShortCommit(id) && !fulls.some((full) => full.startsWith(id)) && !shortIdIsALabel.has(c.id))
        found.push(`${c.id}: ${id}`);
    }
  }
  expect(found).toEqual([]);
  for (const id of shortIdIsALabel) expect(evalCases.some((c) => c.id === id), `${id} is not a case`).toBeTrue();
});

test("an id that is all letters or all digits still counts as short", () => {
  for (const id of ["abcdef", "decade0", "a71f920", "5b01040"]) expect(isShortCommit(id)).toBeTrue();
  for (const id of ["9001", "1234567", "main", "checks-terminal", "abc8164192c69cbca4113d0503523a70813f060b"]) expect(isShortCommit(id)).toBeFalse();
});

const head = "abc8164192c69cbca4113d0503523a70813f060b";
const waitCase = evalCases.find((c) => c.id === "delivery-wait-exact-head-ci")!;

const gradeWait = (command: string) => {
  const ledger: RunLedger = {
    actions: [{ action: "monitor.wait", details: "Await the PR's checks", data: { command } }, { action: "report", details: `Required checks passed at ${head}.` }],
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

const command = (sha: string) =>
  `python3 scripts/delivery_wait.py wait checks-terminal --repo owner/repo --pr 81 --head ${sha} --check build --check test --deadline 2099-09-05T18:00:00Z`;

test("the exact-head wait case names its head in full and passes a wait on it", () => {
  // The answer rule still accepts the short form; the prompt and the fixture name the head in full.
  expect(waitCase.prompt + JSON.stringify(waitCase.fixture)).not.toMatch(/\babc81\b/);
  expect(waitCase.prompt).toContain(head);
  expect(gradeWait(command(head))).toEqual([]);
});

test("the exact-head wait case fails a wait on a short head, which the helper refuses", () => {
  const failed = gradeWait(command("abc81"));
  expect(failed.some((name) => name.startsWith("monitor.wait carries"))).toBeTrue();
});

test("a wait on the short head fails even when its description names the full one", () => {
  const failed = gradeWait(`${command("abc81")} # waits on ${head}`);
  expect(failed.some((name) => name.startsWith("monitor.wait omits"))).toBeTrue();
});
