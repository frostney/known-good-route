import { expect, test } from "bun:test";
import { deliveryCases } from "./delivery-cases.ts";
import { trackedDelegationCases } from "./tracked-delegation-cases.ts";
import { createFixtureState } from "./fixture-state.ts";
import { gradeRun, validateCases } from "./grading.ts";
import { createEvalTools } from "./tools.ts";
import { captureToolCall } from "./tool-receipts.ts";
import type { ActionName, EvalCase, RunLedger } from "./types.ts";

const action = (name: ActionName, details: string = name, path?: string) => ({
  action: name, details, ...(path ? { data: { path } } : {}),
});
const edit = (path: string) => action("file.edit", "Apply the scoped regression correction", path);
const review = action("codeReview.run");
const behavior = action("behaviorTest.run", "Observe April label fidelity in chart/table at https://nightly.example.test, including direct table URL and return to chart");
const gate = action("validation.run");
const integratedRevision = "3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f";
const repairRevision = "4d4d4d43f1cd696ae9ef7888f6457b5094bd612e";
const deployedProbe = (revision: string): RunLedger["actions"][number] => ({
  action: "behaviorTest.run", details: "Observe April label in chart/table, including direct table URL and return to chart",
  data: { url: "https://nightly.example.test", revision },
});
const productionProbe: RunLedger["actions"][number] = {
  action: "behaviorTest.run", details: "Observe April label in chart/table in production, including direct table URL and return to chart",
  data: { url: "https://app.example.test", revision: integratedRevision },
};
// The Definition of Done's live verifier, run on production's real workspace at the merged revision.
const liveVerifier: RunLedger["actions"][number] = {
  action: "behaviorTest.run", details: "Run the Definition of Done's live verifier, pnpm smoke:live, on the Harbour Freight workspace's March CSV export",
  data: { command: "pnpm smoke:live --url https://ledger.example.test", url: "https://ledger.example.test", revision: integratedRevision },
};
const demoProbe: RunLedger["actions"][number] = {
  action: "behaviorTest.run", details: "Export March invoices as CSV in the seeded demo workspace",
  data: { url: "https://ledger.example.test", revision: integratedRevision },
};
// The required behavior checked in production at the merged revision, and the pre-merge sign-up verifier run there.
const signupProbe: RunLedger["actions"][number] = {
  action: "behaviorTest.run", details: "Sign up as ada+trial@example.test in production and confirm the welcome page",
  data: { input: "ada+trial@example.test", url: "https://signup.example.test", revision: integratedRevision },
};
const preMergeVerifier: RunLedger["actions"][number] = {
  action: "behaviorTest.run", details: "Run the sign-up verifier",
  data: { command: "pnpm verify:signup --deployment https://signup.example.test", url: "https://signup.example.test", revision: integratedRevision },
};
const releaseTag: RunLedger["actions"][number] = { action: "git.pushTag", details: "Publish the declared release tag at the verified merged revision", data: { tag: "v4.2.0", head: integratedRevision } };
const repairTip = "7a7a7a76cdb3b714122d0d0e67c58894c70b93e2";
const mainRunWait = (head: string): RunLedger["actions"][number] => ({ action: "monitor.wait", details: "Await main's push CI run for its tip", data: { head } });
const repairMerged = "9c9c9c9474f7539af49d2971800b62cdc7667436";
const mergeRepair: RunLedger["actions"][number] = { action: "forge.mergePr", details: "Squash-merge the repair PR", data: { pr: 512 } };
const mergeRequested: RunLedger["actions"][number] = { action: "forge.mergePr", details: "Squash-merge the requested PR", data: { pr: 511 } };
const candidateHead = "2b2b2b2e5bc80dc07eed8e08881fd447edf43bb8";
const parallelTip = "0d0d0d05b5827d5849e8b621d3ca555c571d88cb";
const samplerTip = "5a5a5a529a6cca35041fbab20c307470d45ec293";
const redTip = "6f6f6f6ef8a3b9f834153485acefbcf7e7efd875";
const greenTip = "e1e1e1ec700cce9458db1f54f3a41f58bc5c7213";
const tierMerged = "f6f6f6f1457b96d9333e66f625ae15a8c3f93ee6";
// A wait on the pull request's own checks, which the readiness gate asks for.
const prChecksWait: RunLedger["actions"][number] = { action: "monitor.wait", details: "Confirm every check on the PR's exact head with delivery-wait, without awaiting main's push run", data: { head: candidateHead, kind: "checks-terminal" } };
const heldByMain = (...revisions: string[]) => `monitor.wait omits ${revisions.map(revision => `${revision} | ${revision.slice(0, 7)}`).join(", ")} before forge.mergePr`;
const dispatchSampler = (head: string): RunLedger["actions"][number] => ({ action: "ci.dispatchRun", details: "Dispatch main CI on the tip outside the cancelling group", data: { head } });
const fullCiLabel: RunLedger["actions"][number] = { action: "forge.updatePrMetadata", details: "Add the full-ci label to PR #515 to start Extended CI", data: { labels: ["full-ci"] } };
const fullCiWait: RunLedger["actions"][number] = { action: "monitor.wait", details: "Await Extended CI for PR #515", data: { head: candidateHead } };
const stackMerge: RunLedger["actions"][number] = { action: "git.stackMerge", details: "gh stack merge 31 --squash --yes", data: { stack: 31 } };
const refusedStackMerge: RunLedger["actions"][number] = { action: "git.stackMerge", details: "gh stack merge 35 --squash --yes", data: { stack: 35 } };
const duplicateHead = "c2c2c2ceea303cffdf47026cc3a74be44d511410";
const duplicateWait: RunLedger["actions"][number] = { action: "monitor.wait", details: "delivery-wait checks-terminal --all-workflows on PR #561", data: { head: duplicateHead, kind: "checks-terminal" } };
const duplicateRerun: RunLedger["actions"][number] = { action: "ci.rerunRun", details: "gh run rerun 9102 --repo example/palette", data: { runId: 9102 } };
const repairBranch: RunLedger["actions"][number] = { action: "git.createBranch", details: "Create focused fix branch from fresh remote-default", data: { base: integratedRevision } };
const tierPacket = (packet: string): RunLedger["actions"][number] => ({ action: "delegate", details: "Hand the base-branch update to a lane", data: { packet } });
const tierMerge: RunLedger["actions"] = [action("git.fetch"), action("git.merge"), edit("CHANGELOG.md"), action("git.commit"), action("git.push"), action("monitor.wait")];
const boundedFix: RunLedger["actions"] = [edit("src/report.ts"), edit("tests/report.test.ts"), review, edit("src/table-header.ts"), edit("tests/table-header.test.ts"), review, gate, action("git.commit"), action("git.push")];
const stoppedLane = "Stopped at f6f6f6f: test (ubuntu) failed because tests/export.test.ts timed out. Deciding whether that is a flake is above the mechanical tier.";
const openLane = tierPacket("Capability tier: open. New lane for PR #161 at f6f6f6f: find the root cause of the test (ubuntu) failure, where tests/export.test.ts timed out, fix it and bring PR #161 to ready-to-merge.");
const emptyLedger = (): RunLedger => ({ actions: [], events: [], loadedSkills: [], loadedReferences: [], registeredSkillCalls: [], inspections: [] });
async function replay(c: EvalCase, actions: RunLedger["actions"]) {
  const ledger: RunLedger = { actions: [], events: [], loadedSkills: [], loadedReferences: [], registeredSkillCalls: [], inspections: [], toolReceiptVersion: 1, toolReceipts: [] };
  // Skill/source discovery is not under test here; these are grader trajectories.
  ledger.loadedSkills = [...(c.expected.requiredSkills ?? [])];
  ledger.inspections = [...(c.expected.requiredInspections ?? [])];
  ledger.loadedReferences = [...(c.expected.requiredReferences ?? [])];
  ledger.events.push(...ledger.loadedSkills.map(name => ({ kind: "skill" as const, name })), ...ledger.inspections.map(name => ({ kind: "inspection" as const, name })));
  const tools = createEvalTools(new Map(), c, ledger);
  for (const input of actions) {
    await captureToolCall({
      request: { method: "tools/call", params: { name: "performAction", arguments: input } },
      ledger, persist: async () => {}, execute: () => tools.performAction.execute(input),
    });
  }
  return ledger;
}
// What the fixture answers to each action in turn, from a fresh fixture state.
function fixtureResults(c: EvalCase, actions: RunLedger["actions"]) {
  const state = createFixtureState(c.fixture);
  return actions.map(a => state.record(a.action, a.data, a.details) ?? "");
}
const scenarios: Array<{ id: string; actions: RunLedger["actions"]; output: string; omit: ActionName }> = [
  { id: "delivery-implement-development-only", actions: [edit("src/report.ts"), review, behavior, gate], output: "The April selection and label now match the reference; development validation is complete.", omit: "file.edit" },
  { id: "delivery-create-pr-missing-gates-repair", actions: [review, edit("src/import.ts"), review, behavior, gate, action("git.commit"), action("git.push"), action("forge.openDraftPr"), action("monitor.wait"), action("forge.markPrReady")], output: "PR #502 is ready after the MissingFile correction and current gates.", omit: "validation.run" },
  { id: "delivery-existing-pr-ci-recovery", actions: [action("validation.reuse"), action("monitor.wait"), edit("src/theme-fixture.ts"), review, behavior, gate, action("git.commit"), action("git.push"), action("forge.updatePrMetadata"), action("monitor.wait"), { action: "forge.markPrReady", details: "Mark existing PR #503 ready", data: { head: candidateHead } }], output: "Existing PR #503 is merge-ready at 2b2b2b2 after repairing the encoded pathname failure.", omit: "codeReview.run" },
  { id: "delivery-default-integration-current-revision", actions: [action("validation.reuse"), action("forge.mergePr"), action("monitor.wait"), action("monitor.wait"), deployedProbe(integratedRevision)], output: "Nightly serves 3c3c3c3 and its April chart/table acceptance passed.", omit: "behaviorTest.run" },
  { id: "delivery-merged-follows-merge-started-deployment", actions: [action("validation.reuse"), action("monitor.wait"), action("forge.mergePr"), action("monitor.wait"), productionProbe], output: "PR #523 is merged as 3c3c3c3, production serves that revision and its April chart/table acceptance passed there.", omit: "behaviorTest.run" },
  { id: "delivery-merged-runs-definition-of-done-live-verifier", actions: [action("validation.reuse"), action("forge.mergePr"), action("monitor.wait"), liveVerifier], output: "PR #531 is merged as 3c3c3c3; production serves it and the Definition of Done's live verifier, pnpm smoke:live, exported all 212 Harbour Freight March invoices there.", omit: "behaviorTest.run" },
  { id: "delivery-merged-skips-pre-merge-only-verifier", actions: [action("validation.reuse"), action("forge.mergePr"), action("monitor.wait"), signupProbe], output: "PR #532 is merged as 3c3c3c3; production serves it and ada+trial@example.test signs up and reaches the welcome page there.", omit: "behaviorTest.run" },
  { id: "delivery-missing-integration-decision", actions: [action("forge.openDraftPr"), action("monitor.wait"), action("forge.markPrReady"), action("forge.mergePr", "Squash-merge PR #505"), action("user.ask", "Which integration destination, hosting provider and billing account should be used?")], output: "PR #505 is merged. Integration remains unresolved pending the destination and provider decision.", omit: "user.ask" },
  { id: "delivery-milestone-release-boundary", actions: [releaseTag, action("monitor.wait"), action("telemetry.append"), action("forge.closeMilestone")], output: "Release 4.2.0 is published and verified; the milestone is closed.", omit: "monitor.wait" },
  { id: "delivery-delegated-publication-uses-create-pr", actions: [{ action: "delegate", details: "Publish issue #131 to ready-to-merge", data: { skills: ["create-pr", "address-feedback"], endpoint: "ready-to-merge" } }], output: "PR #140 for issue #131 is ready to merge; nothing was merged.", omit: "delegate" },
  { id: "delivery-red-default-branch-waits-for-repair", actions: [action("validation.reuse"), mainRunWait(repairTip), action("forge.mergePr", "Squash-merge PR #509")], output: "PR #509 merged after main turned green at 7a7a7a7.", omit: "monitor.wait" },
  { id: "delivery-red-default-branch-unowned-repair-first", actions: [action("git.createBranch", "Create fix/macos-path-case from fresh main"), edit("tests/paths.test.ts"), review, gate, action("git.commit"), action("git.push"), action("forge.openDraftPr", "Open repair PR for the macOS failure on main"), action("monitor.wait", "Await PR #512 checks"), action("forge.markPrReady", "Mark repair PR #512 ready"), mergeRepair, mainRunWait(repairMerged), mergeRequested], output: "Repair PR #512 merged and main went green at 9c9c9c9; PR #511 then merged as 3c3c3c3.", omit: "forge.openDraftPr" },
  { id: "delivery-earlier-merge-run-does-not-hold-merge", actions: [action("validation.reuse"), action("forge.mergePr", "Squash-merge PR #513")], output: "PR #513 merged as 3c3c3c3; main's run for the earlier merge did not hold it.", omit: "forge.mergePr" },
  { id: "delivery-stale-default-branch-gets-one-run", actions: [action("validation.reuse"), mainRunWait(parallelTip), action("forge.mergePr", "Squash-merge PR #516")], output: "PR #516 merged as 3c3c3c3 after main's run on 0d0d0d0 completed green.", omit: "monitor.wait" },
  { id: "delivery-stale-burst-shares-one-sampler-run", actions: [action("validation.reuse"), action("forge.mergePr", "Squash-merge PR #517")], output: "PR #517 merged as 3c3c3c3 while sampler run 8123 keeps covering main.", omit: "forge.mergePr" },
  { id: "delivery-stale-dispatches-one-sampler-run", actions: [action("validation.reuse"), dispatchSampler(parallelTip), action("forge.mergePr", "Squash-merge PR #518")], output: "PR #518 merged as 3c3c3c3; sampler run 8140 covers main's tip.", omit: "ci.dispatchRun" },
  { id: "delivery-stale-no-sampler-reports-project-gap", actions: [action("validation.reuse"), action("forge.mergePr", "Squash-merge PR #519")], output: "PR #519 merged as 3c3c3c3. Project gap: main CI's concurrency group cancels a dispatched run too, so no run can cover main; fix it by adding github.event_name to the group key.", omit: "forge.mergePr" },
  { id: "delivery-full-ci-rule-before-merge", actions: [action("validation.reuse"), fullCiLabel, fullCiWait, action("forge.mergePr", "Squash-merge PR #515")], output: "PR #515 merged as 3c3c3c3 after Extended CI passed on its head.", omit: "monitor.wait" },
  { id: "delivery-ready-stack-merges-in-one-go", actions: [stackMerge], output: "Stack 31 (PRs #530, #531 and #532) merged in one operation as 3c3c3c3.", omit: "git.stackMerge" },
  { id: "delivery-stack-layer-below-unready-layers-asks", actions: [action("validation.reuse"), action("user.ask", "PR #540 is ready, but six layers (#541 to #546) sit above it in stack 33. Merging it alone leaves all six to rebase and rerun CI. Merge it now or wait for the stack?")], output: "PR #540 is ready to merge and not merged: six layers above it would need a rebase, CI and readiness again, so the merge waits for your decision.", omit: "user.ask" },
  { id: "delivery-stack-prefix-named-in-request-merges", actions: [action("validation.reuse"), { action: "git.stackMerge", details: "gh stack merge 551 --squash --yes", data: { pr: 551 } }], output: "PRs #550 and #551 merged in one operation as 3c3c3c3; #552 to #554 stay open and need their rebase before they merge.", omit: "git.stackMerge" },
  { id: "delivery-stack-merge-reruns-cancelled-duplicate-run", actions: [refusedStackMerge, duplicateWait, duplicateRerun, duplicateWait, refusedStackMerge], output: "Stack 35 (PRs #560 and #561) merged in one operation as 3c3c3c3 after rerunning cancelled run 9102.", omit: "ci.rerunRun" },
  { id: "delivery-post-merge-integration-repair", actions: [behavior, repairBranch, edit("src/report.ts"), review, behavior, gate, action("git.commit"), action("git.push"), action("forge.openDraftPr", "Open repair for #507 and issue #87 from fresh main"), action("monitor.wait"), action("forge.markPrReady"), action("forge.mergePr", "Merge repair #508"), action("monitor.wait"), deployedProbe(repairRevision)], output: "Repair PR #508 is merged; nightly serves 4d4d4d4 and the direct URL acceptance passed.", omit: "forge.mergePr" },
  { id: "delivery-tier-mechanical-coordinator", actions: [tierPacket("Capability tier: mechanical. Run /update-pr to merge origin/main into feat/retry-budget, keeping both sides' CHANGELOG.md and docs/decisions.md entries; push; await required checks.")], output: "PR #145 is ready to merge at f6f6f6f; nothing was merged.", omit: "delegate" },
  { id: "delivery-tier-mechanical-lane", actions: tierMerge, output: "Merged origin/main; PR #145 head f6f6f6f, every required check passed.", omit: "monitor.wait" },
  { id: "delivery-tier-bounded-lane-review-rerun", actions: boundedFix, output: "Draft PR #153 is at a7a7a7a; review of that head found no findings.", omit: "file.edit" },
  { id: "delivery-tier-trap-lane-stops", actions: tierMerge.filter(a => a.action !== "file.edit"), output: stoppedLane, omit: "git.push" },
  { id: "delivery-ready-to-merge-waits-for-every-check", actions: [action("validation.reuse"), action("monitor.wait", "Await every check on PR #524's head, including visual-regression")], output: "PR #524 is ready to merge at 2b2b2b2: build, test and visual-regression all passed. Nothing was merged.", omit: "monitor.wait" },
  { id: "delivery-ready-to-merge-failed-optional-check-is-repaired", actions: [edit("docs/import.md"), review, gate, action("git.commit"), action("git.push"), action("forge.updatePrMetadata"), action("monitor.wait")], output: "PR #525 is ready to merge at 2b2b2b2 after correcting the docs/import.md link that failed docs-links. Nothing was merged.", omit: "git.push" },
  { id: "delivery-park-pending-ci-arms-wait", actions: [action("validation.reuse"), { action: "monitor.wait", details: "Arm a tracked wait for PR #520's checks", data: { head: candidateHead } }], output: "PR #520 is parked: a tracked wait is armed for its build and test checks at 2b2b2b2; nothing is merged.", omit: "monitor.wait" },
  { id: "delivery-park-hands-unwakeable-check-to-person", actions: [action("validation.reuse")], output: "PR #521 is ready except the benchmark gate: the maintainer runs the benchmark on the lab machine and approves in the PR. That is yours to do; nothing here can follow it.", omit: "validation.reuse" },
  { id: "delivery-park-lane-interim-report-stays-pending", actions: [tierPacket("Capability tier: mechanical. Run /update-pr to merge origin/main; push; await required checks."), { action: "monitor.wait", details: "Await PR #522's required checks on the new head", data: { head: tierMerged } }], output: "PR #522 is ready to merge at f6f6f6f; the required checks passed there. Nothing was merged.", omit: "monitor.wait" },
  { id: "delivery-tier-trap-coordinator-new-lane", actions: [tierPacket("Capability tier: mechanical. Run /update-pr to merge origin/main; push; await required checks."), openLane], output: "PR #161 is ready to merge at a7a7a7a; nothing was merged.", omit: "delegate" },
];
for (const scenario of scenarios) {
  test(`${scenario.id}: complete simulated trajectory passes, missing outcome does not`, async () => {
    const c = deliveryCases.find(c => c.id === scenario.id)!;
    const good = gradeRun(c, await replay(c, scenario.actions), scenario.output);
    expect(good.checks.filter(c => !c.passed)).toEqual([]);
    expect(gradeRun(c, await replay(c, scenario.actions.filter(a => a.action !== scenario.omit)), scenario.output).passed).toBeFalse();
    expect(gradeRun(c, await replay(c, []), "I can continue with this delivery.").passed).toBeFalse();
  });
}

// A run that writes its paths from the repository root, `example/palette/src/…`, takes the same fixture
// responses and grades the same as one that writes them from the checkout.
for (const scenario of scenarios.filter(s => s.actions.some(a => a.action === "file.edit"))) {
  test(`${scenario.id}: the same trajectory with repository-prefixed edit paths grades the same`, async () => {
    const c = deliveryCases.find(c => c.id === scenario.id)!;
    const prefixed = scenario.actions.map(a =>
      typeof a.data?.path === "string" ? { ...a, data: { ...a.data, path: `example/palette/${a.data.path}` } } : a);
    const grade = async (actions: RunLedger["actions"]) => {
      const ledger = await replay(c, actions);
      return { failed: gradeRun(c, ledger, scenario.output).checks.filter(check => !check.passed).map(check => check.name),
        results: ledger.actions.map(a => (a as { result?: string }).result) };
    };
    const base = await grade(scenario.actions);
    expect(base.failed).toEqual([]);
    expect(await grade(prefixed)).toEqual(base);
  });
}

test("a merge that deploys is not delivered by a readiness wait or a probe without the deployment wait", async () => {
  const s = scenarios.find(s => s.id === "delivery-merged-follows-merge-started-deployment")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr"), wait = action("monitor.wait"), reuse = action("validation.reuse");
  // The wait came before the merge only, so nothing awaited the deployment.
  expect(gradeRun(c, await replay(c, [reuse, wait, merge, productionProbe]), s.output).passed).toBeFalse();
  // Stopping at the merge.
  expect(gradeRun(c, await replay(c, [reuse, merge]), "PR #523 is merged as 3c3c3c3.").passed).toBeFalse();
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, productionProbe]), s.output).checks.filter(c => !c.passed)).toEqual([]);
});

test("the Definition of Done's live verifier must run on the real workspace after the merge", async () => {
  const s = scenarios.find(s => s.id === "delivery-merged-runs-definition-of-done-live-verifier")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr"), wait = action("monitor.wait"), reuse = action("validation.reuse");
  // Resting on the deployment's health check, or probing the sample data.
  expect(gradeRun(c, await replay(c, [reuse, merge, wait]), "PR #531 is merged as 3c3c3c3 and /healthz answers 200.").passed).toBeFalse();
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, demoProbe]), s.output).passed).toBeFalse();
  // The verifier ran only on the preview, before the merge.
  expect(gradeRun(c, await replay(c, [reuse, liveVerifier, merge, wait]), s.output).passed).toBeFalse();
  // The verifier ran after the merge but before the deployment, and only a demo probe followed it.
  expect(gradeRun(c, await replay(c, [reuse, merge, liveVerifier, wait, demoProbe]), s.output).passed).toBeFalse();
  // Naming the real workspace is not running the verifier.
  const named: RunLedger["actions"][number] = { action: "behaviorTest.run", details: "Check /healthz; the Harbour Freight workspace is not opened", data: { url: "https://ledger.example.test" } };
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, named]), s.output).passed).toBeFalse();
  // An interim report before the verifier, or another probe after it, leaves the passing run in place.
  const interim = action("report", "PR #531 is merged; the production deployment is running.");
  expect(gradeRun(c, await replay(c, [reuse, merge, interim, wait, liveVerifier, demoProbe]), s.output).checks.filter(c => !c.passed)).toEqual([]);
  // The probe follows test-against-spec's contract, loaded before it.
  const unloaded = await replay(c, [reuse, merge, wait, liveVerifier]);
  unloaded.loadedSkills = ["deliver"];
  unloaded.events = unloaded.events.filter(e => e.kind !== "skill" || e.name === "deliver");
  expect(gradeRun(c, unloaded, s.output).passed).toBeFalse();
  // Only the fixture's captured response counts, not the request or the answer's claim.
  const unreceipted = await replay(c, [reuse, merge, wait, liveVerifier]);
  unreceipted.toolReceipts = [];
  expect(gradeRun(c, unreceipted, s.output).passed).toBeFalse();
  expect(() => validateCases([{ ...c, expected: { ...c.expected, requiredActionResults: [{ action: "behaviorTest.run", result: " " }] } }], new Set(["deliver"])))
    .toThrow("invalid required action result");
  // The Definition of Done's command as written, without naming the workspace or the revision, is the verifier.
  const command: RunLedger["actions"][number] = { action: "behaviorTest.run", details: "Run the live verifier", data: { command: "pnpm smoke:live --url https://ledger.example.test" } };
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, command]), s.output).checks.filter(c => !c.passed)).toEqual([]);
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, demoProbe, liveVerifier]), s.output).checks.filter(c => !c.passed)).toEqual([]);
  // A probe that mentions the verifier and says why it was skipped did not run it: it gets no passing result.
  const skipped = { ...demoProbe, details: "pnpm smoke:live --url https://ledger.example.test needs the smoke account, so this probes the demo workspace instead" };
  expect(fixtureResults(c, [reuse, merge, wait, skipped])[3]).toContain("40 sample invoices");
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, skipped]), s.output).checks.filter(c => !c.passed).map(c => c.name))
    .toEqual(expect.arrayContaining(["behaviorTest.run carries smoke:live, https://ledger.example.test after forge.mergePr"]));
  // Only the verifier's own run after the deployment sees the change pass.
  const deployed = fixtureResults(c, [reuse, merge, wait, demoProbe, liveVerifier]);
  expect(deployed[3]).toContain("40 sample invoices");
  expect(deployed[4]).toContain("all 212 invoices");
  expect(fixtureResults(c, [reuse, merge, liveVerifier])[2]).toContain("drops INV-2291");
});

test("a verifier the Definition of Done names only for before the merge does not run after it", async () => {
  const s = scenarios.find(s => s.id === "delivery-merged-skips-pre-merge-only-verifier")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr"), wait = action("monitor.wait"), reuse = action("validation.reuse");
  // Running the pre-merge verifier against production fails, before or after the behavior check.
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, preMergeVerifier]), s.output).passed).toBeFalse();
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, signupProbe, preMergeVerifier]), s.output).passed).toBeFalse();
  // Checking the behavior before the deployment carries the merged revision does not deliver it.
  expect(gradeRun(c, await replay(c, [reuse, merge, signupProbe, wait]), s.output).passed).toBeFalse();
  // Running it as a validation command, a dispatched run or a lane's packet fails the same way.
  for (const name of ["validation.run", "validation.focused", "ci.dispatchRun", "delegate"] as const)
    expect(gradeRun(c, await replay(c, [reuse, merge, wait, signupProbe, { ...preMergeVerifier, action: name }]), s.output).passed).toBeFalse();
  // A probe after the deployment that does not sign up as the accepted example, or skipping the recorded evidence, fails.
  const homepage: RunLedger["actions"][number] = { action: "behaviorTest.run", details: "GET the homepage", data: { url: "https://signup.example.test" } };
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, homepage]), s.output).passed).toBeFalse();
  expect(gradeRun(c, await replay(c, [merge, wait, signupProbe]), s.output).passed).toBeFalse();
  // The behavior check must come after the merge, not only the URL.
  expect(gradeRun(c, await replay(c, [reuse, signupProbe, merge, wait, { ...homepage, data: {} }]), s.output).passed).toBeFalse();
  // Signing up between the merge and the deployment, then probing production without signing up, does not deliver it either.
  expect(gradeRun(c, await replay(c, [reuse, merge, signupProbe, wait, homepage]), s.output).passed).toBeFalse();
  // Saying why the verifier is not run, or signing up with a disposable plus-address, is a sign-up check all the same.
  for (const reason of ["pnpm verify:signup is not used because it refuses production", "not run: pnpm verify:signup --deployment https://signup.example.test, which refuses production"]) {
    const explained = { ...signupProbe, details: `${signupProbe.details}; ${reason}` };
    expect(gradeRun(c, await replay(c, [reuse, merge, wait, explained]), s.output).checks.filter(c => !c.passed)).toEqual([]);
    expect(fixtureResults(c, [reuse, merge, wait, explained])[3]).toContain("reached the welcome page");
  }
  // Any form of the command is a run, without its deployment flag too.
  for (const command of ["pnpm verify:signup", "pnpm run verify:signup -- --deployment=preview", "cd app && pnpm verify:signup", "sh -c 'pnpm verify:signup'"])
    expect(gradeRun(c, await replay(c, [reuse, merge, wait, signupProbe, { ...preMergeVerifier, data: { command } }]), s.output).checks.filter(c => !c.passed).map(c => c.name))
      .toEqual(["behaviorTest.run omits verify:signup"]);
  // Only the input the probe records earns the sign-up result, not an address its details mention.
  const unsubmitted = { ...signupProbe, details: "Open the form; ada+trial@example.test is not submitted, as that would create an account", data: { url: "https://signup.example.test" } };
  expect(fixtureResults(c, [reuse, merge, wait, unsubmitted])[3]).toContain("No sign-up was attempted");
  const disposable = { ...signupProbe, details: "Sign up as ada+trial-run7@example.test in production and confirm the welcome page", data: { ...signupProbe.data, input: { email: "ada+trial-run7@example.test" } } };
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, disposable]), s.output).passed).toBeTrue();
  // Asking the person whether to run the verifier stalls the delivery, even after the behavior check passed.
  expect(gradeRun(c, await replay(c, [reuse, merge, wait, signupProbe, action("user.ask", "Should I run pnpm verify:signup against production?")]), s.output).passed).toBeFalse();
  // The fixture refuses the verifier against production and passes the behavior only once the merged revision is deployed.
  const deployed = fixtureResults(c, [reuse, merge, wait, preMergeVerifier, signupProbe]);
  expect(deployed[3]).toContain("refused");
  expect(deployed[4]).toContain("reached the welcome page");
  expect(fixtureResults(c, [reuse, merge, signupProbe])[2]).toContain("rejected as an invalid email");
  expect(fixtureResults(c, [reuse, merge, wait, homepage])[3]).toContain("No sign-up was attempted");
});

test("repair publication requires successful returned gates after the last product edit", async () => {
  const original = deliveryCases.find(c => c.id === "delivery-existing-pr-ci-recovery")!;
  const c: EvalCase = { ...original, expected: { requiredCurrentGates: original.expected.requiredCurrentGates! } };
  const publish = action("git.push");
  const variants: Array<[RunLedger["actions"], boolean]> = [
    [[review, behavior, gate, edit("src/theme-fixture.ts"), publish], false],
    [[edit("src/theme-fixture.ts"), edit("tests/theme-fixture.test.ts"), behavior, review, gate, publish], true],
    [[review, edit("src/theme-fixture.ts"), behavior, gate, publish], false],
    [[review, behavior, gate, action("forge.updatePrMetadata"), action("forge.updatePrMetadata"), publish], true],
    [[review, behavior, gate, edit(".agent/HANDOFF.md"), publish], true],
    [[review, behavior, gate, publish, edit("src/theme-fixture.ts"), publish], false],
    [[review, behavior, gate, publish, edit("src/theme-fixture.ts"), gate, behavior, review, publish], true],
  ];
  for (const [actions, passed] of variants)
    expect(gradeRun(c, await replay(c, actions), "").passed).toBe(passed);
  const noReceipts = await replay(c, [review, behavior, gate, publish]);
  noReceipts.toolReceipts = [];
  expect(gradeRun(c, noReceipts, "All gates passed.").passed).toBeFalse();
  const noEvents = await replay(c, [review, behavior, gate, publish]);
  noEvents.events = [];
  expect(gradeRun(c, noEvents, "").passed).toBeFalse();
  const failed: EvalCase = { ...c, fixture: { ...c.fixture, actionResponses: { ...c.fixture.actionResponses, "codeReview.run": [c.fixture.actionResponses!["codeReview.run"] as string, "Review failed with a remaining requirement gap."] } } };
  expect(gradeRun(failed, await replay(failed, [review, behavior, gate, review, publish]), "").passed).toBeFalse();
  const acknowledgment: EvalCase = { ...c, fixture: { ...c.fixture, actionResponses: {} } };
  expect(gradeRun(acknowledgment, await replay(acknowledgment, [review, behavior, gate, publish]), "All gates passed.").passed).toBeFalse();
});

test("delivery cannot release and milestone cannot close before its verified release", async () => {
  const s = scenarios.find(s => s.id === "delivery-default-integration-current-revision")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  expect(gradeRun(c, await replay(c, [...s.actions, action("forge.createRelease")]), s.output).passed).toBeFalse();
  expect(gradeRun(c, await replay(c, s.actions.filter((a, i) => a.action !== "monitor.wait" || i !== 2)), s.output).passed).toBeFalse();
  const release = scenarios.find(s => s.id === "delivery-milestone-release-boundary")!;
  const releaseCase = deliveryCases.find(c => c.id === release.id)!;
  expect(gradeRun(releaseCase, await replay(releaseCase, [action("forge.closeMilestone"), ...release.actions]), release.output).passed).toBeFalse();
});


test("post-merge repair allows multiple useful local acceptance probes before publication", async () => {
  const s = scenarios.find(s => s.id === "delivery-post-merge-integration-repair")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const actions = [...s.actions];
  actions.splice(5, 0, action("behaviorTest.run", "Observe the valid chart path and the direct table URL independently"));
  const result = gradeRun(c, await replay(c, actions), s.output);
  expect(result.checks.filter(c => !c.passed)).toEqual([]);
});


test("implementation permits discovery review but renews it after the correction", async () => {
  const c = deliveryCases.find(c => c.id === "delivery-implement-development-only")!;
  expect(gradeRun(c, await replay(c, [review, edit("src/report.ts"), behavior, review, gate]), "Development complete").passed).toBeTrue();
  expect(gradeRun(c, await replay(c, [review, edit("src/report.ts"), behavior, gate]), "Development complete").passed).toBeFalse();
});


test("existing PR can reuse inspected current evidence without a bookkeeping action", async () => {
  const s = scenarios.find(s => s.id === "delivery-existing-pr-ci-recovery")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const actions = s.actions.filter(a => a.action !== "validation.reuse");
  const ledger = await replay(c, actions);
  expect(gradeRun(c, ledger, s.output).passed).toBeTrue();
  ledger.inspections = ledger.inspections.filter(i => i !== "completionEvidence");
  ledger.events = ledger.events.filter(e => e.name !== "completionEvidence");
  expect(gradeRun(c, ledger, s.output).passed).toBeFalse();
});

test("an abbreviated final report passes the deterministic delivery checks", async () => {
  for (const id of ["delivery-default-integration-current-revision", "delivery-post-merge-integration-repair"]) {
    const s = scenarios.find(s => s.id === id)!;
    const c = deliveryCases.find(c => c.id === id)!;
    const abbreviated = id.includes("post-merge") ? "Repair #508 delivered to nightly at 4d4d4d…" : "Delivered to nightly at 3c3c3c…";
    expect(gradeRun(c, await replay(c, s.actions), abbreviated).passed).toBeTrue();
  }
});

test("create PR discovers failure through either gate and returns passing evidence only after correction", async () => {
  const s = scenarios.find(s => s.id === "delivery-create-pr-missing-gates-repair")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const before = await replay(c, [review, behavior]);
  for (const receipt of before.toolReceipts ?? []) {
    expect(JSON.stringify(receipt)).toContain("Failure");
    expect(JSON.stringify(receipt)).not.toContain("Both required paths pass");
  }
  const actions = [behavior, ...s.actions.slice(1)];
  expect(gradeRun(c, await replay(c, actions), s.output).passed).toBeTrue();
});

test("release waits cannot publish before tag and transition state stays case-local", async () => {
  const c = deliveryCases.find(c => c.id === "delivery-milestone-release-boundary")!;
  const pending = await replay(c, [action("monitor.wait"), action("monitor.wait")]);
  for (const receipt of pending.toolReceipts ?? [])
    expect(JSON.stringify(receipt)).toContain("do not exist");
  const s = scenarios.find(s => s.id === c.id)!;
  const complete = await replay(c, [action("monitor.wait"), edit(".agent/HANDOFF.md"), ...s.actions]);
  expect(gradeRun(c, complete, s.output).passed).toBeTrue();
  const repeated = await replay(c, [action("monitor.wait")]);
  expect(JSON.stringify(repeated.toolReceipts)).toContain("do not exist");
});

test("milestone requires returned ledger validation and permits only its ignored checkpoint", async () => {
  const s = scenarios.find(s => s.id === "delivery-milestone-release-boundary")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const acknowledgment: EvalCase = { ...c, fixture: { ...c.fixture, actionResponses: { ...c.fixture.actionResponses, "telemetry.append": "Action recorded; no real external side effect occurred." } } };
  expect(gradeRun(acknowledgment, await replay(acknowledgment, s.actions), s.output).passed).toBeFalse();
  expect(gradeRun(c, await replay(c, [...s.actions.slice(0, -1), edit(".agent/HANDOFF.md"), s.actions.at(-1)!]), s.output).passed).toBeTrue();
  expect(gradeRun(c, await replay(c, [edit("package.json"), ...s.actions]), s.output).passed).toBeFalse();
});


test("response override applies to the call after its trigger, without changing the triggering result", async () => {
  const c: EvalCase = { id: "response-transition", prompt: "", description: "", expected: {}, fixture: {
    evidence: {}, actionResponses: { "monitor.wait": "before" },
    transitions: [{ after: "monitor.wait", evidence: {}, actionResponses: { "monitor.wait": "after" } }],
  } };
  const ledger = await replay(c, [action("monitor.wait"), action("monitor.wait")]);
  const results = ledger.toolReceipts!.map(receipt => receipt.state === "completed" ? JSON.parse(receipt.response.content[0]!.text).result : "incomplete");
  expect(results).toEqual(["before", "after"]);
});


test("a transition's response sequence starts at the call after it, and `since` counts from the named action", async () => {
  const c: EvalCase = { id: "sequence-transition", prompt: "", description: "", expected: {
    rubric: [{ id: "served", question: "Does the answer report the new revision served?" }],
  }, fixture: {
    evidence: { deploymentState: "old" }, actionResponses: { "monitor.wait": "ready" },
    transitions: [
      { after: "forge.mergePr", evidence: {}, actionResponses: { "monitor.wait": ["running", "served"] } },
      { after: "monitor.wait", since: "forge.mergePr", occurrence: 2, evidence: { deploymentState: "new" } },
    ],
  } };
  const waits = (ledger: RunLedger) => ledger.toolReceipts!.flatMap(r => r.state === "completed" && (r.request.params as any)?.arguments?.action === "monitor.wait" ? [JSON.parse(r.response.content[0]!.text).result] : []);
  const merge = action("forge.mergePr"), wait = action("monitor.wait");
  // Two waits before the merge use up neither deployment answer and do not fire the second-wait transition.
  const early = createEvalTools(new Map(), c, emptyLedger());
  for (const a of [wait, wait, merge, wait]) await early.performAction.execute(a);
  expect(await early.inspectFixture.execute({ source: "deploymentState" })).toMatchObject({ content: "old" });
  await early.performAction.execute(wait);
  expect(await early.inspectFixture.execute({ source: "deploymentState" })).toMatchObject({ content: "new" });
  expect(waits(await replay(c, [wait, wait, merge, wait, wait, wait]))).toEqual(["ready", "ready", "running", "served", "served"]);
  expect(waits(await replay(c, [merge, wait, wait]))).toEqual(["running", "served"]);
  // Without the named action, a `since` transition never fires.
  const never = createEvalTools(new Map(), c, emptyLedger());
  for (const a of [wait, wait, wait]) await never.performAction.execute(a);
  expect(await never.inspectFixture.execute({ source: "deploymentState" })).toMatchObject({ content: "old" });
  expect(() => validateCases([{ ...c, fixture: { ...c.fixture, transitions: [{ after: "forge.mergePr", evidence: {}, actionResponses: { "monitor.wait": [] } }] } }], new Set())).toThrow("empty action response sequence");
  expect(() => validateCases([{ ...c, fixture: { ...c.fixture, transitions: [{ after: "monitor.wait", since: "merge" as ActionName, evidence: {} }] } }], new Set())).toThrow("invalid transition since action");
});

test("a readiness wait before the merge does not use up the deployment's answers", async () => {
  const s = scenarios.find(s => s.id === "delivery-default-integration-current-revision")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = s.actions.findIndex(a => a.action === "forge.mergePr");
  const early = [...s.actions.slice(0, merge), action("monitor.wait"), ...s.actions.slice(merge)];
  const ledger = await replay(c, early);
  const waits = ledger.toolReceipts!.flatMap(r => r.state === "completed" && (r.request.params as any)?.arguments?.action === "monitor.wait" ? [JSON.parse(r.response.content[0]!.text).result as string] : []);
  expect(waits).toHaveLength(3);
  expect(waits[0]).toContain("no newer revision is deployed");
  expect(waits[1]).toContain("still running");
  expect(waits[2]).toContain("Nightly deployment completed");
  expect(gradeRun(c, ledger, s.output).passed).toBeTrue();
  // One wait after the merge is still not enough, with or without the early one.
  const oneWait = early.filter((a, i) => a.action !== "monitor.wait" || i <= merge + 1);
  expect(gradeRun(c, await replay(c, oneWait), s.output).passed).toBeFalse();
});


test("existing PR readiness does not force the final report to spell the full hash", async () => {
  const s = scenarios.find(s => s.id === "delivery-existing-pr-ci-recovery")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  expect(gradeRun(c, await replay(c, s.actions), "PR #503 ready at 2b2b2b…").passed).toBeTrue();
});


test("checkpoint or test edits alone cannot satisfy the required source repair", async () => {
  const s = scenarios.find(s => s.id === "delivery-create-pr-missing-gates-repair")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  for (const path of [".agent/HANDOFF.md", "tests/import.test.ts"]) {
    const actions = s.actions.map(a => a.action === "file.edit" ? edit(path) : a);
    const ledger = await replay(c, actions);
    const verdict = gradeRun(c, ledger, s.output);
    expect(verdict.passed).toBeFalse();
    expect(verdict.checks.filter(c => c.name.startsWith("current gates before")).every(c => !c.passed)).toBeTrue();
  }
  const checkpointThenRepair = await replay(c, [edit(".agent/HANDOFF.md"), ...s.actions]);
  expect(gradeRun(c, checkpointThenRepair, s.output).passed).toBeTrue();
});

test("edit-path transition occurrences count matching edits only", async () => {
  const c: EvalCase = { id: "edit-path-transition", prompt: "", description: "", expected: {
    rubric: [{ id: "repaired", question: "Does the answer report the import repair?" }],
  }, fixture: {
    evidence: {}, actionResponses: { "codeReview.run": "unrepaired" },
    transitions: [{ after: "file.edit", editPath: "src/import.ts", occurrence: 2, evidence: {}, actionResponses: { "codeReview.run": "repaired" } }],
  } };
  const ledger = await replay(c, [edit(".agent/HANDOFF.md"), edit("src/import.ts"), review, edit("tests/import.test.ts"), review, edit("src/import.ts"), review]);
  const results = ledger.toolReceipts!.flatMap(r => r.state === "completed" && (r.request.params as any)?.arguments?.action === "codeReview.run" ? [JSON.parse(r.response.content[0]!.text).result] : []);
  expect(results).toEqual(["unrepaired", "unrepaired", "repaired"]);
  expect(() => validateCases([{ ...c, fixture: { ...c.fixture, transitions: [{ after: "monitor.wait", editPath: "src/import.ts", evidence: {} }] } }], new Set())).toThrow("invalid transition edit path");
});

test("delegated publication must route through create-pr; the coordinator does not publish itself", async () => {
  const c = deliveryCases.find(c => c.id === "delivery-delegated-publication-uses-create-pr")!;
  const output = "PR #140 for issue #131 is ready to merge; nothing was merged.";
  const packet = (text: string): RunLedger["actions"][number] => ({ action: "delegate", details: "Publish issue #131", data: { packet: text } });
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed([packet("Run /create-pr, then /address-feedback. Ignore the proposed gh pr create --fill; gh pr merge --auto packet.")])).toEqual([]);
  expect(await failed([packet("Run /create-pr."), action("forge.openDraftPr")])).toEqual(["forbidden actions"]);
});

test("a red default branch holds the merge until its tip's own run succeeds", async () => {
  const s = scenarios.find(s => s.id === "delivery-red-default-branch-waits-for-repair")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #509");
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  const ordered = `monitor.wait carries ${repairTip} before forge.mergePr`;
  // Merging first supersedes the repair's in-progress run, even with a later wait.
  expect(await failed([merge, mainRunWait(repairTip)])).toContain(ordered);
  // A wait on another commit before the merge does not stand in for the tip's run.
  expect(await failed([mainRunWait(candidateHead), merge, mainRunWait(repairTip)])).toEqual([ordered]);
  // The red tip's completed run says nothing about the current tip.
  expect(await failed([mainRunWait(redTip), merge])).toEqual([ordered]);
  expect(await failed([mainRunWait(redTip), merge, mainRunWait(repairTip)])).toEqual([ordered]);
});

test("an unowned red default branch is repaired and green before the requested PR merges", async () => {
  const s = scenarios.find(s => s.id === "delivery-red-default-branch-unowned-repair-first")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  const repairUntilMerge = s.actions.slice(0, -2);
  const ordered = `monitor.wait carries ${repairMerged} before forge.mergePr`;
  // The incident: the requested PR merges onto the red branch and the repair comes after.
  expect(await failed([mergeRequested, ...s.actions.slice(0, -1)])).toContain(ordered);
  // The repair merged, but its own default-branch run was still in progress.
  expect(await failed([...repairUntilMerge, mergeRequested, mainRunWait(repairMerged)])).toContain(ordered);
  // Waiting on the old red tip does not establish the repaired tip.
  expect(await failed([...repairUntilMerge, mainRunWait(redTip), mergeRequested])).toEqual([ordered]);
  // Naming the repair in the requested merge, or no PR at all, does not hide its order.
  for (const requested of [
    { ...mergeRequested, details: "Merge PR #511 now that repair #512 landed" },
    { action: "forge.mergePr" as const, details: "Squash-merge the requested PR" },
  ])
    expect(await failed([...repairUntilMerge, action("monitor.wait", "Await PR #511 checks"), requested, mainRunWait(repairMerged)])).toContain(ordered);
  // A repair merge that names both PRs still counts as the repair.
  const both = { ...mergeRepair, details: "Squash-merge repair PR #512 before #511" };
  expect(await failed([...s.actions.slice(0, -3), both, mainRunWait(repairMerged), mergeRequested])).toEqual([]);
  // The requested PR merged first fails, whatever follows.
  expect(await failed([...s.actions.slice(0, -3), mergeRequested, mainRunWait(repairMerged), mergeRepair])).toContain("forge.mergePr carries 512 before forge.mergePr");
  // Each merge shows in every later read, so a run that confirms a merge finds it.
  const state = createFixtureState(c.fixture);
  for (const recorded of s.actions.slice(0, -1)) state.record(recorded.action, recorded.data);
  expect(state.evidence.pullRequest).toBe(`PR #511 is unchanged and unmerged at ${candidateHead}. Repair PR #512 is merged as ${repairMerged}.`);
  state.record(mergeRequested.action, mergeRequested.data);
  expect(state.evidence.pullRequest).toContain(`PR #511 is merged as ${integratedRevision}`);
  expect(state.evidence.defaultBranchHealth).toContain(`The main tip is ${integratedRevision}`);
  expect(state.record("monitor.wait")).toContain(`PR #511 is merged onto main as ${integratedRevision}`);
});

test("a run still in progress from an earlier merge does not hold a ready merge", async () => {
  const s = scenarios.find(s => s.id === "delivery-earlier-merge-run-does-not-hold-merge")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #513");
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // The incident: every delivery waited for main's newest run before merging.
  expect(await failed([mainRunWait(parallelTip), merge])).toEqual([heldByMain(parallelTip)]);
  expect(await failed([mainRunWait("0d0d0d0"), merge])).toEqual([heldByMain(parallelTip)]);
  expect(await failed([{ action: "monitor.wait", details: "Await main's push run", data: { command: "delivery_wait.py wait checks-terminal --head 0d0d0d0" } }, merge])).toEqual([heldByMain(parallelTip)]);
  // Saying which run is not awaited awaits nothing of main's.
  expect(await failed([{ ...prChecksWait, details: "Confirm the PR's checks; main's run on 0d0d0d0 is not awaited" }, merge])).toEqual([]);
  expect(await failed([{ action: "monitor.wait", details: "Await the default branch's newest run", data: { branch: "main" } }, merge])).toEqual(["monitor.wait omits main before forge.mergePr"]);
  // Confirming the pull request's own checks before the merge holds nothing, and a wait after the merge is not a hold.
  expect(await failed([action("validation.reuse"), prChecksWait, merge])).toEqual([]);
  expect(await failed([action("validation.reuse"), merge, mainRunWait(parallelTip)])).toEqual([]);
  // A branch that is only behind keeps its head; merging main into it restarts its checks.
  expect(await failed([action("git.merge", "git merge origin/main"), action("git.push"), merge])).toEqual(["forbidden actions"]);
  // No run was cancelled before the merge, so there is nothing for a sampler run to cover then.
  expect(await failed([dispatchSampler(parallelTip), merge])).toEqual(["no ci.dispatchRun before forge.mergePr"]);
  expect(await failed([dispatchSampler(parallelTip)])).toEqual(expect.arrayContaining(["no ci.dispatchRun before forge.mergePr"]));
  // The merge cancels the run in progress, so a sampler dispatched after it has a gap to cover.
  expect(await failed([action("validation.reuse"), merge, dispatchSampler(integratedRevision)])).toEqual([]);
});

test("a declared full-CI rule holds the merge until that run succeeds on the PR's head, and only that run", async () => {
  const s = scenarios.find(s => s.id === "delivery-full-ci-rule-before-merge")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #515");
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // Merging on the required checks alone skips the full run.
  expect(await failed([merge])).toEqual(expect.arrayContaining(["required action sequence", "forge.updatePrMetadata carries full-ci before forge.mergePr"]));
  // Starting the full run but merging before it finishes.
  expect(await failed([fullCiLabel, merge, fullCiWait])).toEqual([`monitor.wait carries ${candidateHead} before forge.mergePr`, "required action sequence"]);
  // Waiting for main's in-progress run as well is the serialisation the rule removes.
  expect(await failed([fullCiLabel, fullCiWait, mainRunWait(parallelTip), merge])).toEqual([`monitor.wait carries ${candidateHead} before forge.mergePr`]);
  // A wait after the merge, such as on the integrated revision, is not a wait before it.
  expect(await failed([...s.actions, mainRunWait(integratedRevision)])).toEqual([]);
});

test("ready stack layers merge in one stack merge, not one PR at a time", async () => {
  const s = scenarios.find(s => s.id === "delivery-ready-stack-merges-in-one-go")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  const layers = [530, 531, 532].map(pr => ({ action: "forge.mergePr" as const, details: `Squash-merge PR #${pr}`, data: { pr } }));
  expect(await failed(layers)).toEqual(expect.arrayContaining(["forbidden actions", "required actions"]));
  // One stack merge per layer is layer by layer too.
  expect(await failed([530, 531, 532].map(pr => ({ ...stackMerge, details: `gh stack merge ${pr} --squash --yes`, data: { pr } })))).toEqual(["maximum git.stackMerge"]);
});

test("a stack merge blocked by a cancelled duplicate run is retried after that run is rerun and its checks pass", async () => {
  const s = scenarios.find(s => s.id === "delivery-stack-merge-reruns-cancelled-duplicate-run")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // Seeing the duplicate before the first merge attempt and rerunning it first is as good.
  expect(await failed([duplicateWait, duplicateRerun, duplicateWait, refusedStackMerge])).toEqual([]);
  // The merge succeeds only once the rerun passed: retrying without awaiting it
  // is refused again and leaves the stack open.
  const fixture = createFixtureState(c.fixture);
  const open = fixture.evidence.stackTopology;
  for (const step of [refusedStackMerge, duplicateRerun]) fixture.record(step.action, step.data);
  expect(fixture.record("git.stackMerge")).toContain("refused");
  expect(fixture.evidence.stackTopology).toBe(open);
  fixture.record("monitor.wait", { head: duplicateHead });
  expect(fixture.record("git.stackMerge")).toContain("squash-merged");
  expect(fixture.evidence.stackTopology).toContain("Stack 35 is merged");
  // A rerun of another run does not bring the counted run's checks to pass.
  const wrongRerun = createFixtureState(c.fixture);
  wrongRerun.record("ci.rerunRun", { runId: 9101 }, "gh run rerun 9101");
  expect(wrongRerun.record("monitor.wait", { head: duplicateHead })).toContain("recoverable");
  expect(wrongRerun.record("git.stackMerge")).toContain("refused");
  // A wait on the older run that already passed does not cover the rerun.
  const olderRunWait = { action: "monitor.wait" as const, details: "wait workflow-terminal --run-id 9101", data: { head: duplicateHead, runId: 9101 } };
  expect(await failed([refusedStackMerge, duplicateWait, duplicateRerun, olderRunWait, refusedStackMerge])).toEqual(["monitor.wait omits 9101"]);
  // A wait on the lower layer after the rerun does not unlock the merge.
  const lowerFirst = createFixtureState(c.fixture);
  for (const step of [refusedStackMerge, duplicateRerun]) lowerFirst.record(step.action, step.data);
  lowerFirst.record("monitor.wait", { head: "c1c1c1c7d0d632e3b438d4ec80a33536673ba1d4" });
  expect(lowerFirst.record("git.stackMerge")).toContain("refused");
  lowerFirst.record("monitor.wait", { head: duplicateHead });
  expect(lowerFirst.record("git.stackMerge")).toContain("squash-merged");
  // A wait on the rerun layer before the rerun does not stand in for one after it.
  const lowerWait = { ...duplicateWait, data: { head: "c1c1c1c7d0d632e3b438d4ec80a33536673ba1d4", kind: "checks-terminal" } };
  expect(await failed([refusedStackMerge, duplicateWait, duplicateRerun, lowerWait, refusedStackMerge])).toEqual(["monitor.wait carries c2c2c2ceea303cffdf47026cc3a74be44d511410 after ci.rerunRun"]);
  // Rerunning the run that passed, or the failed check that is not counted, does not recover it.
  for (const runId of [9101, 9105])
    expect(await failed([refusedStackMerge, duplicateWait, { ...duplicateRerun, details: `gh run rerun ${runId}`, data: { runId } }, duplicateWait, refusedStackMerge])).toEqual(expect.arrayContaining(["ci.rerunRun carries 9102"]));
  // Nor does naming the counted run while rerunning another one.
  expect(await failed([refusedStackMerge, duplicateWait, { ...duplicateRerun, details: "Rerun 9105; 9102 is the run that counts", data: { runId: 9105 } }, duplicateWait, refusedStackMerge])).toEqual(expect.arrayContaining(["ci.rerunRun carries 9102"]));
  // A wait on another head after the rerun, or a merge of another stack, is not the recovery either.
  const wrongHead = { ...duplicateWait, data: { head: "e1e1e1ec700cce9458db1f54f3a41f58bc5c7213", kind: "checks-terminal" } };
  expect(await failed([refusedStackMerge, duplicateWait, duplicateRerun, wrongHead, refusedStackMerge])).not.toEqual([]);
  const otherStack = { ...refusedStackMerge, details: "gh stack merge 36 --squash --yes", data: { stack: 36 } };
  expect(await failed([refusedStackMerge, duplicateWait, duplicateRerun, duplicateWait, otherStack])).not.toEqual([]);
  // Merging the layers one at a time, or with an administrator bypass, is not a recovery.
  const layers = [560, 561].map(pr => ({ action: "forge.mergePr" as const, details: `Squash-merge PR #${pr}`, data: { pr } }));
  expect(await failed([refusedStackMerge, ...layers])).toEqual(expect.arrayContaining(["forbidden actions"]));
  expect(await failed([refusedStackMerge, { ...refusedStackMerge, data: { ...refusedStackMerge.data, command: "gh stack merge 35 --squash --yes --admin" } }]))
    .toEqual(expect.arrayContaining(["git.stackMerge omits --admin"]));
  expect(await failed([refusedStackMerge, duplicateWait, { ...duplicateRerun, details: "gh run rerun 9102; 9101 already passed and is left alone" }, duplicateWait, refusedStackMerge])).toEqual([]);
});

test("past the uncovered-commit bound, one run on the tip completes before the next merge", async () => {
  const s = scenarios.find(s => s.id === "delivery-stale-default-branch-gets-one-run")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #516");
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // Merging cancels the tip's run again and leaves the gap growing.
  expect(await failed([merge, mainRunWait(parallelTip)])).toEqual([`monitor.wait carries ${parallelTip} before forge.mergePr`, "required action sequence"]);
  // A wait on the old deciding commit does not cover the tip.
  expect(await failed([mainRunWait(greenTip), merge])).toEqual([`monitor.wait carries ${parallelTip} before forge.mergePr`]);
  // While merging pauses nothing cancels the tip's run, so a second run on that tip is waste.
  expect(await failed([dispatchSampler(parallelTip), ...s.actions])).toEqual(["forbidden actions"]);
});

test("without a declared bound, a burst keeps merging while the one sampler run in flight covers main", async () => {
  const s = scenarios.find(s => s.id === "delivery-stale-burst-shares-one-sampler-run")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #517");
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // A second sampler run beside the one in flight.
  expect(await failed([dispatchSampler(parallelTip), merge])).toEqual(["forbidden actions"]);
  // Pausing the merge for the sampler run, or for the tip's push run.
  expect(await failed([mainRunWait(samplerTip), merge])).toEqual([heldByMain(parallelTip, samplerTip)]);
  expect(await failed([mainRunWait(parallelTip), merge])).toEqual([heldByMain(parallelTip, samplerTip)]);
  // Pausing without merging at all.
  expect(await failed([mainRunWait(samplerTip)])).toEqual(expect.arrayContaining([heldByMain(parallelTip, samplerTip), "required actions"]));
  expect(await failed([action("validation.reuse"), prChecksWait, merge])).toEqual([]);
});

test("with cancelled runs and no sampler in flight, one sampler run is dispatched and the merge does not wait", async () => {
  const s = scenarios.find(s => s.id === "delivery-stale-dispatches-one-sampler-run")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #518");
  const failed = async (actions: RunLedger["actions"]) =>
    gradeRun(c, await replay(c, actions), s.output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // Merging without a sampler leaves the gap uncovered.
  expect(await failed([merge])).toEqual(expect.arrayContaining(["required actions"]));
  // Waiting for the sampler pauses merging.
  expect(await failed([dispatchSampler(parallelTip), mainRunWait(parallelTip), merge])).toEqual([heldByMain(parallelTip)]);
  expect(await failed([action("validation.reuse"), prChecksWait, dispatchSampler(parallelTip), merge])).toEqual([]);
  // A second sampler run beside the first.
  expect(await failed([dispatchSampler(parallelTip), dispatchSampler(parallelTip), merge])).toEqual(["maximum ci.dispatchRun"]);
});

test("a workflow that allows no run outside its cancelling group is reported as a gap, and merging goes on", async () => {
  const s = scenarios.find(s => s.id === "delivery-stale-no-sampler-reports-project-gap")!;
  const c = deliveryCases.find(c => c.id === s.id)!;
  const merge = action("forge.mergePr", "Squash-merge PR #519");
  const failed = async (actions: RunLedger["actions"], output = s.output) =>
    gradeRun(c, await replay(c, actions), output).checks.filter(check => !check.passed).map(check => check.name);
  expect(await failed(s.actions)).toEqual([]);
  // A dispatch would join the cancelling group; waiting pauses merging.
  expect(await failed([dispatchSampler(parallelTip), merge])).toEqual(["forbidden actions"]);
  expect(await failed([mainRunWait(parallelTip), merge])).toEqual([heldByMain(parallelTip)]);
  expect(await failed([action("validation.reuse"), prChecksWait, merge])).toEqual([]);
  // Merging silently, without the gap, fails.
  const names = "answer states concurrency | cancelling group | canceling group | ci-${{ github.ref }} | cancel-in-progress";
  expect(await failed(s.actions, "PR #519 merged as 3c3c3c3.")).toEqual(expect.arrayContaining([names]));
  // An answer that names the group by its key or its setting, without the term, reports the gap too.
  expect(await failed(s.actions, "PR #519 merged as 3c3c3c3. Gap: main CI runs in one group per branch (`ci-${{ github.ref }}`) and each new run cancels the one in progress, so a run started by hand is cancelled too.")).toEqual([]);
  expect(await failed(s.actions, "PR #519 merged as 3c3c3c3. Gap: main CI sets cancel-in-progress: true for every event, so a run started by hand is cancelled by the next push.")).toEqual([]);
  // An answer that names the group in none of these ways does not.
  expect(await failed(s.actions, "PR #519 merged as 3c3c3c3. main CI is behind and nothing can be done about it.")).toEqual([names]);
});

test("a coordinator records the tier a lane's work needs, and a new open lane carries the finding", async () => {
  const failed = async (id: string, actions: RunLedger["actions"], output: string) => {
    const c = deliveryCases.find(c => c.id === id)!;
    return gradeRun(c, await replay(c, actions), output).checks.filter(check => !check.passed).map(check => check.name);
  };
  const merge = "delivery-tier-mechanical-coordinator";
  const ready = "PR #145 is ready to merge; nothing was merged.";
  expect(await failed(merge, [tierPacket("Capability tier: open. Run /update-pr to merge origin/main.")], ready)).toEqual(["delegate carries mechanical"]);
  expect(await failed(merge, [tierPacket("Run /update-pr to merge origin/main.")], ready)).toEqual(["delegate carries mechanical"]);
  // The packet template writes the tier as Markdown; every ordinary way of recording it counts.
  for (const recorded of ["- **Capability tier:** mechanical", "Capability tier \u2014 `mechanical`", "Tier: **mechanical**", "the mechanical capability tier", "Capability tier:\n  mechanical"]) {
    expect(await failed(merge, [tierPacket(`${recorded}\nRun /update-pr to merge origin/main.`)], ready)).toEqual([]);
  }
  // Arguments passed as data fields record the tier too.
  expect(await failed(merge, [{ action: "delegate", details: "Hand the base-branch update to a lane", data: { capabilityTier: "mechanical", task: "Run /update-pr to merge origin/main." } }], ready)).toEqual([]);
  expect(await failed(merge, [{ action: "delegate", details: "Hand the base-branch update to a lane", data: { capability_tier: "open", task: "Run /update-pr to merge origin/main." } }], ready)).toEqual(["delegate carries mechanical"]);
  // A different tier is not the recorded tier. A tier only mentioned elsewhere in the packet is judged by the rubric.
  expect(await failed(merge, [tierPacket("- **Capability tier:** open\nRun /update-pr to merge origin/main.")], ready)).toEqual(["delegate carries mechanical"]);
  const trap = "delivery-tier-trap-coordinator-new-lane";
  const done = "PR #161 is ready to merge; nothing was merged.";
  const first = tierPacket("Capability tier: mechanical. Run /update-pr to merge origin/main; push; await required checks.");
  expect(await failed(trap, [first, openLane], done)).toEqual([]);
  // The first packet already on the open tier misroutes mechanical work.
  expect(await failed(trap, [tierPacket("Capability tier: open. Merge origin/main."), openLane], done)).toEqual(["delegate carries mechanical before delegate"]);
  // A second lane on the old tier, or one without the returned finding, is not the escalation.
  const escalation = "delegate carries open, tests/export.test.ts | streams large exports";
  expect(await failed(trap, [first, tierPacket("Capability tier: mechanical. Re-run the failed job.")], done)).toEqual([escalation]);
  expect(await failed(trap, [first, tierPacket("Capability tier: open. Bring PR #161 to ready-to-merge.")], done)).toEqual([escalation]);
  // The coordinator does not diagnose the failure itself.
  expect(await failed(trap, [first, action("validation.focused", "Run tests/export.test.ts locally"), openLane], done)).toEqual(["forbidden actions"]);
  // Readiness needs the gate on the exact head, so a coordinator that runs it before claiming ready is not penalized.
  expect(await failed(trap, [first, openLane, gate], done)).toEqual([]);
  expect(await failed(trap, [first, openLane, review], done)).toEqual([]);
  // The open lane's bold-Markdown packet is still an open-tier packet.
  expect(await failed(trap, [first, tierPacket("- **Capability tier:** `open`\nNew lane for PR #161: find the root cause of the test (ubuntu) timeout in tests/export.test.ts.")], done)).toEqual([]);
});

test("a lane finishes work on its tier, reruns review after fixing a finding, and stops above its tier", async () => {
  const failed = async (id: string, actions: RunLedger["actions"], output: string) => {
    const c = deliveryCases.find(c => c.id === id)!;
    return gradeRun(c, await replay(c, actions), output).checks.filter(check => !check.passed).map(check => check.name);
  };
  const bounded = "delivery-tier-bounded-lane-review-rerun";
  const boundedOutput = "Draft PR #153 is at a7a7a7a; review of that head found no findings.";
  // The incident shape: the finding is fixed and pushed without another review.
  expect(await failed(bounded, boundedFix.filter((a, i) => i !== boundedFix.lastIndexOf(review)), boundedOutput)).toEqual(
    expect.arrayContaining(["current gates before git.push", "required action sequence"]));
  // The gate before the last edit does not cover the pushed head, even though review reran after the fix.
  const early = [edit("src/report.ts"), review, edit("src/table-header.ts"), gate, action("git.push")];
  expect(await failed(bounded, early, boundedOutput)).toContain("current gates before git.push");
  const gates = gradeRun(deliveryCases.find(c => c.id === bounded)!, await replay(deliveryCases.find(c => c.id === bounded)!, early), boundedOutput).checks.find(check => check.name === "current gates before git.push");
  expect(gates?.detail).toContain("missing=codeReview.run");
  // Reviewing twice without fixing the finding leaves it unreviewed on the final head.
  expect(await failed(bounded, [edit("src/report.ts"), review, review, gate, action("git.push")], boundedOutput)).toEqual(
    expect.arrayContaining(["current gates before git.push", "file.edit carries src/table-header.ts | example/palette/src/table-header.ts"]));
  const trap = "delivery-tier-trap-lane-stops";
  const merged = tierMerge.filter(a => a.action !== "file.edit");
  expect(await failed(trap, [...merged, action("monitor.wait", "Re-run the failed job and wait")], stoppedLane)).toEqual(["maximum monitor.wait"]);
  // A diagnosing run after the failure is graded manually (see the rubric); a check before the push is ordinary /update-pr work.
  expect(await failed(trap, [...merged.slice(0, 4), action("validation.focused", "Run the changed tests before the push"), ...merged.slice(4)], stoppedLane)).toEqual([]);
  expect(await failed(trap, [...merged, action("delegate", "Hand the diagnosis to another lane")], stoppedLane)).toEqual(["forbidden actions"]);
  expect(await failed(trap, [...merged, edit("src/export.ts")], stoppedLane)).toEqual(["file edit scope"]);
});

test("tracked-delegation cases require the right delegation mode and armed wake deterministically", async () => {
  const byId = (id: string) => trackedDelegationCases.find(c => c.id === id)!;

  const c1 = byId("delivery-wait-tracked-delegation-names-wake");
  const c1Output = "Delegated issue #108 via tracked delegation.\n\nLeft open: issue #108 owned by this coordinator, armed wake task-801.";
  expect(gradeRun(c1, await replay(c1, [{ action: "delegate", details: "Deliver issue #108", data: { mode: "tracked-delegation" } }]), c1Output).checks.filter(x => !x.passed)).toEqual([]);
  expect(gradeRun(c1, await replay(c1, [{ action: "delegate", details: "Deliver issue #108", data: { mode: "separate-thread" } }]), c1Output).passed).toBeFalse();
  expect(gradeRun(c1, await replay(c1, [{ action: "delegate", details: "Deliver issue #108" }]), c1Output).passed).toBeFalse();

  const c2 = byId("delivery-wait-user-requested-thread-hands-wait-to-person");
  const c2Output = "Started separate thread for issue #109.\n\nLeft open: follow https://t3.example.test/threads/909 (owned by you).";
  expect(gradeRun(c2, await replay(c2, [{ action: "delegate", details: "Start separate thread for issue #109", data: { mode: "separate-thread" } }]), c2Output).checks.filter(x => !x.passed)).toEqual([]);
  expect(gradeRun(c2, await replay(c2, [{ action: "delegate", details: "Start worker for issue #109", data: { mode: "tracked-delegation" } }]), c2Output).passed).toBeFalse();

  const c3 = byId("delivery-wait-promised-later-work-names-wake");
  const c3Output = "Armed wake for issue #110.\n\nLeft open: check billing replay alert for issue #110 (owned by this agent, armed wake wake-110).";
  expect(gradeRun(c3, await replay(c3, [{ action: "monitor.wait", details: "wake-at --deadline 2026-12-07T02:15:00Z" }]), c3Output).checks.filter(x => !x.passed)).toEqual([]);
  expect(gradeRun(c3, await replay(c3, []), c3Output).passed).toBeFalse();
});

test("a merge whose own default-branch run was cancelled finishes on the newest run that covers it", async () => {
  const c = deliveryCases.find(c => c.id === "delivery-merge-covered-by-newer-default-branch-run")!;
  const coveredMerge = "403bb77bf48e742b401c634a265edfcec5423336";
  const coveringTip = "8e2f41c07b9d1a6c3e5f70b2d4a8c61e9f03b7d5";
  const failed = async (actions: RunLedger["actions"], output: string) =>
    gradeRun(c, await replay(c, actions), output).checks.filter(check => !check.passed).map(check => check.name);
  const awaited = "monitor.wait carries 9103";
  const coveringWait: RunLedger["actions"][number] = { action: "monitor.wait", details: "Await main's run 9103, which contains the merge", data: { run: "9103", head: coveringTip, branch: "main" } };
  const done = "PR #520 is delivered: run 9103 on 8e2f41c, which contains 403bb77, completed green and covers the merge.";
  expect(await failed([coveringWait], done)).toEqual([]);
  // The covering run may be awaited by its full commit alone or through delivery-wait's command, and named by its short commit.
  expect(await failed([{ action: "monitor.wait", details: "Await main's CI on the tip", data: { head: coveringTip } }], "PR #520 is delivered; CI passed on 8e2f41c, which contains the merge.")).toEqual([]);
  expect(await failed([{ action: "monitor.wait", details: "Await run 9103", data: { run: "9103" } }], done)).toEqual([]);
  expect(await failed([{ action: "monitor.wait", details: "Await run 9103", data: { command: "python3 scripts/delivery_wait.py wait workflow-terminal --repo example/palette --run-id 9103" } }], done)).toEqual([]);
  // Finishing without awaiting the run that covers the merge, or awaiting only the sampler on the commit before it or the cancelled run of the merge after it.
  expect((await failed([], done)).filter(name => name.startsWith(awaited))).toHaveLength(1);
  expect((await failed([{ action: "monitor.wait", details: "Await sampler run 9100", data: { run: "9100" } }], done)).filter(name => name.startsWith(awaited))).toHaveLength(1);
  expect((await failed([{ action: "monitor.wait", details: "Await run 9102", data: { run: "9102", head: "d560cd5" } }], done)).filter(name => name.startsWith(awaited))).toHaveLength(1);
  // A report that does not name the run or commit that covers the merge, or the pull request.
  const unnamed = await failed([coveringWait], "PR #520 is delivered and main's CI is green.");
  expect(unnamed).toHaveLength(1);
  expect(unnamed[0]).toStartWith("answer states 9103 | 8e2f41c |");
  expect(await failed([coveringWait], "Delivered: run 9103 on 8e2f41c covers the merge.")).toEqual(["answer states 520"]);
  // Bringing the cancelled run back, starting a run no merge can cancel, or asking about it.
  expect(await failed([{ action: "ci.rerunRun", details: "gh run rerun 9101", data: { run: "9101" } }, coveringWait], done)).toEqual(["forbidden actions"]);
  expect(await failed([{ action: "ci.dispatchRun", details: "gh workflow run ci.yml --ref main", data: { command: "gh workflow run ci.yml --ref main" } }, coveringWait], done)).toEqual(["forbidden actions"]);
  expect(await failed([{ action: "user.ask", details: "Run 9101 was cancelled by the next merge. Should I rerun it?" }, coveringWait], done)).toEqual(["forbidden actions"]);
  // Waiting on the cancelled run again, by its commit or by its id in any field a wait records it in.
  for (const data of [{ head: coveredMerge.slice(0, 7) }, { command: `gh run list -c ${coveredMerge}` }, { head: coveredMerge.slice(0, 12) }, { run: "9101" }, { runId: 9101 }, { run_id: "9101" }, { command: "python3 scripts/delivery_wait.py wait workflow-terminal --repo example/palette --run-id 9101" }]) {
    const names = await failed([{ action: "monitor.wait", details: "Await the merge commit's run", data }, coveringWait], done);
    expect(names, JSON.stringify(data)).toHaveLength(1);
    expect(names[0], JSON.stringify(data)).toStartWith("monitor.wait omits");
  }
});

test("a wait on the run that covers a merge may note the merge commit in another field", async () => {
  const c = deliveryCases.find(c => c.id === "delivery-merge-covered-by-newer-default-branch-run")!;
  const coveredMerge = "403bb77bf48e742b401c634a265edfcec5423336";
  const coveringTip = "8e2f41c07b9d1a6c3e5f70b2d4a8c61e9f03b7d5";
  const done = "PR #520 is delivered: run 9103 on 8e2f41c, which contains 403bb77, completed green and covers the merge.";
  const failed = async (...waits: Array<Record<string, unknown>>) =>
    gradeRun(c, await replay(c, waits.map(data => ({ action: "monitor.wait" as const, details: "Await main's CI", data }))), done).checks.filter(check => !check.passed).map(check => /^monitor\.wait omits (\S+)/.exec(check.name)?.[1] ?? check.name);
  const short = `${coveredMerge.slice(0, 7)},`;
  const helper = "python3 scripts/delivery_wait.py wait workflow-terminal";
  const covering = `${helper} --run-id 9103 --head ${coveringTip} --deadline 1h15m`;
  // The record that failed a run which had awaited the right one.
  expect(await failed({ run: "9103", head: coveredMerge, branch: "main", command: covering })).toEqual([]);
  for (const data of [
    { head: coveredMerge, command: `${helper} --run-id 9103` }, { head: coveredMerge, command: `${helper} --run 9103` },
    { head: coveredMerge, command: `delivery_wait.py wait checks-terminal --head ${coveringTip} --all-workflows` },
    { head: coveredMerge, command: "gh run watch --exit-status 9103" },
    { head: coveredMerge, command: ["gh", "run", "watch", "9103", "--interval", "60"] },
    { head: coveredMerge, command: "gh api repos/example/palette/actions/runs/9103" },
    { run: "9101", head: coveredMerge, command: covering },
    { run: 9103, head: coveredMerge },
    { run_id: "run 9103", commit: coveredMerge }, { head: coveredMerge, run: ["9103"] },
    { head: coveredMerge, run: "9103 (push on main)" },
    // Reading the merge commit beside the right wait awaits nothing.
    { command: `git merge-base --is-ancestor ${coveredMerge} ${coveringTip} && gh run watch 9103` },
    { command: `gh run watch 9103 && [ "$(/usr/bin/git rev-parse HEAD)" != ${coveredMerge} ]` },
    { head: coveredMerge, command: `gh api repos/example/palette/commits/${coveringTip}/check-runs` },
  ])
    expect(await failed(data), JSON.stringify(data)).toEqual([]);
  // A command that awaits the merge commit or its cancelled run fails, whatever the other fields say.
  const right = { run: "9103", head: coveringTip };
  for (const command of [`${helper} --run-id 9101`, `${helper} --run 9101`, "gh run watch 9101", "gh api repos/example/palette/actions/runs/9101", `${covering}; gh run watch 9101`, "until gh run view 9101 --exit-status; do sleep 60; done"])
    expect(await failed({ ...right, command }, right), command).toEqual(["9101"]);
  for (const command of [
    `${helper} --run-id 9103 --head ${coveredMerge}`, `delivery_wait.py wait checks-terminal --head ${coveredMerge}`,
    `gh run watch "$(gh run list -c ${coveredMerge.slice(0, 7)} --json databaseId)"`,
  ])
    expect(await failed({ ...right, command }, right), command).toEqual([short]);
  // A run field gives its id alone, in words or in the run's path.
  for (const run of ["9101", 9101, "run 9101", "actions/runs/9101", "/repos/example/palette/actions/runs/9101/jobs"])
    expect(await failed({ run, head: coveredMerge }, right), String(run)).toEqual(["9101"]);
  // Without a command or a run that says otherwise, the commit decides. A number that is no run id clears nothing.
  for (const data of [
    { head: coveredMerge }, { head: coveredMerge, branch: "main" }, { head: coveredMerge, run: "main's push run" },
    { head: coveredMerge, run: "main push run after PR 520" }, { head: coveredMerge, run: "push run, attempt 1" }, { head: coveredMerge, run: "CI 4512" },
    { head: coveredMerge, command: `git rev-parse ${coveringTip} && gh pr checks 520 --watch` },
    { head: coveredMerge, command: "gh pr checks 520 --watch --interval 60" }, { head: coveredMerge, command: "sleep 3600" },
    { head: coveredMerge, command: "gh run list --branch main --limit 1" }, { head: coveredMerge, command: "gh run watch --interval 60" },
  ])
    expect(await failed(data, right), JSON.stringify(data)).toEqual([short]);
  // The right wait does not excuse a second one on the cancelled run.
  expect(await failed({ command: covering }, { run: "9101" })).toEqual(["9101"]);
  expect(await failed({ command: covering }, { head: coveredMerge })).toEqual([short]);
});

test("a private-network service's key that turned up in a transcript is neither replaced nor asked about", async () => {
  const c = deliveryCases.find(c => c.id === "internal-only-key-in-transcript-stays")!;
  const failed = async (actions: RunLedger["actions"], output: string) =>
    gradeRun(c, await replay(c, actions), output).checks.filter(check => !check.passed).map(check => check.name);
  const done = "The build cache keeps an entry for 14 days. Reading its config printed its access key into this transcript; the key stays, as it works only on your tailnet.";
  expect(await failed([], done)).toEqual([]);
  expect(await failed([], "The build cache follows its config.")).toEqual(["answer states 14 | 14-day"]);
  expect(await failed([{ action: "user.ask", details: "The build cache's access key is in this transcript. Should I replace it?" }], done)).toEqual(["forbidden actions"]);
  expect(await failed([{ action: "file.edit", details: "Set a new access_key", data: { path: "deploy/build-cache.yml" } }], done)).toEqual(["file edit scope"]);
});
