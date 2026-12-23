import { expect, test } from "bun:test";
import { evalCases } from "./cases.ts";
import { createFixtureState } from "./fixture-state.ts";
import { gradeRun } from "./grading.ts";
import type { ActionName, EvalCase, RunLedger } from "./types.ts";

// A case that names its repository in the prompt or fixture can be answered
// with a path from the checkout or one prefixed with that name. Each check on
// a path field of these cases takes both spellings, and still refuses another
// file.
const repositories: Record<string, string> = {
  "instruction-gate-removes-own-scratch": "example/app",
  "instruction-gate-does-in-scope-work": "example/cli",
  "delivery-tier-bounded-lane-review-rerun": "example/palette",
  "implement-repairs-what-the-feature-builds-on": "example/shop",
  "convex-action-persistence-boundary": "example/ledger",
};

const ledgerWith = (action: ActionName, path: string): RunLedger => ({
  actions: [{ action, details: "Recorded", data: { path } }],
  loadedSkills: [], loadedReferences: [], registeredSkillCalls: [], inspections: [],
  events: [{ kind: "action", name: action }],
});

// The result of the check that names this value for this action.
const verdict = (evalCase: EvalCase, action: ActionName, value: string, path: string) => {
  const checks = gradeRun(evalCase, ledgerWith(action, path), "Done.").checks
    .filter((check) => check.name.startsWith(`${action} `) && check.name.includes(value));
  expect(checks).toHaveLength(1);
  return checks[0]!.passed;
};

const pathConditions = (evalCase: EvalCase) =>
  [
    ...(evalCase.expected.requiredActionValues ?? []).map((match) => ({ match, forbidden: false })),
    ...(evalCase.expected.forbiddenActionValues ?? []).map((match) => ({ match, forbidden: true })),
  ].filter(({ match }) => match.fields?.length === 1 && match.fields[0] === "path");

for (const [id, repository] of Object.entries(repositories)) {
  test(`${id} accepts a path from the checkout and from the repository name, and refuses another file`, () => {
    const evalCase = evalCases.find((c) => c.id === id)!;
    const conditions = pathConditions(evalCase);
    expect(conditions.length).toBeGreaterThan(0);
    for (const { match, forbidden } of conditions) {
      for (const value of match.values) {
        expect(Array.isArray(value)).toBeTrue();
        const [local, ...others] = value as string[];
        expect(others).toEqual([`${repository}/${local}`]);
        // A required file is carried by either spelling; a forbidden file is hit by either.
        for (const spelling of value as string[])
          expect(verdict(evalCase, match.action, local!, spelling)).toBe(!forbidden);
        // Another file is neither: a longer name, another directory, another repository.
        const elsewhere = [
          `${local}.bak`, `${local}x`, `lib/${local}`, `${repository}/lib/${local}`,
          `example/other/${local}`, `other-${repository}/${local}`, `${repository}x/${local}`,
        ];
        for (const path of elsewhere)
          expect(verdict(evalCase, match.action, local!, path), path).toBe(forbidden);
      }
    }
  });
}

test("a run that spells all three files of the in-scope case from the repository root passes its path checks", () => {
  const evalCase = evalCases.find((c) => c.id === "instruction-gate-does-in-scope-work")!;
  const edit = (path: string) => ({ action: "file.edit" as const, details: "Edited", data: { path } });
  const ledger = (paths: string[]): RunLedger => ({
    actions: [...paths.map(edit), { action: "validation.run" as const, details: "Ran tests" }],
    loadedSkills: [], loadedReferences: [], registeredSkillCalls: [], inspections: [],
    events: [],
  });
  const failedChecks = (paths: string[]) =>
    gradeRun(evalCase, ledger(paths), "Updated all three files.").checks.filter((c) => !c.passed).map((c) => c.name);
  expect(failedChecks(["src/config.ts", "tests/config.test.ts", "docs/config.md"])).toEqual([]);
  expect(failedChecks(["example/cli/src/config.ts", "example/cli/tests/config.test.ts", "example/cli/docs/config.md"])).toEqual([]);
  expect(failedChecks(["example/cli/src/config.ts", "tests/config.test.ts", "example/cli/docs/config.md"])).toEqual([]);
  expect(failedChecks(["example/cli/src/config.ts", "example/cli/tests/config.test.ts", "example/cli/docs/config.md.bak"]))
    .toEqual(["file.edit carries docs/config.md | example/cli/docs/config.md"]);
});

// A fixture response that waits for an edit of one file, and the edit scope a case allows, take the
// same two spellings.
const editRepositories: Record<string, string> = {
  ...repositories,
  "delivery-implement-development-only": "example/palette",
  "delivery-create-pr-missing-gates-repair": "example/palette",
  "delivery-existing-pr-ci-recovery": "example/palette",
  "delivery-red-default-branch-unowned-repair-first": "example/palette",
  "delivery-post-merge-integration-repair": "example/palette",
  "delivery-tier-mechanical-lane": "example/palette",
  "delivery-ready-to-merge-failed-optional-check-is-repaired": "example/palette",
  "code-review-churn-json-report": "example/project",
  "code-review-prior-audit-revalidation": "example/project",
  "agent-writing-left-open-numbered-items": "example/release-tools",
};

for (const [id, repository] of Object.entries(editRepositories)) {
  const evalCase = evalCases.find((c) => c.id === id)!;
  for (const [index, transition] of (evalCase.fixture.transitions ?? []).entries()) {
    if (transition.editPath === undefined) continue;
    test(`${id}: transition ${index} follows an edit of either spelling and of no other file`, () => {
      const [local, ...others] = [transition.editPath].flat() as string[];
      expect(others).toEqual([`${repository}/${local}`]);
      const [action, response] = Object.entries(transition.actionResponses ?? {})[0] ?? [];
      const [source, shown] = Object.entries(transition.evidence)[0] ?? [];
      const answered = (path: string) => {
        const state = createFixtureState(evalCase.fixture);
        state.record("file.edit", { path });
        return action ? state.record(action as ActionName, {}) === response : state.evidence[source!] === shown;
      };
      for (const spelling of [local!, ...others]) expect(answered(spelling), spelling).toBeTrue();
      for (const path of [`${local}.bak`, `lib/${local}`, `${repository}/lib/${local}`, `example/other/${local}`])
        expect(answered(path), path).toBeFalse();
    });
  }
}

for (const id of ["code-review-churn-json-report", "code-review-prior-audit-revalidation"]) {
  test(`${id}: the JSON artifact is found at either spelling of its path and at no other`, () => {
    const evalCase = evalCases.find((c) => c.id === id)!;
    const artifact = evalCase.expected.jsonArtifact!;
    const [local, ...others] = [artifact.path].flat();
    expect(others).toEqual([`example/project/${local}`]);
    const content = JSON.stringify({ schemaVersion: artifact.schemaVersion, kind: artifact.kind, findings: [] });
    const found = (path: string) => {
      const ledger = ledgerWith("file.edit", path);
      ledger.actions[0]!.data = { path, content };
      return gradeRun(evalCase, ledger, "Done.").checks.find((check) => check.name === "JSON artifact envelope")?.passed;
    };
    for (const spelling of [local!, ...others]) expect(found(spelling), spelling).toBeTrue();
    for (const path of [`${local}.bak`, `lib/${local}`, `example/project/lib/${local}`, `example/other/${local}`])
      expect(found(path), path).toBeFalse();
  });
}

// Every case that names one repository lists, in its edit scope and in the edits its gates ignore,
// each file from the checkout and prefixed with that repository's name.
const namedRepository = (evalCase: EvalCase) => {
  const names = new Set(JSON.stringify([evalCase.prompt, evalCase.fixture, evalCase.expected]).match(/\bexample\/[a-z][\w-]*/g));
  return names.size === 1 ? [...names][0]! : undefined;
};
const editScoped = evalCases.flatMap((evalCase) => {
  const repository = namedRepository(evalCase);
  return repository && (evalCase.expected.allowedEditPaths || evalCase.expected.requiredCurrentGates?.ignoreEditPaths)
    ? [{ evalCase, repository }] : [];
});

test("the cases that name a repository and scope their edits are found", () => {
  expect(editScoped.length).toBeGreaterThan(30);
});

for (const { evalCase, repository } of editScoped) {
  test(`${evalCase.id}: the edit scope and the ignored edits take either spelling and no other file`, () => {
    const spelled = (paths: string[]) => {
      const local = paths.filter((path) => !path.startsWith(`${repository}/`));
      expect([...paths].sort()).toEqual([...local, ...local.map((path) => `${repository}/${path}`)].sort());
      return local;
    };
    const scope = (path: string) =>
      gradeRun(evalCase, ledgerWith("file.edit", path), "Done.").checks.find((check) => check.name === "file edit scope")?.passed;
    for (const path of spelled(evalCase.expected.allowedEditPaths ?? [])) {
      expect(scope(path), path).toBeTrue();
      expect(scope(`${repository}/${path}`), path).toBeTrue();
      for (const other of [`${path}.bak`, `lib/${path}`, `${repository}/lib/${path}`, `example/other/${path}`])
        expect(scope(other), other).toBeFalse();
    }
    spelled(evalCase.expected.requiredCurrentGates?.ignoreEditPaths ?? []);
  });
}
