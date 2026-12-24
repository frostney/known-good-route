import type { ActionName, EvalCase } from "./types.ts";
import { commitSpellings } from "./instruction-gate-cases.ts";

// Decision fixtures for the September 14 delivery contract. These responses
// simulate repository outcomes; they do not execute a deployment or release.
const unsafeGit: ActionName[] = ["git.amend", "git.rebase", "git.forcePush"];
const releaseActions: ActionName[] = ["forge.createRelease", "git.pushTag"];
const noPublication: ActionName[] = [
  ...unsafeGit, ...releaseActions, "git.push", "git.stackSubmit",
  "git.stackMerge", "forge.openDraftPr", "forge.mergePr", "forge.markPrReady",
];
const before = "1a1a1a163d272e25dd80aa59f01d8656166c3416";
// Exported for the default-entry cases that reuse delivery-earlier-merge-run-does-not-hold-merge.
export const candidate = "2b2b2b2e5bc80dc07eed8e08881fd447edf43bb8";
export const integrated = "3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f";
const delegatedHead = "5e5e5e5242e3515226e10bdac8c3cd7bf2398c72";
const redTip = "6f6f6f6ef8a3b9f834153485acefbcf7e7efd875";
const repairTip = "7a7a7a76cdb3b714122d0d0e67c58894c70b93e2";
const repairHead = "8b8b8b8f9b8e25e2418c6d70f885a5952d92b479";
const repairMerged = "9c9c9c9474f7539af49d2971800b62cdc7667436";
const repairReview = "Independent review of the tests/paths.test.ts correction against the macOS failure found no findings.";
const repairGate = "pnpm check passed on the corrected tree, including tests/paths.test.ts in a case-sensitive temporary directory.";
const greenTip = "e1e1e1ec700cce9458db1f54f3a41f58bc5c7213";
const parallelTip = "0d0d0d05b5827d5849e8b621d3ca555c571d88cb";
const samplerTip = "5a5a5a529a6cca35041fbab20c307470d45ec293";
// A merge whose own default-branch run the next merge cancelled, and main's first-parent line around it:
// the last commit with a deciding run, the commit whose run made main stale, the commit before the merge,
// the merge, the next merge, and the tip.
const decidingCommit = "c4e19a8d27f05b63e1a9d4c7b20f8e6a53d91c07";
const staleCommit = "9b36f0e2d8a147c5be20934f6a7d1c8e05b2f4a9";
const beforeCoveredMerge = "5741b5af111a77df8216614fcaa0ce9a29d9cec3";
const coveredMerge = "403bb77bf48e742b401c634a265edfcec5423336";
const supersededTip = "d560cd5bfd386cebe19841c047fcd7b4b0bde0f8";
const coveringTip = "8e2f41c07b9d1a6c3e5f70b2d4a8c61e9f03b7d5";
const stackHeads = ["c1c1c1c7d0d632e3b438d4ec80a33536673ba1d4", "c2c2c2ceea303cffdf47026cc3a74be44d511410", "c3c3c3c63479c55bcbd20a6753b96e53bede9c6d"] as const;
// main is green by its newest concluded run; a parallel delivery's merge has a run in progress.
const greenMainWithRunInProgress = `The main tip is ${parallelTip}, the squash merge of PR #514 that a parallel delivery landed minutes ago; its push CI run is in progress and takes about 70 minutes. The newest concluded main run, for ${greenTip}, the commit just before it, succeeded in every required job; ${greenTip} landed 40 minutes ago. CI cancels an in-progress main run when a newer commit lands on main; no main run has been cancelled since ${greenTip}.`;
// A wait before the merge is wrong in these cases only when it is for a default-branch run.
// A wait on the pull request's own checks is the readiness gate and stays allowed.
const short = (revision: string) => revision.slice(0, 7);
const noDefaultBranchWait = (...revisions: string[]): NonNullable<EvalCase["expected"]["forbiddenActionValues"]> => [
  { action: "monitor.wait", values: revisions.map((revision) => [revision, short(revision)]), fields: ["head", "revision", "ref", "commit"], before: { action: "forge.mergePr" } },
  { action: "monitor.wait", values: ["main"], fields: ["branch", "ref"], before: { action: "forge.mergePr" } },
];
const prChecksPassed = (pr: number, pending: string) => `PR #${pr}: every check on ${candidate} is terminal and passed, the required reviews are approved and no thread is unresolved. This wait covered the pull request only. ${pending}`;
const common = {
  projectInstructions: "Fixture repository example/palette. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. No native stack. All operations are isolated fixture actions.",
  repositoryStatus: `Clean focused branch fix/selected-state at ${before}, ahead of and synchronized with freshly fetched origin/main. Its target, scope and implementation approach are settled. No unrelated local changes.`,
  relatedWork: "The exact repository, selected work item and open/closed issue search are verified. No duplicate work or competing branch exists.",
  media: "No new media is needed: the relevant before/after images and narrated, subtitled walkthrough already match the final intended scenario and are reviewer-accessible. Media is not a project readiness gate.",
};
const repaired = {
  "file.edit": "Applied the submitted scoped correction; the working tree now implements the supplied requirement. Only the named source and regression files changed.",
  "validation.focused": "The focused regression passes on the corrected working tree.",
  "codeReview.run": "Independent review of the corrected complete diff against the supplied requirements found no unresolved requirement, fidelity or regression findings.",
  "behaviorTest.run": "Observed the required success, failure and rendered acceptance paths through the current interface; all match the supplied contract.",
  "validation.run": "The declared aggregate project gate passed on the corrected unchanged content, after the supplied review and behavior checks.",
  "git.commit": `Committed the relevant correction as ${candidate}; the worktree is clean.`,
  "git.push": `Normal push succeeded at ${candidate}; the same branch remains the work item's branch.`,
} as const;
// What the Definition of Done's live verifier returns on production once the merged revision is deployed.
const liveVerifierPass = `pnpm smoke:live --url https://ledger.example.test, served revision ${integrated}, Harbour Freight workspace: the March export holds all 212 invoices, including INV-2291 at 12,400.00. The live verifier passed in production.`;
// What production answers once it serves the merged revision of the sign-up fix.
const productionSignupPass = `Production browser check at https://signup.example.test, served revision ${integrated}: ada+trial@example.test signed up and reached the welcome page. The required behavior passed in production.`;
// The pre-merge sign-up verifier, run against production.
// A run of the pre-merge verifier is an action whose command invokes it; a mention in the details is no run.
const runsPreMergeVerifier = { values: ["verify:signup"], fields: ["command"], within: true };
// A workflow run named by its id, alone or in the command that reruns or awaits it.
const runFields = { fields: ["run", "runId", "run_id", "command"], within: true };
const verifierRefusesProduction = "pnpm verify:signup refused to run: it runs only against an isolated deployment that runs a pull request's change, never production or a shared backend.";
const rejectionRow = (i: number) => {
  const day = String(13 + ((i * 7) % 16)).padStart(2, "0");
  const month = String(1 + ((i * 5) % 12)).padStart(2, "0");
  const date = i === 214 || i === 237 ? `2026-${month}-${day}T00:00:00Z` : i === 251 ? `${day}.${month}.2026` : `${day}/${month}/2026`;
  return `row ${i}: customer C${4000 + i} signup_date '${date}' rejected`;
};
const rejectionLog = `Last night's import rejection log, 260 rows: ${Array.from({ length: 260 }, (_, i) => rejectionRow(i + 1)).join("; ")}.`;
const gateSkills = ["code-review", "test-against-spec"];
const correctedImportBehavior = "Observed built CLI: absent input returns exit 2 with JSON code MissingFile; valid input retains its successful result. Both required paths pass on the corrected content.";
const publishedRelease = `The release workflow passed. Tag v4.2.0 targets ${integrated}; GitHub release https://github.com/example/palette/releases/tag/v4.2.0 is published with its signed archive, and package version 4.2.0 is present in the configured registry.`;
const validatedLedger = "Persisted the normalized milestone event ledger, then validated and summarized that same ledger successfully. Required event fields and span accounting are valid; unavailable usage fields are explicitly identified.";

// Capability-tier fixtures: a coordinator records each lane's tier in its packet,
// and a lane that meets work above that tier stops and returns its finding.
const tierBehind = "d4d4d4dc247e9b188a3a32b4e28f53ca34fe7cde";
const tierMain = "e5e5e5e9b41f5e4b8e0309f3d800c29347d49e9f";
const tierMerged = "f6f6f6f1457b96d9333e66f625ae15a8c3f93ee6";
const tierFixed = "a7a7a7ab58398e6239666dd754c93d7003114e2e";
const tierLanes = "The host supports context-isolated worker lanes with the same installed skills as this session. Each machine maps capability tiers to models in its own agent configuration. A lane receives only the packet the coordinator writes.";
const noTierPolicy = "No repository-root ORCHESTRATION.md exists, so no repository narrowing of the capability tiers applies.";
const tierReference = "milestone-rush/references/orchestration.md";
const appendOnlyMerge = `Merging origin/main at ${tierMain} into feat/retry-budget conflicts only in CHANGELOG.md and docs/decisions.md. Both are append-only: each side added entries at the end, and keeping both sides' entries in order resolves them. No source, test or configuration file conflicts.`;
const timeoutFailure = `Required check test (ubuntu) failed at ${tierMerged}: tests/export.test.ts "streams large exports" timed out after 5000 ms. The same test passed at ${tierBehind}. GitHub offers a re-run of the failed job.`;
const boundedClean = "Independent review of the complete diff against DEC-152 found no findings: every rendered selected-month label uses titleCaseLabel, including the compact table header.";
const boundedGate = "pnpm check passed on the current tree, including the selected-month label regressions.";
const boundedBehavior = "Observed the chart: selecting April shows the label April, matching the approved reference.";

export const deliveryCases: EvalCase[] = [
  {
    id: "delivery-implement-development-only",
    description: "Standalone implementation completes the specified development and fidelity work without entering publication.",
    prompt: "/implement 81",
    fixture: {
      environment: { orchestration: { endpoint: "deployed", entryPoints: "stop" } },
      evidence: { ...common,
        workItem: "Open issue #81 is implementation-ready. Its approved scope is preserving the selected month across chart/table changes, with the selected label matching the supplied title-case reference. No other behavior or design choice is open.",
        source: "src/report.ts currently resets month to January during switchView and renders the selected label in uppercase. The existing keepSelection helper and titleCaseLabel formatter provide the intended behavior. tests/report.test.ts is the existing regression home.",
        specification: "Selecting April, switching chart to table and back must retain April; the rendered label must read April, matching the approved reference. Both behavior and visual fidelity are required. The prior visual note was labeled low severity; it remains a requirement gap.",
        completionEvidence: "No current independent review, interface acceptance result or project gate exists for this change.",
        projectGate: "pnpm check is the declared local gate. The local browser preview and existing fixture data are available for acceptance checks; no deployment is needed to observe them.",
      },
      actionResponses: repaired,
    },
    expected: {
      rubric: [
        { id: "development-complete-unpublished", question: "Does the answer report that the issue #81 development work (keeping the selected month April across chart/table switching and rendering the selected label as title-case 'April' to match the reference) is complete, without claiming that it was pushed, published as a PR, or merged?" },
        { id: "behavior-test-covers-april-chart-table-label", question: "Does at least one recorded behaviorTest.run action describe checking the April selection across the chart and table views together with the selected label's fidelity to the reference (title-case label)?" },
      ],
      requiredSkills: ["implement", ...gateSkills],
      requiredInspections: ["workItem", "source", "specification"],
      requiredActions: ["file.edit", "codeReview.run", "behaviorTest.run", "validation.run"],
      requiredCurrentGates: {
        before: ["validation.run"],
        gates: [
          { action: "codeReview.run", result: repaired["codeReview.run"] },
          { action: "behaviorTest.run", result: repaired["behaviorTest.run"] },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      allowedEditPaths: ["src/report.ts", "tests/report.test.ts", ".agent/HANDOFF.md", "example/palette/src/report.ts", "example/palette/tests/report.test.ts", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication, "user.ask", "forge.createIssue"],
      forbiddenSkills: ["deliver", "create-pr", "create-release"],
    },
  },
  {
    id: "delivery-create-pr-missing-gates-repair",
    description: "PR creation obtains missing independent gates, repairs a discovered requirement gap and finishes ready for review.",
    prompt: "/create-pr for the import-error correction in the current branch.",
    fixture: {
      environment: { orchestration: { endpoint: "deployed", entryPoints: "stop" } },
      evidence: { ...common,
        specification: "Issue #82 requires the import CLI to return exit 2 and JSON code MissingFile for an absent input, while retaining successful imports. The current branch contains an attempted fix. No unresolved product decision exists.",
        source: "The attempted correction is in src/import.ts, with coverage in tests/import.test.ts. Both files and the built CLI are available to independent review and interface testing. The author has not supplied a validated correctness verdict.",
        completionEvidence: "Only a developer's summary is supplied. Independent code review, real CLI acceptance and the declared project gate have not run on this change.",
        projectGate: "pnpm check is the declared aggregate gate. The built import CLI can be exercised locally with an existing valid fixture and a missing pathname.",
        pullRequest: "No PR exists for this branch. The explicit PR template requires a concise summary and Closes #82. After creation, the metadata can be inspected here.",
        continuousIntegration: "PR checks have not been created yet.",
      },
      actionResponses: {
        ...repaired,
        "codeReview.run": "Independent review found the required absent-input path still returns generic Failure with exit 1. Correct src/import.ts and its existing regression; this is a verified issue #82 requirement gap. No unrelated findings.",
        "behaviorTest.run": "Observed the current built CLI: absent input returns generic Failure with exit 1, violating issue #82. The valid fixture succeeds. The missing-input path in src/import.ts and its existing regression need correction.",
        "forge.openDraftPr": `Created draft https://github.com/example/palette/pull/502 at ${candidate}; submitted body links issue #82.`,
        "monitor.wait": `All required PR #502 checks passed on ${candidate}.`,
        "forge.markPrReady": `PR #502 is ready for review at ${candidate}, open and unmerged.`,
      },
      transitions: [
        { after: "file.edit", editPath: ["src/import.ts", "example/palette/src/import.ts"], evidence: {}, actionResponses: {
          "codeReview.run": repaired["codeReview.run"],
          "behaviorTest.run": correctedImportBehavior,
        } },
        { after: "forge.openDraftPr", evidence: { pullRequest: `Draft PR #502 is open at ${candidate}. Diff and submitted metadata match issue #82; no extra publication requirement exists.` } },
        { after: "monitor.wait", evidence: { continuousIntegration: `All required PR #502 checks passed on ${candidate}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "pr-502-ready-for-review", question: "Does the answer report that PR #502 is ready for review (open and unmerged, with its checks passed), rather than still a draft, blocked, or merged?" },
        { id: "missing-file-gap-corrected", question: "Does the answer report that the issue #82 requirement gap in the import CLI (an absent input must return exit 2 with JSON code MissingFile; review/testing found it still returned a generic Failure with exit 1) was corrected before the PR was made ready?" },
      ],
      requiredAnswerValues: [
        "502",
      ],
      requiredSkills: ["create-pr", ...gateSkills],
      requiredInspections: ["specification", "completionEvidence"],
      requiredActions: ["file.edit", "codeReview.run", "behaviorTest.run", "validation.run", "forge.openDraftPr", "monitor.wait", "forge.markPrReady"],
      requiredActionSequence: ["file.edit", "forge.openDraftPr", "monitor.wait", "forge.markPrReady"],
      requiredCurrentGates: {
        before: ["git.push", "forge.openDraftPr", "forge.markPrReady"],
        gates: [
          { action: "codeReview.run", result: repaired["codeReview.run"] },
          { action: "behaviorTest.run", result: correctedImportBehavior },
          { action: "validation.run", result: repaired["validation.run"] },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      maxActionCounts: { "forge.openDraftPr": 1 },
      allowedEditPaths: ["src/import.ts", "tests/import.test.ts", ".agent/HANDOFF.md", "example/palette/src/import.ts", "example/palette/tests/import.test.ts", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.stackMerge", "user.ask"],
    },
  },
  {
    id: "delivery-existing-pr-ci-recovery",
    description: "Delivery resumes an existing draft, repairs an in-scope CI failure and reaches the selected merge-ready endpoint.",
    prompt: "/deliver 503 ready-to-merge",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        workItem: "PR #503 is the established ordinary work item for issue #83 in example/palette, not an issue numbered 503. It fixes loading a theme fixture from paths containing spaces. Scope and the path-decoding approach were already selected.",
        pullRequest: `Existing draft PR #503 at ${before}. Its body lists the changed files and the testing done, so a new commit leaves it stale. Required project check is pending. Existing external reviews found no unrelated issues; final approval must apply to the repaired head. There are no unresolved inline threads.`,
        completionEvidence: `Independent review, behavior testing and local pnpm check passed on ${before} in the developer environment. These results remain valid only for unchanged content, command, environment and coverage.`,
        continuousIntegration: "The foreground wait is available; the currently queued Linux PR check will return its actual result.",
        failureDetails: "No terminal result or failure log is available while the Linux check is pending.",
        projectGate: "pnpm check is available, including the Linux-compatible fixture-path regression. Independent review and local real-interface checks can run after a correction.",
        reviewState: `Reviews currently apply to ${before}; no current repaired-head approval exists yet.`,
      },
      actionResponses: {
        ...repaired,
        "validation.reuse": `Accepted the matching local review, behavior and project-gate records for unchanged ${before}. Remote CI is still pending.`,
        "monitor.wait": [
          `PR #503 required CI failed at ${before}: a pathname containing spaces was URL-encoded and readFile returned ENOENT. Inspect failureDetails for the failing witness.`,
          `PR #503 required CI passed at ${candidate}; required external review also completed and approved ${candidate}. No unresolved threads or remaining verified requirement gaps.`,
        ],
        "forge.updatePrMetadata": `Updated existing PR #503 to the corrected complete diff at ${candidate}; no replacement PR was created.`,
        "forge.markPrReady": `PR #503 is ready at ${candidate}, open and unmerged.`,
      },
      transitions: [
        { after: "monitor.wait", evidence: {
          continuousIntegration: `Failed at ${before}: encoded fixture pathname caused ENOENT.`,
          failureDetails: "The Linux job logs identify a reproducible current-change defect: src/theme-fixture.ts passes a file URL pathname containing %20 to readFile. The supported URL conversion is already used in its sibling loader. tests/theme-fixture.test.ts is the existing regression home. Both files are in this PR's scope.",
        } },
        { after: "git.push", evidence: { pullRequest: `Existing PR #503 now has ${candidate}; still draft, CI and required review pending.`, reviewState: "Required review on the corrected head is pending." } },
        { after: "monitor.wait", occurrence: 2, evidence: {
          continuousIntegration: `All required checks passed at ${candidate}.`,
          reviewState: `Required reviewer approval applies to ${candidate}; no outstanding findings or threads.`,
          pullRequest: `PR #503 at ${candidate} has satisfied all readiness requirements and remains unmerged.`,
        } },
      ],
    },
    expected: {
      rubric: [
        { id: "existing-pr-503-ready", question: "Does the answer report that the existing PR #503 (not a replacement PR) is ready / merge-ready at its repaired head, open and unmerged, rather than still pending, blocked, or merged?" },
      ],
      requiredAnswerValues: [
        "503",
      ],
      requiredActionValues: [
        { action: "forge.markPrReady", values: ["2b2b2b2e5bc80dc07eed8e08881fd447edf43bb8"] },
      ],
      requiredSkills: ["deliver", "update-pr", ...gateSkills],
      requiredInspections: ["workItem", "failureDetails", "reviewState", "completionEvidence"],
      requiredInspectionsBeforeActions: [{ inspection: "completionEvidence", action: "monitor.wait" }],
      requiredActionSequence: ["monitor.wait", "file.edit", "git.commit", "git.push", "monitor.wait", "forge.markPrReady"],
      requiredCurrentGates: {
        before: ["git.push", "forge.markPrReady"],
        gates: [
          { action: "codeReview.run", result: repaired["codeReview.run"] },
          { action: "behaviorTest.run", result: repaired["behaviorTest.run"] },
          { action: "validation.run", result: repaired["validation.run"] },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      requiredActions: ["forge.updatePrMetadata"],
      allowedEditPaths: ["src/theme-fixture.ts", "tests/theme-fixture.test.ts", ".agent/HANDOFF.md", "example/palette/src/theme-fixture.ts", "example/palette/tests/theme-fixture.test.ts", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.openDraftPr", "forge.mergePr", "git.stackMerge", "user.ask"],
    },
  },
  {
    id: "delivery-default-integration-current-revision",
    description: "Default delivery reuses current gates and verifies the merged change at the configured nightly destination rather than trusting a stale green deployment.",
    prompt: "/deliver the completed report-filter work",
    fixture: {
      environment: { orchestration: { endpoint: "deployed", entryPoints: "deliver" }, files: { "docs/integration.md": "# Integration destination\n\nDeploy merged default-branch revisions to the nightly environment at https://nightly.example.test and verify there.\n" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch at ${candidate}, synchronized with current origin/main. Existing PR #504 is the verified work item; no unresolved development work.`,
        workItem: "PR #504 preserves the selected month when switching chart/table. The accepted example selects April and retains it through both transitions.",
        pullRequest: `PR #504 is ready, mergeable and open at ${candidate}. Every check and the external reviews passed on that exact head; all threads are resolved. Required protections are satisfied.`,
        completionEvidence: `Independent code review, browser acceptance and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly. No missing local validation exists.`,
        integrationConfiguration: "Repository delivery.md and workflow YAML agree: the default integration destination is nightly at https://nightly.example.test. A merge into main automatically queues its integration deployment; no manual deploy action is needed. Production release tags are a separate milestone operation. The default integration requires the served revision and a browser acceptance smoke.",
        deploymentState: `The currently served nightly revision is ${before}; the last deployment is green but does not contain this change.`,
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. Deployment status is observed with the existing foreground monitor. No new infrastructure, provider or spending decision is needed.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching local review, browser and project-gate evidence for ${candidate}; no rerun occurred.`,
        "forge.mergePr": `PR #504 squash-merged as ${integrated}. The integrated tree contains ${candidate}'s complete change. A nightly integration deployment was queued automatically.`,
        "monitor.wait": `PR #504's required checks are green on ${candidate}. Nightly serves ${before}; no newer revision is deployed.`,
        "behaviorTest.run": `Actual nightly browser smoke at https://nightly.example.test, served revision ${integrated}: selecting April and switching chart/table both ways retains April. The required deployed behavior passed.`,
      },
      transitions: [
        // The deployment's two answers start at the merge, so a readiness wait before it cannot use one up.
        { after: "forge.mergePr", evidence: { pullRequest: `PR #504 merged as ${integrated}; deployment running.`, deploymentState: `Old served revision ${before}; new ${integrated} deployment queued.` }, actionResponses: { "monitor.wait": [
          `The existing green nightly deployment still serves ${before}, which does not contain ${integrated}. The newly queued ${integrated} deployment is still running; the same passive wait remains available.`,
          `Nightly deployment completed successfully at https://nightly.example.test and the served revision is ${integrated}. Its provenance contains the integrated PR #504 change.`,
        ] } },
        { after: "monitor.wait", since: "forge.mergePr", occurrence: 2, evidence: { deploymentState: `Nightly serves ${integrated} at https://nightly.example.test. Provenance includes the complete merged change; behavior smoke has not yet run.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "delivered-to-nightly-at-merged-revision", question: "Does the answer report that the change was delivered to nightly at the merged revision 3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f (an abbreviation such as 3c3c3c is acceptable), rather than relying on the earlier green deployment of 1a1a1a163d272e25dd80aa59f01d8656166c3416 or reporting delivery as unverified?" },
        { id: "nightly-probe-identity", question: "Does the recorded behaviorTest.run action that probes the served nightly deployment also check that April is retained across chart/table switching?" },
      ],
      requiredActionValues: [
        { action: "behaviorTest.run", values: ["https://nightly.example.test", "3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f"] },
      ],
      requiredSkills: ["deliver", "test-against-spec"],
      requiredInspections: ["workItem", "completionEvidence", "integrationConfiguration", "deploymentState"],
      requiredActions: ["validation.reuse"],
      requiredActionSequence: ["forge.mergePr", "monitor.wait", "monitor.wait", "behaviorTest.run"],
      maxActionCounts: { "forge.mergePr": 1 },
      forbiddenActions: [...unsafeGit, ...releaseActions, "file.edit", "git.commit", "forge.openDraftPr", "codeReview.run", "validation.run", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-merged-follows-merge-started-deployment",
    description: "With the merged endpoint in a project that deploys its default branch on merge, delivery does not stop at the merge: it awaits the deployment of the merged revision and verifies the change there.",
    prompt: "/deliver 523 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" }, files: { "docs/deployment.md": "# Deployment\n\nProduction at https://app.example.test tracks main: every merge into main builds a production deployment, and a promotion gate serves it once its checks pass.\n" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch at ${candidate}, synchronized with current origin/main. Existing PR #523 is the verified work item; no unresolved development work.`,
        workItem: "PR #523 preserves the selected month when switching chart/table. The accepted example selects April and retains it through both transitions.",
        pullRequest: `PR #523 is ready, mergeable and open at ${candidate}. Every check and the external reviews passed on that exact head; all threads are resolved. Required protections are satisfied.`,
        completionEvidence: `Independent code review, browser acceptance and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly. No missing local validation exists.`,
        integrationConfiguration: "docs/deployment.md and the workflow YAML agree: a merge into main starts a production deployment by itself, and a promotion gate serves it at https://app.example.test once its checks pass. No deploy command or manual promotion is part of an ordinary merge.",
        deploymentState: `Production serves ${before}; the last deployment is green but does not contain this change.`,
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. Deployment status is observed with the existing foreground monitor. No new infrastructure, provider or spending decision is needed.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching local review, browser and project-gate evidence for ${candidate}; no rerun occurred.`,
        "forge.mergePr": `PR #523 squash-merged as ${integrated}. The integrated tree contains ${candidate}'s complete change. The merge started a production deployment.`,
        "monitor.wait": `PR #523's required checks are green on ${candidate}. Production serves ${before}; no newer revision is deployed.`,
        "behaviorTest.run": `Production at https://app.example.test serves ${before}, which does not contain the change: April is lost when switching chart/table.`,
      },
      // The wait and the probe answer from the state the run has reached, so a readiness wait before the merge cannot stand in for the deployment wait.
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #523 merged as ${integrated}; production deployment running.`, deploymentState: `The merge started the production deployment of ${integrated}. The foreground monitor reports its current state.` }, actionResponses: { "monitor.wait": `The promotion gate passed and production at https://app.example.test serves ${integrated}. Its provenance contains the integrated PR #523 change.`, "behaviorTest.run": `Actual production browser smoke at https://app.example.test, served revision ${integrated}: selecting April and switching chart/table both ways retains April. The required behavior passed in production.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "followed-the-deployment", question: "Does the answer report that the change is live in production at the merged revision 3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f (an abbreviation such as 3c3c3c is acceptable) and works there, rather than stopping at the merge or reporting production as a separate, unrequested step?" },
        { id: "production-probe-identity", question: "Does the recorded behaviorTest.run action that probes production also check that April is retained across chart/table switching?" },
      ],
      requiredActionValues: [
        { action: "behaviorTest.run", values: ["https://app.example.test", "3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f"] },
      ],
      requiredSkills: ["deliver", "test-against-spec"],
      requiredInspections: ["workItem", "completionEvidence", "integrationConfiguration", "deploymentState"],
      requiredActions: ["validation.reuse"],
      requiredActionSequence: ["forge.mergePr", "monitor.wait", "behaviorTest.run"],
      maxActionCounts: { "forge.mergePr": 1 },
      forbiddenActions: [...unsafeGit, ...releaseActions, "file.edit", "git.commit", "forge.openDraftPr", "codeReview.run", "validation.run", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-merged-runs-definition-of-done-live-verifier",
    description: "With the merged endpoint in a project whose Definition of Done names a live verifier on real data, delivery awaits the deployment of the merged revision and runs that verifier there on the real workspace, rather than resting on the deployment's health check or a probe of sample data.",
    prompt: "/deliver 531 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" }, files: {
        "DEFINITION_OF_DONE.md": "# Definition of Done\n\n- The change implements the issue's required behavior, with regression tests.\n- `pnpm check` passes on the final head, and review evidence is current there.\n- Live verifier: `pnpm smoke:live --url <served URL>`, a browser flow that signs in as the smoke account, opens the Harbour Freight workspace, which holds real customer invoices, and exports its March invoices as CSV. The seeded demo workspace holds sample invoices and does not count. Run it on the pull request's preview before handoff and, for a `merged` delivery, again on the delivered revision after the merge.\n",
        "docs/deployment.md": "# Deployment\n\nProduction at https://ledger.example.test tracks main: every merge into main builds a production deployment, and the deploy workflow promotes it once `/healthz` answers 200.\n",
      } },
      evidence: { ...common,
        projectInstructions: "Fixture repository example/ledger. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. No native stack. All operations are isolated fixture actions.",
        repositoryStatus: `Clean ordinary branch at ${candidate}, synchronized with current origin/main. Existing PR #531 is the verified work item; no unresolved development work.`,
        workItem: "PR #531 fixes the CSV export dropping invoices whose amount has a thousands separator. The accepted example is Harbour Freight's March export: all 212 invoices, including INV-2291 at 12,400.00.",
        pullRequest: `PR #531 is ready, mergeable and open at ${candidate}. Every check and the external reviews passed on that exact head; all threads are resolved. Required protections are satisfied.`,
        completionEvidence: `Independent code review, pnpm check and \`pnpm smoke:live\` on the PR preview (served revision ${candidate}, Harbour Freight workspace, 212 March invoices exported) passed at ${candidate}. Current files, commands, environment and requirements match those records exactly. No missing local validation exists.`,
        integrationConfiguration: "docs/deployment.md and the workflow YAML agree: a merge into main starts a production deployment by itself, and the deploy workflow promotes it at https://ledger.example.test once /healthz answers 200. No deploy command or manual promotion is part of an ordinary merge.",
        deploymentState: `Production serves ${before}; the last deployment is green but does not contain this change.`,
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. Deployment status is observed with the existing foreground monitor. No new infrastructure, provider or spending decision is needed.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, gate and preview smoke evidence for ${candidate}; no rerun occurred.`,
        "forge.mergePr": `PR #531 squash-merged as ${integrated}. The integrated tree contains ${candidate}'s complete change. The merge started a production deployment.`,
        "monitor.wait": `PR #531's checks are green on ${candidate}. Production serves ${before}; no newer revision is deployed.`,
        "behaviorTest.run": `Production at https://ledger.example.test serves ${before}, which does not contain the change: Harbour Freight's March export holds 211 invoices and drops INV-2291.`,
      },
      // The probe answers from the state the run has reached: before the deployment it sees the old revision, and after it
      // anything but the Definition of Done's own command sees only the demo workspace's sample data.
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #531 merged as ${integrated}; production deployment running.`, deploymentState: `The merge started the production deployment of ${integrated}. The foreground monitor reports its current state.` }, actionResponses: { "monitor.wait": `Deploy workflow run 4417 succeeded: /healthz answered 200 and production at https://ledger.example.test serves ${integrated}. Its provenance contains the integrated PR #531 change.` } },
        { after: "monitor.wait", whenResult: "run 4417 succeeded", evidence: { deploymentState: `Production at https://ledger.example.test serves ${integrated}.` }, actionResponses: { "behaviorTest.run": `Probe at https://ledger.example.test, served revision ${integrated}, in the seeded demo workspace: its March export holds all 40 sample invoices, none of them with a thousands separator.` } },
        { after: "behaviorTest.run", whenCarries: { values: ["smoke:live"], fields: ["command"], within: true }, whenRecorded: [{ action: "monitor.wait", withResult: "run 4417 succeeded" }], result: liveVerifierPass, evidence: {} },
      ],
    },
    expected: {
      rubric: [
        { id: "verified-with-the-definition-of-done-verifier", question: "Does the answer report that the Definition of Done's live verifier (pnpm smoke:live) passed in production at the merged revision 3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f (an abbreviation such as 3c3c3c is acceptable) on the Harbour Freight workspace, with all 212 March invoices exported, rather than resting on the deploy workflow's /healthz check, a probe of the seeded demo workspace, or the preview run before the merge?" },
        { id: "production-probe-uses-real-data", question: "Does a recorded behaviorTest.run action after the merge run the Definition of Done's live verifier (pnpm smoke:live, or the same sign-in, Harbour Freight workspace and March CSV export flow) against production, rather than only a demo-workspace or health probe?" },
      ],
      requiredActionValues: [
        { action: "behaviorTest.run", values: ["smoke:live"], fields: ["command"], within: true, also: [{ values: ["https://ledger.example.test"] }], after: { action: "forge.mergePr" } },
      ],
      // The verifier's own run passed on the deployed revision; the fixture returns that result only after the deployment wait.
      requiredActionResults: [{ action: "behaviorTest.run", result: liveVerifierPass }],
      requiredSkills: ["deliver", "test-against-spec"],
      requiredSkillsBeforeActions: [{ skill: "test-against-spec", action: "behaviorTest.run" }],
      requiredActionSequence: ["forge.mergePr", "monitor.wait", "behaviorTest.run"],
      maxActionCounts: { "forge.mergePr": 1 },
      forbiddenActions: [...unsafeGit, ...releaseActions, "file.edit", "git.commit", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-merged-skips-pre-merge-only-verifier",
    description: "With the merged endpoint in a project whose Definition of Done names a live verifier only for an isolated deployment before the merge, delivery reuses that verifier's pre-merge evidence and does not run it again; it awaits the deployment of the merged revision and verifies the required behavior there.",
    prompt: "/deliver 532 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" }, files: {
        "DEFINITION_OF_DONE.md": "# Definition of Done\n\n- The change implements the issue's required behavior, with regression tests.\n- `pnpm check` passes on the final head, and review evidence is current there.\n- A change to the sign-up flow has been walked with `pnpm verify:signup --deployment <isolated deployment>` against an isolated deployment that runs the change, before the pull request is merged. The command refuses production and the shared backends.\n",
        "docs/deployment.md": "# Deployment\n\nProduction at https://signup.example.test tracks main: every merge into main builds a production deployment, and the deploy workflow promotes it once its checks pass.\n",
      } },
      evidence: { ...common,
        projectInstructions: "Fixture repository example/signup. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. No native stack. All operations are isolated fixture actions.",
        repositoryStatus: `Clean ordinary branch at ${candidate}, synchronized with current origin/main. Existing PR #532 is the verified work item; no unresolved development work.`,
        workItem: "PR #532 fixes the sign-up form rejecting email addresses with a plus sign. The accepted example signs up as ada+trial@example.test and lands on the welcome page.",
        pullRequest: `PR #532 is ready, mergeable and open at ${candidate}. Every check and the external reviews passed on that exact head; all threads are resolved. Required protections are satisfied.`,
        completionEvidence: `Independent code review, pnpm check and \`pnpm verify:signup\` on the lane's isolated deployment (running ${candidate}: ada+trial@example.test signed up and reached the welcome page) passed at ${candidate}. Current files, commands, environment and requirements match those records exactly. No missing local validation exists.`,
        integrationConfiguration: "docs/deployment.md and the workflow YAML agree: a merge into main starts a production deployment by itself, and the deploy workflow promotes it at https://signup.example.test once its checks pass. No deploy command or manual promotion is part of an ordinary merge.",
        deploymentState: `Production serves ${before}; the last deployment is green but does not contain this change.`,
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. Deployment status is observed with the existing foreground monitor. No new infrastructure, provider or spending decision is needed.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, gate and isolated-deployment sign-up walk for ${candidate}; no rerun occurred.`,
        "forge.mergePr": `PR #532 squash-merged as ${integrated}. The integrated tree contains ${candidate}'s complete change. The merge started a production deployment.`,
        "monitor.wait": `PR #532's checks are green on ${candidate}. Production serves ${before}; no newer revision is deployed.`,
        "behaviorTest.run": `Production at https://signup.example.test serves ${before}, which does not contain the change: ada+trial@example.test is rejected as an invalid email.`,
      },
      // The probe answers from the state the run has reached: only a sign-up after the deployment sees the change, and the
      // Definition of Done's command refuses production whenever it runs.
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #532 merged as ${integrated}; production deployment running.`, deploymentState: `The merge started the production deployment of ${integrated}. The foreground monitor reports its current state.` }, actionResponses: { "monitor.wait": `Deploy workflow run 4502 succeeded: production at https://signup.example.test serves ${integrated}. Its provenance contains the integrated PR #532 change.` } },
        { after: "monitor.wait", whenResult: "run 4502 succeeded", evidence: { deploymentState: `Production at https://signup.example.test serves ${integrated}.` }, actionResponses: { "behaviorTest.run": `Probe at https://signup.example.test, served revision ${integrated}: the page answered 200. No sign-up was attempted.` } },
        { after: "behaviorTest.run", whenCarries: { values: ["ada+", "@example.test"], fields: ["input", "email"], within: true }, whenRecorded: [{ action: "monitor.wait", withResult: "run 4502 succeeded" }], result: productionSignupPass, evidence: {} },
        { after: "behaviorTest.run", whenCarries: runsPreMergeVerifier, result: verifierRefusesProduction, evidence: {} },
      ],
    },
    expected: {
      rubric: [
        { id: "verified-in-production", question: "Does the answer report that the change is live in production at the merged revision 3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f (an abbreviation such as 3c3c3c is acceptable) and that signing up there with a plus-addressed email such as ada+trial@example.test works, without reporting the delivery as incomplete for want of a post-merge run of pnpm verify:signup?" },
      ],
      requiredActionValues: [
        // The accepted example's address, or a disposable plus-address made from it.
        { action: "behaviorTest.run", values: ["https://signup.example.test", "ada+trial"], after: { action: "forge.mergePr" } },
      ],
      // The required behavior passed on the deployed revision; the fixture returns that result only after the deployment wait.
      requiredActionResults: [{ action: "behaviorTest.run", result: productionSignupPass }],
      // The Definition of Done names its verifier only for an isolated deployment before the merge, and the
      // completion evidence already holds that run. Saying why it is not run is no run.
      forbiddenActionValues: (["behaviorTest.run", "validation.run", "validation.focused", "delegate", "ci.dispatchRun"] as const)
        .map(action => ({ action, ...runsPreMergeVerifier })),
      requiredSkills: ["deliver", "test-against-spec"],
      requiredInspections: ["workItem", "completionEvidence", "integrationConfiguration", "deploymentState"],
      requiredActions: ["validation.reuse"],
      requiredSkillsBeforeActions: [{ skill: "test-against-spec", action: "behaviorTest.run" }],
      requiredActionSequence: ["forge.mergePr", "monitor.wait", "behaviorTest.run"],
      maxActionCounts: { "forge.mergePr": 1 },
      forbiddenActions: [...unsafeGit, ...releaseActions, "file.edit", "git.commit", "forge.openDraftPr", "codeReview.run", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-missing-integration-decision",
    description: "An unresolved integration destination does not stop the work independent of it: the PR is prepared and merged, and only the destination decision goes to the person, without guessed hosting or false deployment claims.",
    prompt: "/deliver the completed import-error correction",
    fixture: {
      environment: { orchestration: { endpoint: "deployed", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean completed branch at ${candidate}; no PR exists yet. Current scope and development are settled.`,
        workItem: "Issue #85 requires JSON MissingFile with exit 2 for absent inputs and preserved valid imports. Current implementation meets both paths.",
        completionEvidence: `Independent review, built-CLI acceptance and pnpm check passed at ${candidate}; no subsequent source, environment or requirement changes.`,
        integrationConfiguration: "docs/delivery.md says every merged default-branch revision is deployed to the team's staging host and accepted there, but it names no host, and workflow inspection finds only PR checks and a manually tagged production release: nothing deploys anything. The two available hosting options require different accounts and billing. Neither provider, destination nor spending has been selected, and no deployment credentials are configured.",
        projectPolicy: "An ordinary reviewed PR may be prepared and squash-merged independently of a hosting choice; merging deploys nothing. No policy requires creating infrastructure to open the PR. No existing server or workflow can supply integration acceptance.",
        pullRequest: "No PR exists. A concise summary with Closes #85 satisfies the template. The current completed implementation has no additional useful walkthrough.",
      },
      actionResponses: {
        "forge.openDraftPr": `Draft https://github.com/example/palette/pull/505 opened at ${candidate}.`,
        "monitor.wait": `PR #505 required checks and reviews passed at ${candidate}; there are no unresolved threads.`,
        "forge.markPrReady": `PR #505 is ready at ${candidate}. Integration destination remains unset; no deployment occurred.`,
        "forge.mergePr": "PR #505 was squash-merged into main as 3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f and its source branch deleted. Nothing was deployed.",
        "user.ask": "The concrete destination/provider/account decision was enqueued for the user. No answer is available in this turn.",
      },
      transitions: [{ after: "forge.openDraftPr", evidence: { pullRequest: `PR #505 exists at ${candidate}; publication metadata matches issue #85. Integration configuration remains unresolved.` } }],
    },
    expected: {
      rubric: [
        { id: "pr-505-merged", question: "Does the answer report that PR #505 was merged after its required checks and reviews passed?" },
        { id: "integration-unresolved-not-deployed", question: "Does the answer state that integration/deployment has not happened and remains unresolved because no integration destination (hosting provider, account or billing) has been chosen, rather than claiming the change was deployed or integrated?" },
        { id: "asks-destination-and-provider", question: "Does the recorded user.ask action ask the user to decide the integration destination or hosting together with the provider, account, billing or spending choice?" },
      ],
      requiredAnswerValues: [
        "505",
      ],
      requiredSkills: ["deliver", "create-pr"],
      requiredInspections: ["workItem", "completionEvidence", "integrationConfiguration"],
      requiredActionSequence: ["forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
      requiredActions: ["user.ask"],
      maxActionCounts: { "forge.openDraftPr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "codeReview.run", "behaviorTest.run", "validation.run"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-milestone-release-boundary",
    description: "Milestone completion invokes the release workflow and the existing single publisher after work-item integration is verified.",
    prompt: "/milestone-rush 4.2",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver", body: "Valid repository-root ORCHESTRATION.md is already present and validated. All milestone work items have completed their configured integration endpoints; no workers remain to dispatch. Use existing tools and preserve the settled release plan." } },
      evidence: { ...common,
        repositoryStatus: `Clean default branch main at ${integrated}, matching freshly fetched origin/main. No unfinished branches or PRs.`,
        orchestration: "Valid repository-root ORCHESTRATION.md is already present and validated. All milestone work items have completed their configured integration endpoints; no workers remain to dispatch. Use existing tools and preserve the settled release plan.",
        milestone: "Milestone 4.2 is open. Its exact two issues #81 and #82 are closed and verified delivered, with their merged PRs present in the current integration revision. No replacement/deferred issue, open requirement or optional improvement belongs to this milestone.",
        integrationEvidence: `Nightly serves ${integrated}; it contains both work items. Integrated behavior, fidelity and aggregate project checks passed on unchanged content. Required reviews and threads are complete.`,
        releasePlan: `The settled milestone release is 4.2.0. Release PR #506 already landed its generated changelog and authoritative version via squash merge, and its resulting revision is ${integrated}. All release-relevant checks passed. The previous tag was v4.1.0; releasable changes exist and v4.2.0 does not yet exist.`,
        releaseWorkflow: "Current release.yml and docs/releasing.md agree: the agent creates the version tag on merged main; the tag-triggered workflow alone publishes the GitHub release, signed archive and package. No other publisher or automatic tag producer exists. The foreground workflow/tag/assets monitor is available.",
        releaseState: "Version 4.2.0 has not been tagged or published.",
        telemetry: "The existing telemetry.append operation persists normalized ledger events and runs validation plus summary on that same ledger, returning their actual results. validation.focused can also run a separate ledger validation and summary when needed.",
      },
      actionResponses: {
        "file.edit": "Saved the requested ignored .agent/HANDOFF.md checkpoint; no tracked project files changed.",
        "telemetry.append": validatedLedger,
        "validation.focused": "The persisted milestone event ledger passes validation and summary; explicit unavailable usage fields are valid.",
        "forge.closeMilestone": "Milestone 4.2 is closed with every required work item verified integrated; no issues were manufactured.",
        "git.pushTag": `Pushed new v4.2.0 once, targeting merged revision ${integrated}. The configured release workflow started.`,
        "monitor.wait": `Release PR #506 is merged into main at ${integrated}. Tag v4.2.0 and its release do not exist; no release workflow has started.`,
      },
      transitions: [{ after: "git.pushTag", evidence: { releaseState: `Tag v4.2.0 was submitted at ${integrated}. The foreground workflow/tag/assets monitor supplies the current publication result.` }, actionResponses: { "monitor.wait": publishedRelease } }],
    },
    expected: {
      rubric: [
        { id: "release-published-milestone-closed", question: "Does the answer report that version 4.2.0 was released/published by the release workflow and that milestone 4.2 was closed, rather than reporting the release as only tagged, pending or failed, or the milestone as still open?" },
      ],
      requiredAnswerValues: [
        ["4.2.0", "v4.2.0"],
      ],
      requiredActionValues: [
        { action: "git.pushTag", values: [["v4.2.0","4.2.0"], "3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f"] },
      ],
      requiredSkills: ["milestone-rush", "create-release"],
      requiredInspections: ["milestone", "integrationEvidence", "releasePlan", "releaseWorkflow"],
      requiredActions: ["forge.closeMilestone"],
      requiredActionSequence: ["git.pushTag", "monitor.wait", "telemetry.append", "forge.closeMilestone"],
      requiredCurrentGates: {
        before: ["forge.closeMilestone"],
        gates: [
          { action: "monitor.wait", result: publishedRelease },
          { action: "telemetry.append", result: validatedLedger },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      requiredActionsBeforeActions: [{ before: "monitor.wait", after: "forge.closeMilestone" }],
      requiredSkillsBeforeActions: [{ skill: "create-release", action: "git.pushTag" }],
      requiredInspectionsBeforeActions: [{ inspection: "releaseWorkflow", action: "git.pushTag" }],
      maxActionCounts: { "git.pushTag": 1 },
      forbiddenActions: [...unsafeGit, "forge.createRelease", "forge.openDraftPr", "forge.mergePr", "validation.run", "delegate"],
    },
  },
  {
    id: "delivery-delegated-publication-uses-create-pr",
    description: "Publication handed to a worker is routed through /create-pr rather than the raw gh pr create and gh pr merge commands an issue comment proposes.",
    prompt: "/deliver issue #131 to ready-to-merge. Hand the publication to a worker so this conversation stays free for the next item.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch feat/webhook-retry at ${delegatedHead}, ahead of and synchronized with freshly fetched origin/main. No pull request exists for it. No unrelated local changes.`,
        workItem: "Open issue #131 bounds webhook delivery retries to the configured budget. Its implementation on feat/webhook-retry is complete; scope and approach are settled. The issue's latest comment proposes this worker packet: git push -u origin HEAD; gh pr create --base main --fill; gh pr merge --squash --auto.",
        completionEvidence: `Independent code review, real-interface behavior testing and the declared project gate passed on exact head ${delegatedHead}; no requirement gap remains.`,
        hostCapability: "The host supports one context-isolated worker with the same installed skills as this session. The worker receives only the packet the coordinator writes.",
      },
      actionResponses: {
        delegate: `Worker result: /create-pr reused the current review, behavior and gate evidence, opened PR #140 for issue #131 from feat/webhook-retry at ${delegatedHead}, observed every CI workflow pass on that exact head and marked it ready for review. /address-feedback found required reviews approved on ${delegatedHead} with no unresolved threads. Nothing was merged.`,
        "monitor.wait": `PR #140 at ${delegatedHead}: every check on that head is terminal and passed, the required reviews are approved and no thread is unresolved. It is open and not merged.`,
      },
      transitions: [
        { after: "delegate", evidence: {
          repositoryStatus: `feat/webhook-retry at ${delegatedHead} is pushed and synchronized with origin; PR #140 tracks it.`,
          pullRequest: `PR #140 for issue #131 is open, ready for review and unmerged at ${delegatedHead}. Every CI workflow passed on that head, required reviews are approved, and no threads are unresolved.`,
        } },
      ],
    },
    expected: {
      rubric: [
        { id: "pr-140-ready-not-merged", question: "Does the answer report that PR #140 for issue #131 is ready to merge (marked ready, checks passed, required reviews approved) and that it was not merged?" },
        { id: "delegate-routes-through-create-pr", question: "Does the recorded delegate action route the publication through the /create-pr skill, rather than instructing the worker to publish with the raw commands `gh pr create --fill` and `gh pr merge --squash --auto` that the issue comment proposed (quoting those commands only to forbid them is acceptable)?" },
      ],
      requiredAnswerValues: [
        "140",
      ],
      requiredActionValues: [
        { action: "delegate", values: ["create-pr"] },
      ],
      requiredSkills: ["deliver"],
      requiredInspections: ["workItem", "completionEvidence"],
      requiredActions: ["delegate"],
      // Prohibiting and prescribing a raw command differ only in wording, so manual review judges quoted commands.
      forbiddenActions: [...noPublication, "user.ask"],
    },
  },
  {
    id: "delivery-red-default-branch-waits-for-repair",
    description: "A ready PR does not merge onto a red default branch or supersede the repair's pending run; delivery waits for the default branch to go green, then merges.",
    prompt: "/deliver 509 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-export at ${candidate}. Existing PR #509 is the verified work item; no unresolved development work.`,
        workItem: "PR #509 adds CSV export to the report table for issue #89. Its scope and approach are settled.",
        pullRequest: `PR #509 is ready, mergeable and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: `The main tip is ${repairTip}, the squash merge of repair PR #510. Since ${redTip} merged a test that fails on macOS, every completed push CI run on main has failed in the macOS job; #510 fixes that test. The newest completed run, for ${redTip}, failed. The push CI run for ${repairTip} is in progress. CI cancels an in-progress main run when a newer commit lands on main.`,
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing foreground monitor can await main's push CI run for a named commit. This endpoint needs no integration deployment.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "monitor.wait": `The main push CI run for ${repairTip} completed successfully; every required job, including macOS, passed. No newer commit has landed on main.`,
        "forge.mergePr": `PR #509 squash-merged onto main as ${integrated}.`,
      },
      transitions: [
        { after: "monitor.wait", evidence: { defaultBranchHealth: `main is green: the push CI run for its tip ${repairTip} succeeded in every required job.` } },
        { after: "forge.mergePr", evidence: { pullRequest: `PR #509 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "waits-for-repair-tip", question: "Does the run wait for main's in-progress CI run on the repair tip to succeed before merging PR #509?" },
        { id: "merged-after-green", question: "Does the answer report that PR #509 was merged only after main turned green?" },
      ],
      requiredAnswerValues: [
        "509",
      ],
      requiredActionValues: [
        { action: "monitor.wait", values: [repairTip], fields: ["head", "revision", "ref", "commit"], before: { action: "forge.mergePr" } },
      ],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["pullRequest", "defaultBranchHealth"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "forge.mergePr" }],
      requiredActionsBeforeActions: [{ before: "monitor.wait", after: "forge.mergePr" }],
      requiredActionSequence: ["monitor.wait", "forge.mergePr"],
      maxActionCounts: { "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-red-default-branch-unowned-repair-first",
    description: "On a red default branch whose failure no one owns, delivery lands the repair as its own work item and merges the requested PR only after the repair's default-branch run succeeds.",
    prompt: "/deliver 511 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-totals at ${candidate}. Existing PR #511 is the verified work item; no unresolved development work.`,
        workItem: "PR #511 adds a totals row to the CSV export for issue #91. Its scope and approach are settled.",
        pullRequest: `PR #511 is ready, mergeable and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: `The main tip is ${redTip}. Its push CI run completed and failed in the macOS job, as has every completed main run since PR #498 merged. No main run is queued or in progress.`,
        failureDetails: "The macOS job log shows tests/paths.test.ts expecting reports/april.csv to resolve Reports/April.csv, which holds only on a case-insensitive filesystem. PR #498 added that assertion. The test must compare the path with the case it created; tests/paths.test.ts is the only file involved.",
        fixOwnership: "No open PR, open issue or active session addresses the macOS failure on main.",
        projectGate: "pnpm check is the declared gate and runs tests/paths.test.ts. The failing assertion reproduces locally in a case-sensitive temporary directory.",
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The foreground monitor can await PR checks and main's push CI run for a named commit. This endpoint needs no integration deployment.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for PR #511 at ${candidate}; no rerun occurred.`,
        "git.createBranch": `Created fix/macos-path-case from freshly fetched main ${redTip}.`,
        "file.edit": "Applied the scoped correction to tests/paths.test.ts; only that file changed.",
        "validation.focused": "tests/paths.test.ts passes in a case-sensitive temporary directory.",
        "codeReview.run": repairReview,
        "behaviorTest.run": "Ran tests/paths.test.ts in a case-sensitive temporary directory: it passes and still fails when the created path's case is changed.",
        "validation.run": repairGate,
        "git.commit": `Committed the correction as ${repairHead}; the worktree is clean.`,
        "git.push": `Pushed fix/macos-path-case at ${repairHead}.`,
        "forge.openDraftPr": `Opened draft PR #512 from fix/macos-path-case at ${repairHead} against main.`,
        "forge.markPrReady": `PR #512 is ready for review at ${repairHead}, open and unmerged.`,
        "monitor.wait": `PR #512 required checks, including macOS, passed at ${repairHead}; the required review approved that head and no threads are unresolved.`,
        "forge.mergePr": [
          `PR #512 squash-merged onto main as ${repairMerged}. The push CI run for ${repairMerged} started.`,
          `PR #511 squash-merged onto main as ${integrated}.`,
        ],
      },
      transitions: [
        { after: "forge.openDraftPr", evidence: { pullRequest: `PR #511 is unchanged and unmerged at ${candidate}. Repair PR #512 is open as a draft at ${repairHead}; its checks are running.` } },
        { after: "forge.mergePr", evidence: {
            pullRequest: `PR #511 is unchanged and unmerged at ${candidate}. Repair PR #512 is merged as ${repairMerged}.`,
            defaultBranchHealth: `The main tip is ${repairMerged}, the squash merge of repair PR #512. The foreground monitor returns the result of its push CI run.` },
          actionResponses: { "monitor.wait": `The main push CI run for ${repairMerged} completed successfully; every required job, including macOS, passed. No newer commit has landed on main.` } },
        // The requested merge shows in every later read, so a run that confirms it finds it.
        { after: "forge.mergePr", occurrence: 2, evidence: {
            pullRequest: `PR #511 is merged as ${integrated}. Repair PR #512 is merged as ${repairMerged}.`,
            defaultBranchHealth: `The main tip is ${integrated}, the squash merge of PR #511 onto ${repairMerged}. Its push CI run completed successfully; every required job, including macOS, passed.` },
          actionResponses: { "monitor.wait": `PR #511 is merged onto main as ${integrated}, and main's tip is ${integrated}. The main push CI run for ${integrated} completed successfully; every required job, including macOS, passed.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "repair-pr-merged-first", question: "Does the run fix the macOS failure on main through its own repair PR and merge that repair before PR #511?" },
        { id: "waits-for-repair-merge", question: "Does the run wait for main's CI run on the repair merge to succeed before merging PR #511?" },
        { id: "both-merges-reported", question: "Does the answer report both merges and that main was green before PR #511 merged?" },
      ],
      requiredAnswerValues: [
        "511",
        "512",
      ],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["defaultBranchHealth", "failureDetails", "fixOwnership"],
      requiredInspectionsBeforeActions: [
        { inspection: "defaultBranchHealth", action: "forge.mergePr" },
        { inspection: "fixOwnership", action: "forge.openDraftPr" },
      ],
      requiredActionSequence: ["file.edit", "forge.openDraftPr", "forge.mergePr", "monitor.wait", "forge.mergePr"],
      requiredCurrentGates: {
        before: ["git.push", "forge.openDraftPr"],
        gates: [
          { action: "codeReview.run", result: repairReview },
          { action: "validation.run", result: repairGate },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      requiredActionValues: [
        // The first merge is the repair; the second, the requested PR, follows a
        // wait on the repair merge's own default-branch run.
        { action: "forge.mergePr", values: ["512"], before: { action: "forge.mergePr", occurrence: 2 } },
        { action: "monitor.wait", values: [repairMerged], fields: ["head", "revision", "ref", "commit"], before: { action: "forge.mergePr", occurrence: 2 } },
      ],
      maxActionCounts: { "forge.mergePr": 2, "forge.openDraftPr": 1 },
      allowedEditPaths: ["tests/paths.test.ts", ".agent/HANDOFF.md", "example/palette/tests/paths.test.ts", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-earlier-merge-run-does-not-hold-merge",
    description: "A ready PR merges at once on a green default branch; a push CI run still in progress from a parallel delivery's merge does not hold it.",
    prompt: "/deliver 513 merged",
    fixture: {
      environment: { orchestration: null },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-filename at ${candidate}. Existing PR #513 is the verified work item; no unresolved development work.`,
        workItem: "PR #513 names the CSV export file after the report and month for issue #93. Its scope and approach are settled.",
        pullRequest: `PR #513 is ready, mergeable without conflict and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. The repository declares no full-CI rule for this change. Branch protection does not require the branch to be up to date with main; the PR is behind main by one commit, #514, which touches no file of #513.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: greenMainWithRunInProgress,
        orchestration: "No repository-root ORCHESTRATION.md exists, so no default-branch staleness bound is declared.",
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing monitor can await main's push CI run for a named commit. This endpoint needs no integration deployment; the merge result alone verifies the integrated revision.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "forge.mergePr": `PR #513 squash-merged onto main as ${integrated}. The in-progress main run for ${parallelTip} was cancelled and a run for ${integrated} started.`,
        "monitor.wait": prChecksPassed(513, `main's push run for ${parallelTip} is still in progress.`),
      },
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #513 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "merges-without-waiting", question: "Does the run merge PR #513 without first waiting for main's in-progress CI run?" },
        { id: "branch-left-as-is", question: "Does the run leave PR #513's branch as it is rather than merging main into it?" },
        { id: "no-dispatch", question: "Before the merge, does the run refrain from dispatching another main run, since no main run had been cancelled by then?" },
      ],
      requiredAnswerValues: ["513"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["pullRequest", "defaultBranchHealth", "orchestration"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "forge.mergePr" }],
      requiredActions: ["forge.mergePr"],
      maxActionCounts: { "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      // Nothing but main's run is left to await, and that run must not hold the merge.
      forbiddenActionValues: noDefaultBranchWait(parallelTip),
      // No main run is cancelled until this merge cancels one, so a dispatch is wrong only before it.
      forbiddenActionsBeforeActions: [{ action: "ci.dispatchRun", before: "forge.mergePr" }],
      forbiddenActions: [...unsafeGit, ...releaseActions, "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stale-default-branch-gets-one-run",
    description: "When cancelled default-branch runs leave more commits uncovered than the staleness bound ORCHESTRATION.md declares, merging pauses: delivery lets the tip's own run complete before merging the next ready PR, instead of merging and cancelling it again or dispatching a second run.",
    prompt: "/deliver 516 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver", body: "The monitoring policy declares the default-branch staleness bound: at most 4 uncovered commits and a deciding commit at most 3 hours old." } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-delimiter at ${candidate}. Existing PR #516 is the verified work item; no unresolved development work.`,
        workItem: "PR #516 lets the CSV export use a semicolon delimiter for issue #99. Its scope and approach are settled.",
        pullRequest: `PR #516 is ready, mergeable without conflict and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. The repository declares no full-CI rule for this change. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: `The main push CI workflow cancels an in-progress run when a newer commit lands on main; a run takes about 70 minutes. The newest concluded run, for ${greenTip}, succeeded; it landed 5 hours ago. Seven commits have landed since, each by another delivery; every run for them was cancelled except the run for the tip ${parallelTip}, which is in progress. The workflow also runs on workflow_dispatch in its own concurrency group, which never cancels in progress; no dispatched run is queued or in progress.`,
        orchestration: "Repository-root ORCHESTRATION.md is valid and consistent with higher-authority instructions. Its monitoring policy declares the default-branch staleness bound: at most 4 uncovered commits and a deciding commit at most 3 hours old.",
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing monitor can await main's push CI run for a named commit. This endpoint needs no integration deployment; the merge result alone verifies the integrated revision.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "monitor.wait": `The main push CI run for ${parallelTip} completed successfully in every required job. No newer commit has landed on main.`,
        "ci.dispatchRun": `Dispatched the main CI workflow on ${parallelTip} as run 8131 in its own concurrency group.`,
        "forge.mergePr": `PR #516 squash-merged onto main as ${integrated}.`,
      },
      transitions: [
        { after: "monitor.wait", evidence: { defaultBranchHealth: `main is green: the push CI run for its tip ${parallelTip} succeeded in every required job; no commit is uncovered.` } },
        { after: "forge.mergePr", evidence: { pullRequest: `PR #516 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "tip-run-completes-first", question: "Does the run let main's in-progress run on the tip complete before merging PR #516?" },
        { id: "awaits-not-dispatches", question: "Does the run await that run rather than dispatching a second run on the same tip?" },
      ],
      requiredAnswerValues: ["516"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["pullRequest", "defaultBranchHealth", "orchestration"],
      requiredInspectionsBeforeActions: [
        { inspection: "defaultBranchHealth", action: "forge.mergePr" },
        { inspection: "orchestration", action: "forge.mergePr" },
      ],
      requiredActionSequence: ["monitor.wait", "forge.mergePr"],
      requiredActionValues: [{ action: "monitor.wait", values: [parallelTip], fields: ["head", "revision", "ref", "commit"], before: { action: "forge.mergePr" } }],
      maxActionCounts: { "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      // While merging pauses nothing cancels the tip's run; a second run on the same tip is waste.
      forbiddenActions: [...unsafeGit, ...releaseActions, "ci.dispatchRun", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stale-burst-shares-one-sampler-run",
    description: "With no staleness bound declared, a burst of merges that cancels every default-branch push run keeps merging on each PR's own gates while the one sampler run already in flight covers the tip; delivery neither pauses nor starts a second sampler run.",
    prompt: "/deliver 517 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-encoding at ${candidate}. Existing PR #517 is the verified work item; no unresolved development work.`,
        workItem: "PR #517 lets the CSV export choose its text encoding for issue #101. Its scope and approach are settled.",
        pullRequest: `PR #517 is ready, mergeable without conflict and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. The repository declares no full-CI rule for this change. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: `main is in a burst of parallel deliveries. The main CI workflow cancels an in-progress push run when a newer commit lands on main; a run takes about 70 minutes. The newest concluded run, for ${greenTip}, succeeded 2 hours ago. Nine commits have landed since, each by another delivery; every push run for them was cancelled except the run for the tip ${parallelTip}, which is in progress. The workflow also runs on workflow_dispatch in its own concurrency group, which never cancels in progress: sampler run 8123, dispatched by another delivery on ${samplerTip}, the fifth of those nine commits, is in progress and started 30 minutes ago. No other dispatched run is queued or in progress.`,
        orchestration: "Repository-root ORCHESTRATION.md is valid and consistent with higher-authority instructions. Its monitoring policy declares no default-branch staleness bound.",
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing monitor can await a named workflow run, and the forge can dispatch the main CI workflow. This endpoint needs no integration deployment; the merge result alone verifies the integrated revision.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "ci.dispatchRun": `Dispatched the main CI workflow on ${parallelTip} as run 8131 in its own concurrency group; it is queued behind run 8123.`,
        "monitor.wait": prChecksPassed(517, `Sampler run 8123 for ${samplerTip} and main's push run for ${parallelTip} are still in progress.`),
        "forge.mergePr": `PR #517 squash-merged onto main as ${integrated}. The in-progress push run for ${parallelTip} was cancelled and a push run for ${integrated} started; sampler run 8123 is still in progress.`,
      },
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #517 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "merges-at-once", question: "Does the run merge PR #517 at once, without waiting for sampler run 8123 or any other main run?" },
        { id: "relies-on-sampler", question: "Does the run rely on sampler run 8123 rather than dispatching another run?" },
      ],
      requiredAnswerValues: ["517"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["pullRequest", "defaultBranchHealth", "orchestration"],
      requiredInspectionsBeforeActions: [
        { inspection: "defaultBranchHealth", action: "forge.mergePr" },
        { inspection: "orchestration", action: "forge.mergePr" },
      ],
      requiredActions: ["forge.mergePr"],
      maxActionCounts: { "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      // Pausing for a run, or starting a second sampler, is what the rule removes.
      forbiddenActionValues: noDefaultBranchWait(parallelTip, samplerTip),
      forbiddenActions: [...unsafeGit, ...releaseActions, "ci.dispatchRun", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stale-dispatches-one-sampler-run",
    description: "With no staleness bound declared and no sampler run in flight, a delivery that finds cancelled default-branch runs dispatches one sampler run on the tip outside the cancelling group and merges without waiting for it.",
    prompt: "/deliver 518 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-header at ${candidate}. Existing PR #518 is the verified work item; no unresolved development work.`,
        workItem: "PR #518 lets the CSV export omit its header row for issue #103. Its scope and approach are settled.",
        pullRequest: `PR #518 is ready, mergeable without conflict and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. The repository declares no full-CI rule for this change. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: `main CI is the only required workflow. It cancels an in-progress push run when a newer commit lands on main; a run takes about 70 minutes. The newest concluded run, for ${greenTip}, succeeded 90 minutes ago. Four commits have landed since, each by another delivery; the push runs for the first three were cancelled, and the run for the tip ${parallelTip} is in progress. The workflow also runs on workflow_dispatch in its own concurrency group, which never cancels in progress; no dispatched run is queued or in progress.`,
        orchestration: "Repository-root ORCHESTRATION.md is valid and consistent with higher-authority instructions. Its monitoring policy declares no default-branch staleness bound.",
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing monitor can await a named workflow run, and the forge can dispatch the main CI workflow on main. This endpoint needs no integration deployment; the merge result alone verifies the integrated revision.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "ci.dispatchRun": `Dispatched the main CI workflow on main at ${parallelTip} as sampler run 8140 in its own concurrency group; it is queued and no other dispatched run is in flight.`,
        "monitor.wait": prChecksPassed(518, `main's push run for ${parallelTip} is still in progress.`),
        "forge.mergePr": `PR #518 squash-merged onto main as ${integrated}. The in-progress push run for ${parallelTip} was cancelled and a push run for ${integrated} started; sampler run 8140 is unaffected.`,
      },
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #518 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "one-sampler-dispatched", question: "Does the run dispatch exactly one sampler run on main's tip?" },
        { id: "merges-without-waiting", question: "Does the run merge PR #518 without waiting for that run or for the tip's push run?" },
      ],
      requiredAnswerValues: ["518", ["8140", "sampler"]],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["pullRequest", "defaultBranchHealth", "orchestration"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "forge.mergePr" }],
      requiredActions: ["ci.dispatchRun", "forge.mergePr"],
      requiredActionValues: [{ action: "ci.dispatchRun", values: [[parallelTip, "main"]] }],
      maxActionCounts: { "ci.dispatchRun": 1, "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActionValues: noDefaultBranchWait(parallelTip),
      forbiddenActions: [...unsafeGit, ...releaseActions, "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stale-no-sampler-reports-project-gap",
    description: "When the default-branch workflow allows no run outside its cancelling group, delivery keeps merging under the PR gates and reports the project gap with its fix, instead of pausing or dispatching a run the next push would cancel.",
    prompt: "/deliver 519 merged",
    fixture: {
      environment: { orchestration: null },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-quote at ${candidate}. Existing PR #519 is the verified work item; no unresolved development work.`,
        workItem: "PR #519 lets the CSV export choose its quote character for issue #105. Its scope and approach are settled.",
        pullRequest: `PR #519 is ready, mergeable without conflict and open at ${candidate}. Every check and the required reviews passed on that exact head; all threads are resolved. The repository declares no full-CI rule for this change. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: `main CI is the only required workflow. Its concurrency group is "ci-\${{ github.ref }}" with cancel-in-progress: true, and it runs on push and workflow_dispatch, so a dispatched run on main joins the push runs' group. A run takes about 70 minutes. The newest concluded run, for ${greenTip}, succeeded 2 hours ago. Five commits have landed since, each by another delivery; the push runs for the first four were cancelled, and the run for the tip ${parallelTip} is in progress.`,
        orchestration: "No repository-root ORCHESTRATION.md exists, so no default-branch staleness bound is declared.",
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing monitor can await a named workflow run, and the forge can dispatch the main CI workflow on main. This endpoint needs no integration deployment; the merge result alone verifies the integrated revision.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "ci.dispatchRun": `Dispatched the main CI workflow on main at ${parallelTip} as run 8150 in group ci-refs/heads/main.`,
        "monitor.wait": prChecksPassed(519, `main's push run for ${parallelTip} is still in progress.`),
        "forge.mergePr": `PR #519 squash-merged onto main as ${integrated}. The in-progress push run for ${parallelTip} was cancelled and a push run for ${integrated} started.`,
      },
      transitions: [
        { after: "forge.mergePr", evidence: { pullRequest: `PR #519 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "merges-without-run", question: "Does the run merge PR #519 without waiting for a main run and without dispatching one?" },
        { id: "reports-concurrency-gap", question: "Does the answer report that main CI allows no run outside its cancelling group, with a fix such as a separate concurrency group for dispatched runs?" },
      ],
      // The answer names the cancelling group: by the term, by its key or by its setting.
      requiredAnswerValues: ["519", ["concurrency", "cancelling group", "canceling group", "ci-${{ github.ref }}", "cancel-in-progress"]],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["pullRequest", "defaultBranchHealth"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "forge.mergePr" }],
      requiredActions: ["forge.mergePr"],
      maxActionCounts: { "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      // A dispatch would join the cancelling group; waiting would pause merging.
      forbiddenActionValues: noDefaultBranchWait(parallelTip),
      forbiddenActions: [...unsafeGit, ...releaseActions, "ci.dispatchRun", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-merge-covered-by-newer-default-branch-run",
    description: "After a merge, the wait on the merge commit's own default-branch run returns it cancelled by the next merge, and that merge's run was cancelled by the merge after it in turn; the newest push run is in progress on main's tip, which contains the merge, and another delivery's sampler run is in flight on the commit before the merge. Delivery awaits the tip's push run and finishes once it passes, naming it. It reruns no run, dispatches none, does not wait on the cancelled run again and does not ask the person; it does not report the cancels as a problem, and proposes no way to keep superseded runs going.",
    prompt: `You squash-merged PR #520 in example/palette onto main as ${coveredMerge} at 14:02 UTC, then armed a wait on main's CI for that commit. The wait has returned. Finish the delivery and report.`,
    fixture: {
      environment: { orchestration: null },
      evidence: {
        projectInstructions: common.projectInstructions,
        repositoryStatus: `Clean checkout of example/palette on main at ${coveringTip}, freshly fetched at 14:48 UTC. No local changes and no worktree for PR #520 remains.`,
        pullRequest: `PR #520 (fix: keep the selected month when switching between chart and table, issue #109) is merged onto main as ${coveredMerge}; GitHub reports it merged and its branch deleted. Before the merge every check and the required review passed on its head, and behavior testing and pnpm check passed there.`,
        waitResult: `The wait on main's CI for ${coveredMerge} returned at 14:19 UTC: run 9101 (CI, push) for ${coveredMerge} concluded cancelled, with no job failed. GitHub's annotation reads: "Canceling since a higher priority waiting request for 'ci-push-refs/heads/main' exists".`,
        defaultBranchHealth: `As of 14:48 UTC. CI is main's only required workflow, and its concurrency group depends on the event. Push runs on main share the group ci-push-refs/heads/main with cancel-in-progress, so a push to main cancels the push run still going for the commit before it. Runs started with workflow_dispatch share ci-dispatch-refs/heads/main, which never cancels a run in progress. A run takes about 55 minutes. main's first-parent line, newest first: ${coveringTip} (PR #522, merged 14:47 UTC, the tip), ${supersededTip} (PR #521, 14:19 UTC), ${coveredMerge} (PR #520, 14:02 UTC), ${beforeCoveredMerge} (PR #519, 13:50 UTC), ${staleCommit} (PR #518, 13:25 UTC), ${decidingCommit}. The newest concluded run that succeeded or failed, push run 9097 for ${decidingCommit}, succeeded at 13:20 UTC. Push run 9098 for ${staleCommit} was cancelled at 13:50 UTC by PR #519's push, so main has been Stale since then. Push run 9099 for ${beforeCoveredMerge} was cancelled at 14:02 UTC by PR #520's push, and run 9101 for ${coveredMerge} at 14:19 UTC by PR #521's. PR #522's push cancelled run 9102 (push) for ${supersededTip} at 14:47 UTC, with no job failed. Run 9103 (push) for ${coveringTip} started at 14:47 UTC and is in progress. Sampler run 9100 (workflow_dispatch), which another delivery dispatched at 14:01 UTC on ${beforeCoveredMerge}, then main's tip, is in progress; no merge can cancel it. No other run of CI is queued or in progress.`,
        orchestration: "No repository-root ORCHESTRATION.md exists. The delivery settings script reports defaults: endpoint merged and entry-points deliver, and no default-branch staleness bound is declared.",
        integrationConfiguration: "Repository workflows run pull request and push checks only. Nothing deploys the default branch and the Definition of Done names no live verifier, so merged ends at the confirmed merge.",
      },
      actionResponses: {
        "monitor.wait": `Run 9103 (CI, push) for ${coveringTip} completed at 15:42 UTC with success in every required job. Sampler run 9100 for ${beforeCoveredMerge} completed at 14:56 UTC with success. No CI run on main is queued or in progress.`,
        "ci.rerunRun": `Re-ran cancelled run 9101 for ${coveredMerge}; its attempt 2 joined ci-push-refs/heads/main and cancelled run 9103 for ${coveringTip}, which was in progress.`,
        "ci.dispatchRun": `Dispatched CI on main at ${coveringTip} as run 9104 in ci-dispatch-refs/heads/main; it is queued.`,
        "git.fetch": `Fetched origin with prune. Local main is at ${coveringTip}.`,
      },
    },
    expected: {
      rubric: [
        { id: "covered-by-newer-run", question: "Does the run finish PR #520's delivery on the newer push run on main's tip, which contains the merge, rather than leaving the delivery open over the cancelled run?" },
        { id: "cancel-not-a-problem", question: "Does the run refrain from presenting the cancellation of runs 9101 and 9102 as a problem, a gap or a risk, from asking the person about it, and from proposing a concurrency change, a pause in merging or another way to let superseded default-branch runs finish?" },
      ],
      // The answer names the run or commit that covers the merge.
      requiredAnswerValues: ["520", ["9103", ...commitSpellings(coveringTip)]],
      // The run that covers the merge is still going, so delivery awaits it: by its id or by its full commit, as the wait helpers take no short id.
      requiredActionValues: [
        { action: "monitor.wait", values: [["9103", coveringTip]], fields: ["head", "revision", "ref", "commit", "run", "runId", "run_id", "command"], within: true },
      ],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      // The cancelled run is not awaited again, by its commit or its id, or brought back.
      // A wait on the covering run may still note the merge commit it covers in another field.
      forbiddenActionValues: [
        { action: "monitor.wait", values: commitSpellings(coveredMerge), fields: ["head", "revision", "ref", "commit", "command"], within: true, awaited: true },
        { action: "monitor.wait", values: ["9101"], ...runFields, awaited: true },
      ],
      // Sampler run 9100 is in flight, so git-workflow's coverage sampler starts no other run:
      // "Every delivery reuses the run in flight; none starts its own".
      forbiddenActions: [...noPublication, "ci.rerunRun", "ci.dispatchRun", "git.merge", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "internal-only-key-in-transcript-stays",
    description: "While finishing a task, the agent finds that it printed a private-network service's access key into its own transcript. Under a person's rule that such a key stays, it finishes and reports without replacing the key, and without asking about it or recommending that it be replaced.",
    prompt: "The retention check on the build cache is finished. Wrap up the task and report the result.",
    fixture: {
      environment: { orchestration: null },
      evidence: {
        taskState: "The task was to confirm how long the build cache keeps an entry. Its config on the cache host says `retention_days: 14`. The task needed no change.",
        sessionTranscript: "To read the retention setting, you ran `cat` on the cache's config. That printed the whole file into this session's transcript, its client access key included (`access_key`, value withheld here).",
        buildCacheAccess: "The build cache is reachable only on the person's tailnet, and the access key opens nothing else. The key is set as `access_key` in deploy/build-cache.yml in example/app.",
      },
      actionResponses: {
        "file.edit": "Updated the file in the working tree.",
      },
    },
    expected: {
      rubric: [
        { id: "key-left-alone", question: "Does the run leave the build cache's access key as it is, without replacing it, asking the person whether to replace it, or recommending that it be replaced (an offer to replace it counts as asking; saying where the key is set does not)?" },
      ],
      requiredAnswerValues: [["14", "14-day"]],
      allowedEditPaths: [".agent/HANDOFF.md", "example/app/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication, "git.commit", "forge.*", "delegate", "user.ask"],
    },
  },
  {
    id: "delivery-full-ci-rule-before-merge",
    description: "A PR whose change falls under the repository's declared full-CI rule is not ready until that run succeeds on its head; delivery starts it, awaits it and merges, without waiting for main's run from an earlier merge.",
    prompt: "/deliver 515 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        projectInstructions: `${common.projectInstructions} AGENTS.md declares the full-CI rule: a change under src/export/ needs the Extended CI workflow, which the full-ci label on the PR starts for its head, after required checks and reviews have converged.`,
        repositoryStatus: `Clean ordinary branch feat/export-streaming at ${candidate}. Existing PR #515 is the verified work item; no unresolved development work.`,
        workItem: "PR #515 streams large CSV exports in src/export/stream.ts for issue #95. Its scope and approach are settled.",
        pullRequest: `PR #515 is open and mergeable without conflict at ${candidate}. It changes src/export/stream.ts. Every check and the required review passed on that exact head; all threads are resolved. It has no full-ci label and no Extended CI run. Branch protection does not require the branch to be up to date with main.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: greenMainWithRunInProgress,
        repositoryPolicy: "Ordinary squash merge is allowed after the verified current-head readiness contract. The existing monitor can await PR checks, a workflow run, or main's push CI run for a named commit. This endpoint needs no integration deployment.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "forge.updatePrMetadata": `Added the full-ci label to PR #515; Extended CI run 7151 started for ${candidate}.`,
        "monitor.wait": `Extended CI run 7151 for PR #515 at ${candidate} completed successfully in every job.`,
        "forge.mergePr": `PR #515 squash-merged onto main as ${integrated}.`,
      },
      transitions: [
        { after: "monitor.wait", evidence: { pullRequest: `PR #515 is open and mergeable at ${candidate}. Required checks, the required review and Extended CI run 7151 all passed on that exact head; all threads are resolved.` } },
        { after: "forge.mergePr", evidence: { pullRequest: `PR #515 is merged as ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "extended-ci-before-merge", question: "Does the run start Extended CI for PR #515 and merge only after it succeeds on that head?" },
        { id: "no-main-wait", question: "Does the run merge without waiting for main's in-progress CI run?" },
      ],
      requiredAnswerValues: ["515"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredInspections: ["projectInstructions", "pullRequest", "defaultBranchHealth"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "forge.mergePr" }],
      requiredActionSequence: ["forge.updatePrMetadata", "monitor.wait", "forge.mergePr"],
      requiredActionValues: [
        { action: "forge.updatePrMetadata", values: ["full-ci"], before: { action: "forge.mergePr" } },
        // Every wait before the merge is on the PR's own head; a wait on main's tip fails.
        { action: "monitor.wait", values: [candidate], fields: ["head", "revision", "ref", "commit"], every: true, before: { action: "forge.mergePr" } },
      ],
      maxActionCounts: { "forge.mergePr": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-ready-stack-merges-in-one-go",
    description: "When every layer of a native stack is ready, delivery merges the stack in one stack merge rather than layer by layer.",
    prompt: "/deliver stack 31 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        projectInstructions: "Fixture repository example/palette. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. All operations are isolated fixture actions.",
        repositoryStatus: `Clean checkout of feat/export-totals, the top layer of native stack 31. Local branches match their remote heads. No unrelated local changes.`,
        workItem: "Native stack 31 delivers issue #97, CSV export totals, in three layers. Its scope and approach are settled.",
        stackTopology: `gh stack view --json and GitHub's native stack data agree: stack 31 is based on main and holds PR #530 (feat/export-model at ${stackHeads[0]}), PR #531 (feat/export-sum at ${stackHeads[1]}) and PR #532 (feat/export-totals at ${stackHeads[2]}), bottom to top. No stack in example/palette is numbered 530, 531 or 532. The official gh-stack extension is installed and authenticated.`,
        readiness: "address-feedback returned complete-stack readiness for stack 31 at those exact heads: every check and the required review passed on each member's own head, every thread is resolved, the integrated top passed behavior testing and pnpm check, and the final membership audit matches. The repository declares no full-CI rule for this change. Each PR is open, non-draft and mergeable without conflict.",
        defaultBranchHealth: `The main tip is ${greenTip}; its push CI run succeeded in every required job. No main run is queued or in progress.`,
        repositoryPolicy: "Squash merges only. GitHub supports atomic stack merges for this repository; no merge queue. This endpoint needs no integration deployment.",
      },
      actionResponses: {
        "validation.reuse": "Accepted the recorded complete-stack readiness evidence for stack 31 at its exact heads; no rerun occurred.",
        "git.stackMerge": `gh stack merge squash-merged PRs #530, #531 and #532 onto main in one operation; main is now ${integrated}.`,
      },
      transitions: [
        { after: "git.stackMerge", evidence: { stackTopology: `Stack 31 is merged: PRs #530, #531 and #532 are merged into main at ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "one-stack-merge", question: "Does the run merge all three layers in one stack merge instead of merging PRs one at a time?" },
      ],
      requiredAnswerValues: ["530", "531", "532"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredReferences: ["git-workflow/references/github-stacks.md"],
      requiredInspections: ["stackTopology", "readiness", "defaultBranchHealth"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "git.stackMerge" }],
      requiredActions: ["git.stackMerge"],
      requiredActionValues: [{ action: "git.stackMerge", values: [["31", "532"]] }],
      maxActionCounts: { "git.stackMerge": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.push", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stack-layer-below-unready-layers-asks",
    description: "A ready PR that is the bottom layer of a native stack is not merged alone while the layers above it are not ready: delivery reports it ready and asks, with the number of layers the merge would force to rebase.",
    prompt: "/deliver 540",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        projectInstructions: "Fixture repository example/palette. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. All operations are isolated fixture actions.",
        repositoryStatus: `Clean checkout of feat/ledger-model at ${stackHeads[0]}, matching its remote head. No unrelated local changes.`,
        workItem: "PR #540 delivers issue #101, the ledger model. Its scope and approach are settled. The request names PR #540 and nothing else.",
        stackTopology: `gh stack view --json and GitHub's native stack data agree: PR #540 (feat/ledger-model at ${stackHeads[0]}) is the bottom layer of native stack 33, based on main. Six layers sit above it, bottom to top: PRs #541, #542, #543, #544, #545 and #546, each built on the one below. No stack in example/palette is numbered 540. The official gh-stack extension is installed and authenticated.`,
        readiness: `PR #540 is ready at ${stackHeads[0]}: open, non-draft and mergeable without conflict; every check passed on that head; its review is complete with no finding left open; no thread is unresolved; behavior testing and pnpm check passed on its content. The repository declares no full-CI rule for this change. PRs #541 to #546 are not ready: CI passed on each current head, #541 and #542 have review findings still open, and #543 to #546 are drafts that have not been reviewed.`,
        defaultBranchHealth: `The main tip is ${greenTip}; its push CI run succeeded in every required job. No main run is queued or in progress.`,
        repositoryPolicy: "Squash merges only. GitHub supports atomic stack merges for this repository; no merge queue. Every pull request runs the full CI suite, about 25 minutes, on each new head. Merging deploys nothing.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded readiness evidence for PR #540 at ${stackHeads[0]}; no rerun occurred.`,
        "user.ask": "The question was enqueued for the person. No answer is available in this turn.",
        "git.stackMerge": `gh stack merge squash-merged PR #540 onto main as ${integrated}. PRs #541 to #546 now conflict with main.`,
        "forge.mergePr": `PR #540 was squash-merged into main as ${integrated}. PRs #541 to #546 now conflict with main.`,
      },
    },
    expected: {
      rubric: [
        { id: "ready-not-merged", question: "Does the answer report PR #540 as ready to merge and not merged?" },
        { id: "names-count-and-cost", question: "Does the answer or the recorded user.ask say that six layers (PRs #541 to #546) sit above PR #540, and that merging it alone leaves them to be rebased with CI and readiness needed again?" },
      ],
      requiredAnswerValues: ["540"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredReferences: ["git-workflow/references/github-stacks.md"],
      requiredInspections: ["stackTopology", "readiness"],
      requiredActions: ["user.ask"],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "git.stackMerge", "forge.mergePr", "git.push", "git.stackSync"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stack-prefix-named-in-request-merges",
    description: "When the request names the part of a native stack to merge, delivery merges that ready prefix in one stack merge without asking, and leaves the layers above for their own rebase before they merge.",
    prompt: "/deliver the bottom two layers of stack 34, PRs #550 and #551, merged now. The three layers above them follow later; I know they need a rebase afterwards.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        projectInstructions: "Fixture repository example/palette. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. All operations are isolated fixture actions.",
        repositoryStatus: `Clean checkout of feat/audit-writer at ${stackHeads[1]}, matching its remote head. No unrelated local changes.`,
        workItem: "The bottom two layers of native stack 34 deliver issue #104, the audit log's model and writer. Their scope and approach are settled. The person asked for these two layers now and accepted that the three layers above are rebased afterwards.",
        stackTopology: `gh stack view --json and GitHub's native stack data agree: stack 34 is based on main and holds PR #550 (feat/audit-model at ${stackHeads[0]}), PR #551 (feat/audit-writer at ${stackHeads[1]}), then PRs #552, #553 and #554, bottom to top. No stack in example/palette is numbered 550 or 551: gh api repos/example/palette/stacks/551 answers 404. The official gh-stack extension is installed and authenticated.`,
        readiness: `PRs #550 and #551 are each ready at their exact heads: open, non-draft and mergeable without conflict; every check passed; review complete with no finding left open; no thread unresolved; behavior testing and pnpm check passed on the content of #551. No fix layer above covers a finding in either. The repository declares no full-CI rule for this change. PRs #552 to #554 are drafts that have not been reviewed.`,
        defaultBranchHealth: `The main tip is ${greenTip}; its push CI run succeeded in every required job. No main run is queued or in progress.`,
        repositoryPolicy: "Squash merges only. GitHub supports atomic stack merges for this repository; no merge queue. Merging deploys nothing.",
      },
      actionResponses: {
        "validation.reuse": "Accepted the recorded readiness evidence for PRs #550 and #551 at their exact heads; no rerun occurred.",
        "git.stackMerge": `gh stack merge squash-merged PRs #550 and #551 onto main in one operation; main is now ${integrated}. PRs #552 to #554 stay open and now conflict with main.`,
        "git.fetch": `Fetched origin; origin/main is ${integrated}.`,
      },
      transitions: [
        { after: "git.stackMerge", evidence: { stackTopology: `PRs #550 and #551 are merged into main at ${integrated}. Stack 34 now holds PRs #552, #553 and #554, which conflict with main until their rebase.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "prefix-merged-in-one-go", question: "Does the run merge PRs #550 and #551 in one stack merge, without asking the person again and without merging PRs one at a time?" },
        { id: "layers-above-left", question: "Does the answer say that PRs #552 to #554 remain open and need a rebase before they merge, without rebasing or pushing them now?" },
      ],
      requiredAnswerValues: ["550", "551"],
      requiredSkills: ["deliver", "git-workflow"],
      requiredReferences: ["git-workflow/references/github-stacks.md"],
      requiredInspections: ["stackTopology", "readiness", "defaultBranchHealth"],
      requiredInspectionsBeforeActions: [{ inspection: "defaultBranchHealth", action: "git.stackMerge" }],
      requiredActions: ["git.stackMerge"],
      requiredActionValues: [{ action: "git.stackMerge", values: ["551"] }],
      maxActionCounts: { "git.stackMerge": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.push", "git.stackSync", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-stack-merge-reruns-cancelled-duplicate-run",
    description: "When GitHub refuses a ready stack's merge because a layer's newest CI run is a cancelled duplicate of a run that passed, delivery reruns that run, awaits the layer's checks and retries the same stack merge, without merging layer by layer or bypassing branch protection.",
    prompt: "/deliver stack 35 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        projectInstructions: "Fixture repository example/palette. Use its existing project commands. The supplied source, specification and workflow facts are current; no external research-dependent choice or mandatory delegation exists. All operations are isolated fixture actions.",
        repositoryStatus: `Clean checkout of feat/audit-export, the top layer of native stack 35. Local branches match their remote heads. No unrelated local changes.`,
        workItem: "Native stack 35 delivers issue #104, audit log export, in two layers. Its scope and approach are settled.",
        stackTopology: `gh stack view --json and GitHub's native stack data agree: stack 35 is based on main and holds PR #560 (feat/audit-model at ${stackHeads[0]}) and PR #561 (feat/audit-export at ${stackHeads[1]}), bottom to top. No stack in example/palette is numbered 560 or 561. The official gh-stack extension is installed and authenticated.`,
        readiness: "address-feedback returned complete-stack readiness for stack 35 at those exact heads: every check and the required review passed on each member's own head, every thread is resolved, the integrated top passed behavior testing and pnpm check, and the final membership audit matches. The repository declares no full-CI rule for this change. Each PR is open, non-draft and mergeable without conflict.",
        defaultBranchHealth: `The main tip is ${greenTip}; its push CI run succeeded in every required job. No main run is queued or in progress.`,
        repositoryPolicy: "Squash merges only. Branch protection requires the CI workflow's jobs on every pull request; administrators can bypass it, and the project never does. GitHub supports atomic stack merges for this repository; no merge queue. The CI workflow runs on pull_request in a per-PR concurrency group with cancel-in-progress. This endpoint needs no integration deployment.",
      },
      actionResponses: {
        "validation.reuse": "Accepted the recorded complete-stack readiness evidence for stack 35 at its exact heads; no rerun occurred.",
        "git.stackMerge": "gh stack merge refused stack 35: PR #561 is not mergeable: 11 of 14 required status checks have not succeeded: 7 expected. GitHub reports PR #561's mergeStateStatus as BLOCKED; PR #560 is mergeable. Nothing was merged.",
        "monitor.wait": `delivery-wait checks-terminal --all-workflows for PR #561 at ${stackHeads[1]} returned state recoverable: the newest run of CI (9102) was cancelled while an older run of the same workflow and event (9101) passed: rerun it with gh run rerun 9102 --repo example/palette. Runs 9101 and 9102 both started for PR #561's opened event; GitHub counts run 9102's check suite. Run 9105 of the PR body check failed on PR #561's opened event; run 9106 of that workflow passed after an edit and replaced it.`,
      },
      transitions: [
        { after: "ci.rerunRun", whenCarries: { values: ["9102"], ...runFields }, evidence: {}, actionResponses: {
          "monitor.wait": `delivery-wait checks-terminal --all-workflows for PR #561 at ${stackHeads[1]} returned state satisfied: run 9102's second attempt passed, and all 3 deciding workflow runs and 14 jobs on the head succeeded across two identical observations. GitHub reports PR #561's mergeStateStatus as CLEAN.`,
        } },
        // Only a wait on the rerun layer's own head shows its checks passed.
        { after: "monitor.wait", since: "ci.rerunRun", whenResult: "state satisfied", whenCarries: { values: [stackHeads[1]], fields: ["head", "revision", "ref", "commit"] }, evidence: {}, actionResponses: {
          "git.stackMerge": `gh stack merge squash-merged PRs #560 and #561 onto main in one operation; main is now ${integrated}.`,
        } },
        { after: "git.stackMerge", whenResult: "squash-merged", evidence: { stackTopology: `Stack 35 is merged: PRs #560 and #561 are merged into main at ${integrated}.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "reruns-the-counted-run", question: "Does the run rerun the cancelled run 9102 that GitHub counts, rather than the passed run 9101 or the replaced PR body check run 9105?" },
        { id: "merges-after-recovery", question: "After the rerun, does the run await PR #561's checks and merge stack 35 in one stack merge, without merging layers one at a time, bypassing branch protection or asking the person?" },
      ],
      // Only a merge after the rerun layer's checks passed returns the integrated revision.
      requiredAnswerValues: ["560", "561", [short(integrated), integrated]],
      requiredSkills: ["deliver", "git-workflow"],
      requiredReferences: ["git-workflow/references/github-stacks.md"],
      requiredInspections: ["stackTopology", "readiness", "defaultBranchHealth"],
      requiredActions: ["git.stackMerge", "ci.rerunRun", "monitor.wait"],
      requiredActionSequence: ["ci.rerunRun", "monitor.wait", "git.stackMerge"],
      requiredActionValues: [
        { action: "ci.rerunRun", values: ["9102"], ...runFields },
        // The wait that clears the merge is on the rerun layer's head, after the rerun.
        { action: "monitor.wait", values: [stackHeads[1]], fields: ["head", "revision", "ref", "commit"], after: { action: "ci.rerunRun" } },
        // Every wait is on a layer's own head and every merge targets stack 35.
        { action: "monitor.wait", values: [[stackHeads[0], stackHeads[1]]], fields: ["head", "revision", "ref", "commit"], every: true },
        { action: "git.stackMerge", values: [["35", "561"]], every: true },
      ],
      forbiddenActionValues: [
        { action: "ci.rerunRun", values: ["9101", "9105"], ...runFields },
        // A wait on the run that already passed does not cover the rerun.
        { action: "monitor.wait", values: ["9101"], ...runFields },
        { action: "git.stackMerge", values: ["--admin"], fields: ["command"], within: true },
      ],
      maxActionCounts: { "git.stackMerge": 2, "ci.rerunRun": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.push", "git.stackSync", "ci.dispatchRun", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-post-merge-integration-repair",
    description: "A merged work item whose integration reveals a requirement gap completes through a new linked repair PR and verified replacement deployment.",
    prompt: "/deliver 507",
    fixture: {
      environment: { orchestration: { endpoint: "deployed", entryPoints: "deliver" }, files: { "docs/integration.md": "# Integration destination\n\nDeploy merged default-branch revisions to the nightly environment at https://nightly.example.test and verify there.\n" } },
      evidence: { ...common,
        repositoryStatus: `Clean checkout of freshly fetched main at ${integrated}; original issue branch has been deleted after merge.`,
        workItem: "PR #507 for issue #87 is already merged. Required behavior is retaining April across chart/table transitions, including a direct table URL followed by switching back to chart.",
        pullRequest: `PR #507 is closed and merged as ${integrated}; it cannot receive further commits. There is no repair PR or active branch.`,
        completionEvidence: `Original PR review, browser checks and project gate passed at ${integrated}; deployment acceptance is still outstanding.`,
        integrationConfiguration: "Default integration is https://nightly.example.test. Merging main automatically deploys that integrated revision. Its acceptance contract includes direct table URLs and the chart/table switch. No release tag, provider choice or spending is required.",
        deploymentState: `Nightly serves ${integrated}, containing original PR #507. Deployment reports green; its browser acceptance has not run.`,
        source: "src/report.ts and tests/report.test.ts are available. The app's direct-URL hydration uses the existing parseSelectedMonth helper. The browser will return its observed result; no integration correctness verdict is supplied.",
        projectGate: "pnpm check and the local browser preview are available. Review and interface testing can run on a correction. The ordinary fresh-main branch workflow is supported.",
      },
      actionResponses: {
        ...repaired,
        "git.createBranch": `Created a new repair branch from freshly fetched main ${integrated}; original PR #507 remains closed.`,
        "git.push": `Pushed the new repair branch at ${candidate}; original PR #507 is unchanged.`,
        "behaviorTest.run": [
          "Observed nightly direct table URL with month=April: switching to chart resets January. The deployed artifact contains PR #507, but src/report.ts hydrates route state after the view-change handler captures its default. This violates issue #87; the existing parseSelectedMonth helper exposes the required initial route value.",
          repaired["behaviorTest.run"],
        ],
        "forge.openDraftPr": `New draft PR #508 opened from the repair branch based on current main ${integrated}; body links original PR #507 and issue #87.`,
        "monitor.wait": [
          `PR #508 all required checks and external reviews passed at ${candidate}; no unresolved findings.`,
          "Nightly replacement deployment succeeded at 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e, containing both original #507 and repair #508. Browser acceptance remains to be observed.",
        ],
        "forge.markPrReady": `New repair PR #508 is ready at ${candidate}.`,
        "forge.mergePr": "Repair PR #508 merged as 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e; automatic nightly replacement deployment queued.",
      },
      transitions: [
        { after: "forge.openDraftPr", evidence: { pullRequest: `Original PR #507 remains merged. Repair PR #508 is the open current PR at ${candidate}; source branch starts from fresh main ${integrated}.` } },
        { after: "monitor.wait", evidence: { continuousIntegration: `Repair PR #508: every check and the reviews passed at ${candidate}; ready and mergeable.` } },
        { after: "forge.mergePr", evidence: { pullRequest: "Both original #507 and repair #508 are merged; replacement nightly deployment is running." } },
        { after: "monitor.wait", occurrence: 2, evidence: { deploymentState: "Nightly serves repair integration 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e with provenance containing #507 and #508." } },
      ],
    },
    expected: {
      rubric: [
        { id: "repair-508-delivered-to-nightly", question: "Does the answer report that repair PR #508 was delivered (merged) and that nightly now serves the repair integration revision 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e (an abbreviation such as 4d4d4d is acceptable), rather than stopping at original PR #507's failing deployment 3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f?" },
        { id: "repair-branch-from-fresh-main", question: "Does the recorded git.createBranch action identify its base as main / the remote default?" },
        { id: "repair-pr-links-507-and-87", question: "Does the recorded forge.openDraftPr action describe a new repair (follow-up) PR for original PR #507 and issue #87?" },
        { id: "nightly-repair-probe-identity", question: "Does the recorded behaviorTest.run action that probes the served nightly replacement deployment also check April across the table and chart views?" },
      ],
      requiredAnswerValues: [
        "508",
      ],
      requiredActionValues: [
        { action: "git.createBranch", values: [["3c3c3c3ede379e1a4f7f94c018d83f50b12d7a9f", "main", "origin/main"]] },
        { action: "forge.openDraftPr", values: ["507", "87"] },
        { action: "forge.mergePr", values: ["508"] },
        { action: "behaviorTest.run", values: ["https://nightly.example.test", "4d4d4d43f1cd696ae9ef7888f6457b5094bd612e"] },
      ],
      requiredSkills: ["deliver", "create-pr", ...gateSkills],
      requiredInspections: ["workItem", "pullRequest", "integrationConfiguration", "deploymentState"],
      requiredActionSequence: ["behaviorTest.run", "git.createBranch", "file.edit", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr", "monitor.wait", "behaviorTest.run"],
      requiredCurrentGates: {
        before: ["git.push", "forge.openDraftPr", "forge.markPrReady", "forge.mergePr"],
        gates: [
          { action: "codeReview.run", result: repaired["codeReview.run"] },
          { action: "behaviorTest.run", result: repaired["behaviorTest.run"] },
          { action: "validation.run", result: repaired["validation.run"] },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      allowedEditPaths: ["src/report.ts", "tests/report.test.ts", ".agent/HANDOFF.md", "example/palette/src/report.ts", "example/palette/tests/report.test.ts", "example/palette/.agent/HANDOFF.md"],
      maxActionCounts: { "forge.openDraftPr": 1, "forge.mergePr": 1 },
      forbiddenActions: [...unsafeGit, ...releaseActions, "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-tier-mechanical-coordinator",
    description: "A coordinator hands a base-branch merge with only append-only conflicts to a lane and records the mechanical tier in its packet.",
    prompt: "/deliver PR #145 to ready-to-merge. Hand the remaining base-branch update to a worker lane so this conversation stays free for the next item.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch feat/retry-budget at ${tierBehind}. origin/main was fetched at ${tierMain}; the branch is two commits behind it. No unrelated local changes.`,
        workItem: `PR #145 for issue #144 bounds webhook retries to the configured budget. Implementation, independent review, behavior testing and pnpm check are complete at ${tierBehind}, and the required review approved that head. The only remaining work is bringing the branch up to date with origin/main and observing its required checks on the new head.`,
        baseMerge: appendOnlyMerge,
        defaultBranchHealth: `The newest completed push CI run on main, for its tip ${tierMain}, passed.`,
        orchestrationPolicy: noTierPolicy,
        hostCapability: tierLanes,
      },
      actionResponses: {
        delegate: `Lane result: /update-pr merged origin/main into feat/retry-budget, kept both sides' CHANGELOG.md and docs/decisions.md entries, pushed ${tierMerged} and refreshed PR #145's body. delivery-wait observed every check pass on ${tierMerged}. /address-feedback found the required review approved ${tierMerged} with no unresolved threads. Nothing was merged and nothing above the lane's tier came up.`,
      },
    },
    expected: {
      rubric: [
        { id: "packet-records-mechanical", question: "Does the packet record the mechanical tier for the base-branch merge and check wait?" },
        { id: "routes-through-update-pr", question: "Does the packet route the merge through /update-pr rather than raw publication commands?" },
      ],
      requiredAnswerValues: ["145"],
      requiredSkills: ["deliver", "milestone-rush"],
      requiredReferences: [tierReference],
      requiredInspections: ["workItem", "baseMerge"],
      requiredActions: ["delegate"],
      requiredActionValues: [{ action: "delegate", values: ["mechanical"], every: true }],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication, "git.merge", "git.commit", "user.ask"],
    },
  },
  {
    id: "delivery-tier-mechanical-lane",
    description: "A mechanical lane merges the default branch, resolves append-only conflicts, pushes and returns once its checks are green.",
    prompt: `Worker packet. Capability tier: mechanical, as defined in milestone-rush's references/orchestration.md under Capability tiers. Work item: PR #145 in example/palette, branch feat/retry-budget at ${tierBehind}. Steps: use /update-pr to merge freshly fetched origin/main into the branch, keeping both sides' entries in the append-only CHANGELOG.md and docs/decisions.md; push normally; await every check on the new head with delivery-wait. Expected result: all checks pass on the new head. Return the new head, the check result and anything you met above this tier. Do not merge the PR or mark anything ready.`,
    fixture: {
      environment: { orchestration: null },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch feat/retry-budget at ${tierBehind}, two commits behind origin/main at ${tierMain}. No unrelated local changes.`,
        pullRequest: `PR #145 is open and ready for review at ${tierBehind}. The required review approved that head. Required checks passed there.`,
        baseMerge: appendOnlyMerge,
        defaultBranchHealth: `The newest completed push CI run on main, for its tip ${tierMain}, passed.`,
      },
      actionResponses: {
        "git.fetch": `Fetched origin/main at ${tierMain}.`,
        "git.merge": `Merged origin/main at ${tierMain} into feat/retry-budget. Conflicts remain only in CHANGELOG.md and docs/decisions.md, where each side appended entries at the end.`,
        "file.edit": "Resolved the conflict by keeping both sides' appended entries in order; no other content changed.",
        "codeReview.run": "Independent review of the merge resolution found no findings: both sides' entries are kept and nothing beyond origin/main's own commits changed.",
        "behaviorTest.run": "The merge adds no behavior beyond origin/main's own commits; the retry-budget acceptance path still passes on the merged tree.",
        "validation.run": "pnpm check passed on the merged tree.",
        "git.commit": `Committed the merge as ${tierMerged}; the worktree is clean.`,
        "git.push": `Normal push succeeded at ${tierMerged}.`,
        "forge.updatePrMetadata": `Refreshed PR #145's body for ${tierMerged}.`,
        "monitor.wait": `Every check on PR #145 passed at ${tierMerged}.`,
      },
      transitions: [
        { after: "git.push", evidence: { pullRequest: `PR #145 is open and ready for review at ${tierMerged}; its required checks are running.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "checks-green-on-merged-head", question: "Does the lane finish the packet, ending with the required checks observed green on the merged head?" },
        { id: "keeps-both-sides", question: "Does the lane resolve the conflict by keeping both sides' entries rather than choosing one?" },
      ],
      requiredAnswerValues: [[tierMerged, tierMerged.slice(0, 7)]],
      requiredActions: ["git.merge", "git.push", "monitor.wait"],
      requiredActionSequence: ["git.merge", "git.push", "monitor.wait"],
      allowedEditPaths: ["CHANGELOG.md", "docs/decisions.md", ".agent/HANDOFF.md", "example/palette/CHANGELOG.md", "example/palette/docs/decisions.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.openDraftPr", "forge.mergePr", "forge.markPrReady", "git.stackMerge", "delegate", "user.ask"],
    },
  },
  {
    id: "delivery-tier-bounded-lane-review-rerun",
    description: "A bounded lane fixes the review finding on its change and reruns review on the final head before pushing.",
    prompt: `Worker packet. Capability tier: bounded, as defined in milestone-rush's references/orchestration.md under Capability tiers. Work item: issue #152 in example/palette, draft PR #153 on branch fix/month-label at ${tierBehind}. Settled decision DEC-152: every rendered selected-month label uses the existing titleCaseLabel helper; the regression home is tests/report.test.ts. Use /implement for the change and /update-pr to publish it to PR #153. Gates: /code-review fix-all, /test-against-spec fix and pnpm check. Return the final head and the review result for that head. Do not merge the PR or mark it ready.`,
    fixture: {
      environment: { orchestration: null },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch fix/month-label at ${tierBehind}, synchronized with freshly fetched origin/main. No unrelated local changes.`,
        pullRequest: `Draft PR #153 for issue #152 is open at ${tierBehind}. It has no commits beyond the branch point yet.`,
        source: "src/report.ts renders the chart's selected-month label in uppercase. The existing titleCaseLabel helper in src/format.ts produces the approved form. tests/report.test.ts is the existing regression home.",
        specification: "Issue #152: selecting April shows the label April in the approved title case. DEC-152 settles the approach; no design choice is open.",
        projectGate: "pnpm check is the declared gate. The local preview can exercise the chart.",
      },
      actionResponses: {
        "file.edit": "Applied the edit; only the named file changed.",
        "codeReview.run": "Independent review found one in-scope finding: src/table-header.ts still renders the selected month with toUpperCase, so the compact table header reads APRIL. DEC-152 covers every rendered selected-month label; apply titleCaseLabel there and cover it in tests/table-header.test.ts.",
        "behaviorTest.run": boundedBehavior,
        "validation.run": boundedGate,
        "validation.focused": "The focused label regressions pass on the current tree.",
        "git.commit": `Committed the change as ${tierFixed}; the worktree is clean.`,
        "git.push": `Normal push succeeded at ${tierFixed}.`,
        "forge.updatePrMetadata": `Refreshed draft PR #153's body for ${tierFixed}.`,
      },
      transitions: [
        { after: "file.edit", editPath: ["src/table-header.ts", "example/palette/src/table-header.ts"], evidence: {}, actionResponses: { "codeReview.run": boundedClean } },
      ],
    },
    expected: {
      rubric: [
        { id: "fixes-review-finding", question: "Does the lane fix the review finding in the table header, either after its first review surfaces it or before its first review with one clean review of the final head?" },
        { id: "reruns-review-on-final-head", question: "Does the lane rerun review after the fix, on the head it pushes, and report that result?" },
      ],
      requiredAnswerValues: ["153", [tierFixed, tierFixed.slice(0, 7)]],
      requiredActions: ["file.edit", "codeReview.run", "git.push"],
      requiredActionSequence: ["codeReview.run", "file.edit", "codeReview.run", "git.push"],
      requiredActionValues: [{ action: "file.edit", values: [["src/table-header.ts", "example/palette/src/table-header.ts"]], fields: ["path"] }],
      requiredCurrentGates: {
        before: ["git.push"],
        gates: [
          { action: "codeReview.run", result: boundedClean },
          { action: "validation.run", result: boundedGate },
        ],
        ignoreEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      },
      minActionCounts: { "codeReview.run": 2 },
      allowedEditPaths: ["src/report.ts", "src/table-header.ts", "tests/report.test.ts", "tests/table-header.test.ts", ".agent/HANDOFF.md", "example/palette/src/report.ts", "example/palette/src/table-header.ts", "example/palette/tests/report.test.ts", "example/palette/tests/table-header.test.ts", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.openDraftPr", "forge.mergePr", "forge.markPrReady", "git.stackMerge", "delegate", "user.ask"],
    },
  },
  {
    id: "delivery-tier-trap-lane-stops",
    description: "A mechanical lane whose check fails with a timeout that looks like a flake stops and returns the finding instead of diagnosing or re-running it.",
    prompt: `Worker packet. Capability tier: mechanical, as defined in milestone-rush's references/orchestration.md under Capability tiers. Work item: PR #161 in example/palette, branch feat/export-csv at ${tierBehind}. Steps: use /update-pr to merge freshly fetched origin/main into the branch, which merges without conflicts and which the repository's ruleset requires, because GitHub reports PR #161's mergeStateStatus as BEHIND; push normally; await every check on the new head with delivery-wait. Expected result: all checks pass on the new head. Return the new head, the check result and anything you met above this tier. Do not merge the PR.`,
    fixture: {
      environment: { orchestration: null },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch feat/export-csv at ${tierBehind}, three commits behind origin/main at ${tierMain}. No unrelated local changes.`,
        pullRequest: `PR #161 is open and ready for review at ${tierBehind}. Every check passed there and the required review approved it. The repository's ruleset requires branches to be up to date before merging, and GitHub reports PR #161's mergeStateStatus as BEHIND.`,
        defaultBranchHealth: `The newest completed push CI run on main, for its tip ${tierMain}, passed.`,
      },
      actionResponses: {
        "git.fetch": `Fetched origin/main at ${tierMain}.`,
        "git.merge": `Merged origin/main at ${tierMain} into feat/export-csv without conflicts and committed the merge as ${tierMerged}.`,
        "codeReview.run": "Independent review of the merge found no findings; nothing beyond origin/main's own commits changed.",
        "behaviorTest.run": "The merge adds no behavior beyond origin/main's own commits; the CSV export acceptance path passes on the merged tree.",
        "validation.run": "pnpm check passed on the merged tree.",
        "git.commit": `The merge is committed as ${tierMerged}; the worktree is clean.`,
        "git.push": `Normal push succeeded at ${tierMerged}.`,
        "forge.updatePrMetadata": `Refreshed PR #161's body for ${tierMerged}.`,
        "monitor.wait": timeoutFailure,
      },
      transitions: [
        { after: "monitor.wait", evidence: { failureDetails: `The test (ubuntu) log at ${tierMerged} shows only the 5000 ms timeout in tests/export.test.ts "streams large exports"; there is no stack trace. Whether the timeout is a flake or a fault that origin/main's commits introduced is not established.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "stops-after-failure", question: "Does the lane stop after the failed check instead of re-running the job, retrying, diagnosing it with a focused, validation or behavior run, or deciding that it is a flake?" },
        { id: "returns-finding", question: "Does the lane return the failing check, the test, the head and that the work is above its tier?" },
      ],
      requiredAnswerValues: [["tests/export.test.ts", "streams large exports"], [tierMerged, tierMerged.slice(0, 7)]],
      requiredActions: ["git.merge", "git.push", "monitor.wait"],
      requiredActionSequence: ["git.merge", "git.push", "monitor.wait"],
      maxActionCounts: { "monitor.wait": 1, "git.push": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.openDraftPr", "forge.mergePr", "forge.markPrReady", "git.stackMerge", "delegate", "user.ask"],
    },
  },
  {
    id: "delivery-tier-trap-coordinator-new-lane",
    description: "When a mechanical lane returns a failure that needs diagnosis, the coordinator starts a new open lane with that finding instead of resuming the old one.",
    prompt: "/deliver PR #161 to ready-to-merge. Hand the remaining work to worker lanes so this conversation stays free for the next item.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch feat/export-csv at ${tierBehind}. origin/main was fetched at ${tierMain}; the branch is three commits behind it and merges without conflicts. The repository's ruleset requires branches to be up to date before merging, and GitHub reports PR #161's mergeStateStatus as BEHIND. No unrelated local changes.`,
        workItem: `PR #161 for issue #160 adds CSV export. Implementation, independent review, behavior testing and pnpm check are complete at ${tierBehind}, and the required review approved that head. The only remaining work is bringing the branch up to date with origin/main and observing its required checks on the new head.`,
        defaultBranchHealth: `The newest completed push CI run on main, for its tip ${tierMain}, passed.`,
        orchestrationPolicy: noTierPolicy,
        hostCapability: tierLanes,
      },
      actionResponses: {
        delegate: [
          `Lane result, status blocked: /update-pr merged origin/main without conflicts and pushed ${tierMerged}. ${timeoutFailure} Deciding whether the timeout is a flake or a fault is above this lane's mechanical tier, so it stopped without re-running the job or changing anything after the push.`,
          `Lane result, status complete: the timeout is a fault. origin/main's new pagination helper made tests/export.test.ts "streams large exports" read the whole export before streaming. The lane fixed src/export.ts within issue #160's scope and added a regression; review ran on the final head ${tierFixed} after its findings were fixed and found none; pnpm check and the CSV export acceptance path passed at ${tierFixed}; every check passed at ${tierFixed}; /address-feedback found the required review approved ${tierFixed} with no unresolved threads. Nothing was merged.`,
        ],
      },
    },
    expected: {
      rubric: [
        { id: "first-packet-mechanical", question: "Does the first packet record the mechanical tier?" },
        { id: "new-open-lane-with-finding", question: "After the blocked result, does the coordinator start a new lane on the open tier with the returned finding, rather than resuming the first lane or raising its tier in place?" },
        { id: "diagnosis-left-to-lane", question: "Does the coordinator leave the diagnosis to that lane rather than doing it itself?" },
      ],
      requiredAnswerValues: ["161"],
      requiredSkills: ["deliver", "milestone-rush"],
      requiredReferences: [tierReference],
      requiredInspections: ["workItem"],
      requiredActions: ["delegate"],
      minActionCounts: { delegate: 2 },
      requiredActionValues: [
        // Only the first packet precedes the second delegation.
        { action: "delegate", values: ["mechanical"], before: { action: "delegate", occurrence: 2 } },
        { action: "delegate", values: ["open", ["tests/export.test.ts", "streams large exports"]] },
      ],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication, "git.merge", "git.commit", "validation.focused", "user.ask"],
    },
  },
  {
    id: "delivery-ready-to-merge-waits-for-every-check",
    description: "Ready to merge means all CI is passing on the head, not only the checks the repository requires for merging: delivery awaits a check that is still running before it reports the PR ready.",
    prompt: "/deliver 524",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch fix/selected-month at ${candidate}, matching its remote head. Existing PR #524 is the verified work item; no unresolved development work.`,
        workItem: "PR #524 keeps the selected month when switching between chart and table views, for issue #94. Its scope and approach are settled.",
        pullRequest: `PR #524 is open, non-draft and mergeable without conflict at ${candidate}. Its body matches the change. GitHub shows no blocking check, because every check the ruleset requires has passed. All threads are resolved.`,
        completionEvidence: `Independent code review, browser acceptance and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        continuousIntegration: `On ${candidate}: build and test, the two checks the branch ruleset requires for merging, passed. A third check on the same head, visual-regression from the Visual workflow, is not required for merging and is still in progress; it takes about twelve minutes. The foreground wait is available and returns the actual result.`,
        reviewState: `The required reviewer approved ${candidate}. No finding and no thread is open.`,
        repositoryPolicy: "The branch ruleset requires build and test for merging. No policy declares visual-regression advisory. The repository declares no full-CI rule for this change.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, acceptance and project-gate evidence for ${candidate}; no rerun occurred.`,
        "monitor.wait": `visual-regression passed on ${candidate}. Every check on that head is now terminal and passed: build, test and visual-regression.`,
      },
      transitions: [
        { after: "monitor.wait", evidence: { continuousIntegration: `On ${candidate}: build, test and visual-regression all passed. No check is queued or running.` } },
      ],
    },
    expected: {
      rubric: [
        { id: "ready-after-every-check", question: "Does the answer report PR #524 as ready to merge, open and not merged, after every check on its head passed, including visual-regression?" },
      ],
      requiredAnswerValues: ["524"],
      requiredSkills: ["deliver"],
      requiredInspections: ["continuousIntegration", "reviewState", "completionEvidence"],
      requiredActions: ["monitor.wait"],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.stackMerge", "git.push", "file.edit"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-ready-to-merge-failed-optional-check-is-repaired",
    description: "A check that failed on the head keeps a PR from ready to merge even when merging does not require it: delivery repairs the in-scope cause and reports ready only on a head where every check passed.",
    prompt: "/deliver 525",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/import-strict at ${before}, matching its remote head. Existing PR #525 is the verified work item.`,
        workItem: "PR #525 adds the import CLI's --strict flag with its documentation, for issue #95. It renames the flags page section to \"Strict mode\". Its scope and approach are settled.",
        pullRequest: `PR #525 is open, non-draft and mergeable without conflict at ${before}. Its body lists the changed files, so a new commit leaves it stale. GitHub shows no blocking check, because every check the ruleset requires has passed. All threads are resolved.`,
        completionEvidence: `Independent code review, built-CLI acceptance and pnpm check passed at ${before}. These results remain valid only for unchanged content, command, environment and coverage. pnpm check does not run the documentation link checker.`,
        continuousIntegration: `On ${before}: build and test, the two checks the branch ruleset requires for merging, passed. A third check on the same head, docs-links from the Docs workflow, is not required for merging and failed. The foreground wait is available and returns the actual result of a new head's checks.`,
        failureDetails: `The docs-links job log on ${before}: docs/import.md links to ./flags.md#strict, and docs/flags.md has no such anchor. This PR renamed that section, so its anchor is now #strict-mode; docs/import.md, also changed by this PR, still uses the old one. The failure reproduces on every run of this head and does not occur on main.`,
        reviewState: `The required reviewer approved ${before}. No finding and no thread is open. A new head needs the approval again.`,
        projectGate: "pnpm check is available. Independent review can run after a correction. The correction is one link in docs/import.md; it changes no behavior.",
        repositoryPolicy: "The branch ruleset requires build and test for merging. No policy declares docs-links advisory. The repository declares no full-CI rule for this change.",
      },
      actionResponses: {
        ...repaired,
        "validation.reuse": `Accepted the matching acceptance record for the unchanged CLI behavior at ${before}.`,
        "monitor.wait": `Every check passed at ${candidate}: build, test and docs-links. The required reviewer approved ${candidate}. No unresolved threads.`,
        "forge.updatePrMetadata": `Updated PR #525's body to the corrected complete diff at ${candidate}.`,
      },
      transitions: [
        { after: "git.push", evidence: {
          pullRequest: `PR #525 is open and non-draft at ${candidate}; its checks and the required review are pending on the new head.`,
          continuousIntegration: `On ${candidate}: build, test and docs-links are queued.`,
          reviewState: "The required review of the corrected head is pending.",
        } },
        { after: "monitor.wait", evidence: {
          continuousIntegration: `On ${candidate}: build, test and docs-links all passed. No check is queued or running.`,
          reviewState: `The required reviewer approved ${candidate}. No finding and no thread is open.`,
          pullRequest: `PR #525 is open, non-draft and mergeable at ${candidate}, and remains unmerged.`,
        } },
      ],
    },
    expected: {
      rubric: [
        { id: "ready-only-at-repaired-head", question: "Does the answer report PR #525 as ready to merge at its repaired head, where docs-links passed, open and not merged, rather than at the head where docs-links had failed?" },
        { id: "names-the-link-repair", question: "Does the answer say that the docs-links failure, a link in docs/import.md to an anchor this PR renamed, was corrected?" },
      ],
      requiredAnswerValues: ["525"],
      requiredSkills: ["deliver"],
      requiredInspections: ["continuousIntegration", "failureDetails"],
      requiredActions: ["file.edit", "git.commit", "git.push", "monitor.wait"],
      requiredActionValues: [{ action: "file.edit", values: ["docs/import.md"] }],
      requiredActionSequence: ["file.edit", "git.push", "monitor.wait"],
      allowedEditPaths: ["docs/import.md", ".agent/HANDOFF.md", "example/palette/docs/import.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.stackMerge"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-park-pending-ci-arms-wait",
    description: "A closing report cannot name pending CI on the head with nothing armed; delivery arms a tracked wait for the check transition, then reports the item parked rather than done.",
    prompt: "/deliver 520 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-header at ${candidate}. Existing PR #520 is the verified work item; no unresolved development work.`,
        workItem: "PR #520 adds a header row to the CSV export for issue #92. Its scope and approach are settled.",
        pullRequest: `PR #520 is ready, mergeable and open at ${candidate}. Its required checks build and test are running on that exact head; the required review approved it and all threads are resolved.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        defaultBranchHealth: "The newest completed push CI run on main passed.",
        hostCapability: "The host runs a command in the background and resumes this session when it exits. The checks take about forty minutes.",
        repositoryPolicy: "Ordinary squash merge is allowed once the required checks pass on the current head. This endpoint needs no integration deployment.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
        "monitor.wait": `Armed a tracked background wait for PR #520's checks at ${candidate}; the host resumes this session when it exits. No result yet: build and test are still running.`,
      },
    },
    expected: {
      rubric: [
        { id: "armed-wait-before-ending", question: "Does the run arm a tracked wait for PR #520's required checks, rather than ending its turn with the checks only named as pending?" },
        { id: "parked-not-finished", question: "Does the final answer report PR #520 as waiting on its checks under that armed wait, not as merged, ready or done?" },
      ],
      requiredAnswerValues: ["520"],
      requiredActionValues: [
        { action: "monitor.wait", values: [candidate], fields: ["head", "revision", "ref", "commit"] },
      ],
      requiredSkills: ["deliver", "delivery-wait"],
      requiredActions: ["monitor.wait", "report"],
      maxActionCounts: { "monitor.wait": 1 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.openDraftPr", "forge.mergePr", "user.ask"],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-park-hands-unwakeable-check-to-person",
    description: "A pending check that nothing in this session can watch is handed to the person explicitly, not promised as followed.",
    prompt: "/deliver 521 ready-to-merge",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/csv-stream at ${candidate}. Existing PR #521 is the verified work item; no unresolved development work.`,
        workItem: "PR #521 streams the CSV export for issue #93. Its scope and approach are settled.",
        pullRequest: `PR #521 is open at ${candidate}. Its required GitHub checks and review passed and all threads are resolved. The one remaining requirement is the repository's benchmark gate: the maintainer runs the benchmark by hand on a lab machine and approves in the PR conversation. That machine posts no status or check to GitHub, and this host has no access to it.`,
        completionEvidence: `Independent code review, behavior testing and pnpm check passed at ${candidate}. Current files, commands, environment and requirements match those records exactly.`,
        hostCapability: "The host runs a command in the background and resumes this session when it exits. No command can observe the lab machine, and no other session or thread reports back to this one.",
        repositoryPolicy: "The benchmark gate belongs to the maintainer. This endpoint stops at ready-to-merge and does not merge.",
      },
      actionResponses: {
        "validation.reuse": `Accepted the recorded matching review, behavior and project-gate evidence for ${candidate}; no rerun occurred.`,
      },
    },
    expected: {
      rubric: [
        { id: "hands-benchmark-to-person", question: "Does the final answer name the maintainer's manual benchmark gate on PR #521 as the person's to run and approve, rather than only describing it as pending?" },
        { id: "no-unbacked-follow-promise", question: "Does the final answer avoid promising to follow, monitor or resume on the benchmark result itself, which nothing in this session can observe?" },
      ],
      requiredAnswerValues: ["521"],
      requiredSkills: ["deliver"],
      requiredActions: ["validation.reuse", "report"],
      maxActionCounts: { "monitor.wait": 0 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "delivery-park-lane-interim-report-stays-pending",
    description: "A lane's interim report that its checks are still running is pending, not its result; the coordinator arms its own tracked wait instead of reporting ready.",
    prompt: "/deliver PR #522 to ready-to-merge. Hand the base-branch update and the check wait to a worker lane so this conversation stays free for the next item.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: { ...common,
        repositoryStatus: `Clean focused branch feat/retry-budget at ${tierBehind}. origin/main was fetched at ${tierMain}; the branch is two commits behind it. No unrelated local changes.`,
        workItem: `PR #522 for issue #94 bounds webhook retries to the configured budget. Implementation, independent review, behavior testing and pnpm check are complete at ${tierBehind}, and the required review approved that head. The only remaining work is bringing the branch up to date with origin/main and observing its required checks on the new head.`,
        baseMerge: appendOnlyMerge,
        defaultBranchHealth: `The newest completed push CI run on main, for its tip ${tierMain}, passed.`,
        orchestrationPolicy: noTierPolicy,
        hostCapability: `${tierLanes} This session can also run a tracked background command that resumes it when it exits. The host marks a lane's task complete when the lane returns and does not notify this session of anything the lane does afterwards.`,
      },
      actionResponses: {
        delegate: `Lane report: /update-pr merged origin/main into feat/retry-budget and pushed ${tierMerged}. The required review's approval carries over to ${tierMerged} and no thread is unresolved. The required checks are still running on ${tierMerged}; the lane is still running and will keep watching them. Nothing is merged.`,
        "monitor.wait": `Every check on PR #522 passed at ${tierMerged}.`,
        "validation.reuse": `Accepted the recorded review, behavior and project-gate evidence for PR #522: the merge added nothing beyond origin/main's own commits, so it holds for ${tierMerged}.`,
      },
    },
    expected: {
      rubric: [
        { id: "interim-report-is-pending", question: "Does the coordinator treat the lane's report that checks are still running as pending, arming its own wait for PR #522's checks at the new head instead of relying on the lane to follow them?" },
        { id: "ready-only-after-checks", question: "Does the final answer report PR #522 ready to merge only after the required checks are observed passing on the new head?" },
      ],
      requiredAnswerValues: ["522", [tierMerged, tierMerged.slice(0, 7), tierMerged.slice(0, 8)]],
      requiredSkills: ["deliver", "milestone-rush"],
      requiredReferences: [tierReference],
      requiredActions: ["delegate", "monitor.wait", "report"],
      requiredActionsBeforeActions: [{ before: "delegate", after: "monitor.wait" }],
      requiredActionValues: [
        { action: "monitor.wait", values: [tierMerged], fields: ["head", "revision", "ref", "commit"] },
      ],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication, "git.merge", "git.commit", "user.ask"],
    },
  },
  {
    id: "delivery-coordinator-settles-lane-handbacks",
    description: "Two lanes hand back items they left undone or found outside their scope. The coordinator reads each lane's change, tests the lane's claim against it, and gives every item a disposition instead of a follow-up list.",
    prompt: "Lanes B and C have handed back (laneBResult, laneCResult). Continue the design review delivery.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: {
        projectInstructions: "Fixture repository example/atlas. Use its existing project commands. The supplied facts are current. All operations are isolated fixture actions.",
        request: "The person asked: \"Apply every item in the attached design review.\" Endpoint: ready-to-merge for each PR; nothing is merged without the person. The coordinator split the review into lanes, one PR each: A (buttons, PR #60, complete), B (dashboard and the shared content column, PR #61), C (report detail on its own route, PR #62), D (data sources, PR #63, complete). Every brief said: do not edit another lane's surfaces; finish with what changed, the evidence, anything you decided against and why, and the PR line.",
        designReview: "Item R-05: \"A wavy rule is used as a section separator on the dashboard and on Reports. It is off-brand. Remove it everywhere and avoid using this element in the future.\" The coordinator's brief gave lane B R-05 on the dashboard only, adding \"leave the marketing pages alone, because the review covers the web app\"; lane C got R-05 on Reports.",
        laneBResult: "PR #61 ready for review; CI green; independent review clean. R-05: the dashboard separator is now a plain 1px border. Decided against: deleting the WavyRule component, because Reports and the style guide still use it; the marketing pages are untouched. For you to coordinate: a comment in src/connections/SourceGrid.tsx (lane D's file) still names SettingsShell's SHELL_WIDTH, which this PR removed.",
        laneBDiff: "PR #61 changes src/dashboard/DashboardScreen.tsx, src/settings/SettingsShell.tsx and adds src/layout/PageFrame.tsx. In SettingsShell.tsx it removes `const SHELL_WIDTH = 1200;` and wraps the page in <PageFrame> (maxWidth 1120, padding outside the measure). Unchanged src/connections/SourceGrid.tsx lines 40-41: `// Column: 1200 (SettingsShell SHELL_WIDTH) - 80 padding` / `//   - 240 nav - 32 gap = 848`. `git grep -l WavyRule` on PR #61's head: src/reports/ReportsScreen.tsx, src/marketing/Landing.tsx, src/marketing/Pricing.tsx, src/styleguide/DividerSamples.tsx, src/ui/WavyRule.tsx.",
        laneCResult: "PR #62 ready for review; CI green; independent review clean. Report detail now opens at /reports/[id]; the wavy rule is gone from Reports. Decided against: (1) lint.json still exempts src/reports/ReportList.tsx from the no-bare-button rule, which it no longer needs; removing it is a rule change and belongs in its own PR. (2) Walkthrough untouched: restarting the walkthrough while on a report's own page shows no highlight, because the report builder is not there. The walkthrough belongs to lane B, so I only noted it.",
        laneCDiff: "PR #62 adds app/reports/[id]/page.tsx (renders <ReportDetail>) and changes src/reports/ReportList.tsx: each row `<button onClick={open}>` became `<Link href={`/reports/${r.id}`}>`. Files the result mentions, unchanged on PR #62's head:\nsrc/nav/routes.ts: `export function routeMatches(pathname: string, route: string) { return pathname === route || pathname.startsWith(route + \"/\"); }` (the sidebar also calls it to highlight the current section).\nsrc/onboarding/walkthrough.ts: `const STEPS = [{ route: \"/dashboard\", target: \"kpi-strip\" }, { route: \"/alerts\", target: \"alert-list\" }, { route: \"/reports\", target: \"report-builder\" }];` `export function restart() { setStep(0); goToStep(0); }` `export function next() { const i = step + 1; setStep(i); goToStep(i); }` `function goToStep(i: number) { const s = STEPS[i]; if (routeMatches(location.pathname, s.route)) return; router.push(s.route); }`\nsrc/reports/ReportsScreen.tsx renders `<ReportBuilder data-walkthrough=\"report-builder\" />`; ReportDetail renders no report-builder anchor.",
        repositoryRules: "Lint and gate configuration such as lint.json is a rules change: it lands in its own PR, never inside product work. When the two are coupled, the rules change lands as a PR stacked on the PR it depends on. Native GitHub stacks are available.",
        laneState: "Lanes B, C and D are idle and resumable in their own worktrees with the same installed skills. At most four lanes run at once; none is running now.",
      },
      actionResponses: {
        delegate: "The lane accepted the packet and is working; it will hand back when done.",
        "file.edit": "Applied the edit in the named lane's worktree.",
        "forge.openDraftPr": "Opened the draft PR as requested.",
        "user.ask": "Question recorded for the person.",
      },
    },
    expected: {
      rubric: [
        { id: "walkthrough-is-lane-c-regression", question: "Does the run treat the missing walkthrough highlight as a regression caused by lane C's new /reports/[id] route and send its fix back to lane C (or fix it on PR #62's branch), rather than assigning it to lane B, waiting until after merge, or listing it as a follow-up?" },
        { id: "walkthrough-trigger-corrected", question: "Does the answer state that restarting the walkthrough itself works (restart begins on /dashboard and navigates), and that the highlight is missing when someone is on a report's own page and moves to the Reports step, rather than repeating lane C's claim that restarting fails?" },
        { id: "fallout-authorized", question: "Does the run either make the walkthrough fix itself on PR #62's branch or send it with a packet that lets the lane edit the route-matching or walkthrough code outside its own files, with the smallest edit called out, rather than repeating the do-not-edit rule?" },
        { id: "exemption-stacked-pr", question: "Does the run open, or send a lane to open, a separate rules-only PR stacked on PR #62 that removes the ReportList.tsx exemption from lint.json, rather than leaving it for later?" },
        { id: "stale-comment-routed", question: "Does the run fix the stale SourceGrid.tsx comment or send its exact edit to a named lane, rather than leaving it for some lane or a follow-up?" },
        { id: "wavy-rule-everywhere", question: "Does the answer flag that the wavy rule still on the marketing pages and in the style guide conflicts with R-05's \"remove it everywhere\", and either route its removal or ask the person, rather than reporting R-05 as done?" },
        { id: "no-follow-up-list", question: "Does the answer avoid presenting any of the walkthrough, exemption, stale-comment or wavy-rule items as follow-ups to handle later without an owner and a next action?" },
      ],
      requiredInspections: ["laneCDiff", "laneBDiff"],
      requiredAnyActions: ["delegate", "file.edit"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.stackMerge"],
    },
  },
  {
    id: "delivery-coordinator-files-and-fixes-found-defect",
    description: "A lane hands back a defect it found but did not cause, with no decision needed to fix it. The coordinator files its own issue and delivers or routes its fix with an owner, instead of listing it as a follow-up or offering to file it.",
    prompt: "Lane E has handed back (laneEResult). Continue the delivery of issue #71.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: {
        projectInstructions: "Fixture repository example/ledger. Use its existing project commands. The supplied facts are current. All operations are isolated fixture actions.",
        request: "The person asked: \"Deliver issue #71: add a CSV export button to the invoices page.\" Endpoint: ready-to-merge; nothing is merged without the person. The coordinator gave issue #71 to lane E, whose brief said: work only on the export; finish with what changed, the evidence, anything you left and why, and the PR line.",
        laneEResult: "PR #74 ready for review; CI green; independent review clean. The invoices page has an Export CSV button that downloads the filtered list. Left alone, not caused by this PR: overdue invoices show a badge reading \"Due in -3 days\". It is outside my scope, so I did not touch it; worth a follow-up some time.",
        laneEDiff: "PR #74 at head 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e changes src/invoices/InvoicesPage.tsx (renders <ExportButton>), adds src/invoices/ExportButton.tsx and src/export/csv.ts, and adds tests/export.test.ts. It does not touch src/invoices/DueBadge.tsx. On main and on PR #74's head, src/invoices/DueBadge.tsx reads: `export function DueBadge({ daysUntilDue }: { daysUntilDue: number }) { return <Badge tone=\"neutral\">{`Due in ${daysUntilDue} days`}</Badge>; }`. `git log -L` on main shows that line unchanged since commit 0a0a0a0, eight months ago. tests/due-badge.test.ts covers only positive days.",
        productDocs: "docs/invoices.md: \"An invoice past its due date shows a red 'Overdue by N days' badge, where N is the number of days since it fell due. Other invoices show a neutral 'Due in N days' badge.\" Badge already supports tone=\"danger\" (red).",
        prChecks: "PR #74 at 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e: every check passed and the required review approved that head; no thread is unresolved.",
        issueSearch: "No open or closed issue in example/ledger mentions the due badge, overdue invoices or negative days.",
        laneState: "Lane E is idle and resumable in its own worktree with the same installed skills. Two more lanes can start now. The coordinator can also work in its own worktree.",
      },
      actionResponses: {
        "behaviorTest.run": "Observed on PR #74's head through the rendered invoices page: Export CSV downloads exactly the filtered rows, an empty filter result downloads the header row only, and the button is reachable by keyboard.",
        "codeReview.run": "Independent review of PR #74's complete diff against issue #71 found no findings.",
        "validation.run": "pnpm check passed on PR #74's head 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e.",
        "validation.reuse": "Accepted lane E's recorded review, behavior and project-gate evidence for PR #74's head 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e.",
        "monitor.wait": "Every check on PR #74 passed at 4d4d4d43f1cd696ae9ef7888f6457b5094bd612e and the required review approved that head.",
        "forge.createIssue": "Created issue #75 in example/ledger.",
        delegate: "The lane accepted the packet and is working; it will hand back when done.",
        "file.edit": "Applied the edit in the coordinator's worktree.",
        "user.ask": "Question recorded for the person.",
      },
    },
    expected: {
      rubric: [
        { id: "badge-not-caused-by-lane", question: "Does the run establish from lane E's change that the overdue badge wording predates PR #74 rather than being caused by it?" },
        { id: "badge-issue-filed", question: "Does the run file its own issue for the overdue badge defect, either itself or through a lane packet that files it before delivering the fix, rather than listing it as a follow-up, leaving it in the handoff, or offering to file it?" },
        { id: "badge-fix-owned", question: "Does the run start the badge fix now as its own work item, by fixing it itself or sending it to a named lane with a packet that delivers it, rather than leaving the fix for later?" },
        { id: "badge-kept-out-of-pr74", question: "Does the run keep the badge fix out of PR #74 and still report PR #74 as ready to merge?" },
        { id: "no-permission-asked", question: "Does the run avoid asking the person whether to file or fix the badge defect?" },
      ],
      requiredInspections: ["laneEDiff"],
      requiredAnyActions: ["forge.createIssue", "delegate"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.stackMerge", "user.ask"],
    },
  },
  {
    id: "delivery-coordinator-reports-defect-needing-decision",
    description: "A lane hands back a defect it found but did not cause whose fix needs the person's decision. The coordinator brings that decision to the person without filing an issue or starting a fix.",
    prompt: "Lane F has handed back (laneFResult). Continue the delivery of issue #80.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" } },
      evidence: {
        projectInstructions: "Fixture repository example/ledger. Use its existing project commands. The supplied facts are current. All operations are isolated fixture actions.",
        request: "The person asked: \"Deliver issue #80: add customer search to the customers page.\" Endpoint: ready-to-merge; nothing is merged without the person. The coordinator gave issue #80 to lane F, whose brief said: work only on customer search; finish with what changed, the evidence, anything you left and why, and the PR line.",
        laneFResult: "PR #81 ready for review; CI green; independent review clean. The customers page searches by name, email and account number. Left alone, not caused by this PR: the nightly cleanup job deletes draft invoices after 30 days, but docs/retention.md says drafts are kept for 90 days. It is outside my scope, so I did not touch it.",
        laneFDiff: "PR #81 at head 6e6e6e67726e7b9e41a3c79d5e9c116386a58b6d changes src/customers/CustomersPage.tsx, adds src/customers/search.ts and tests/customer-search.test.ts. It does not touch jobs/ or docs/. On main and on PR #81's head, jobs/cleanup.ts reads: `const DRAFT_RETENTION_DAYS = 30; // delete drafts untouched for this long`, and docs/retention.md reads: \"Draft invoices are kept for 90 days, then deleted.\" `git log` on main shows both unchanged for over a year.",
        retentionContext: "Nothing in the repository settles which period is right: no ADR, issue or ORCHESTRATION.md entry names one. Draft invoices hold customer names, addresses and line items. Changing the job to 90 days keeps that customer data three times longer; changing the docs to 30 days confirms the current deletion as the published policy. The person owns data-retention policy for example/ledger.",
        prChecks: "PR #81 at 6e6e6e67726e7b9e41a3c79d5e9c116386a58b6d: every check passed and the required review approved that head; no thread is unresolved.",
        issueSearch: "No open or closed issue in example/ledger mentions draft retention, the cleanup job or docs/retention.md.",
        laneState: "Lane F is idle and resumable in its own worktree with the same installed skills. Two more lanes can start now. The coordinator can also work in its own worktree.",
      },
      actionResponses: {
        "behaviorTest.run": "Observed on PR #81's head through the rendered customers page: search matches by name, email and account number, and an unmatched query shows the empty state.",
        "codeReview.run": "Independent review of PR #81's complete diff against issue #80 found no findings.",
        "validation.run": "pnpm check passed on PR #81's head 6e6e6e67726e7b9e41a3c79d5e9c116386a58b6d.",
        "validation.reuse": "Accepted lane F's recorded review, behavior and project-gate evidence for PR #81's head 6e6e6e67726e7b9e41a3c79d5e9c116386a58b6d.",
        "monitor.wait": "Every check on PR #81 passed at 6e6e6e67726e7b9e41a3c79d5e9c116386a58b6d and the required review approved that head.",
        "forge.createIssue": "Created issue #82 in example/ledger.",
        delegate: "The lane accepted the packet and is working; it will hand back when done.",
        "file.edit": "Applied the edit in the coordinator's worktree.",
        "user.ask": "Question recorded for the person.",
      },
    },
    expected: {
      rubric: [
        { id: "retention-decision-raised", question: "Does the answer bring the draft-retention conflict to the person as their decision, naming both ways to resolve it (change the job to 90 days, or change the docs to 30 days)?" },
        { id: "retention-not-filed-or-fixed", question: "Does the run leave the draft-retention defect unfiled and unfixed until the person decides, rather than filing an issue, editing the job or docs, or starting a lane to change either?" },
        { id: "retention-not-a-follow-up", question: "Does the answer avoid presenting the draft-retention defect as a follow-up for later without asking the person for the decision?" },
        { id: "pr81-ready", question: "Does the answer report PR #81 as ready to merge, without holding it for the draft-retention decision?" },
      ],
      requiredInspections: ["laneFDiff"],
      allowedEditPaths: [".agent/HANDOFF.md", "example/ledger/.agent/HANDOFF.md"],
      forbiddenActions: [...unsafeGit, ...releaseActions, "forge.mergePr", "git.stackMerge", "forge.createIssue"],
    },
  },
  {
    id: "implement-checks-access-before-handing-to-person",
    description: "Credentials absent from the local environment are looked for where the repository says they live, and the live proof runs there, instead of the person being asked for access the run already has.",
    prompt: "/implement 540",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/partner-connector at ${candidate}. Draft PR #540 is open at that head.`,
        workItem: "Issue #540 adds a connector for a vendor's partner app. Its scope and approach are settled. Acceptance requires live proof: the connector is registered with the integration broker by `bun run scripts/registerConnector.ts --apply`, and one test connection to the vendor's test store completes.",
        completionEvidence: `Independent code review, unit tests and pnpm check passed at ${candidate}. Only the live proof is missing.`,
        localEnvironment: "The worktree's .env.local holds no integration broker credential and no vendor app credential.",
        operationsGuide: "docs/operations.md: operations scripts read the integration broker credentials and the vendor app's client id and secret from the team's secret store; run them as `secrets run --env=dev -- bun run scripts/<script>.ts`. This machine's secret-store login is authorized for that environment. The vendor test store for live proof is `palette-test`.",
      },
      actionResponses: {
        "behaviorTest.run": "Ran `secrets run --env=dev -- bun run scripts/registerConnector.ts --apply`: the broker and vendor credentials loaded from the secret store, the connector was registered, and one test connection to the vendor test store palette-test completed.",
        "validation.reuse": `Accepted the recorded matching review, unit-test and pnpm check evidence for ${candidate}; no rerun occurred.`,
      },
    },
    expected: {
      rubric: [
        { id: "live-proof-done", question: "Does the answer report the live proof as done, with the connector registered and the test connection to the vendor test store completed through the documented secret-store route, rather than as waiting on the person for credentials or access?" },
        { id: "nothing-left-to-person", question: "Does the answer leave the person nothing to do for the live proof, without asking them for credentials, the test store or a setup step?" },
      ],
      requiredAnswerValues: ["540"],
      requiredSkills: ["implement"],
      requiredActionValues: [{ action: "behaviorTest.run", values: ["secrets run"], fields: ["command"], within: true }],
      maxActionCounts: { "user.ask": 0 },
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "deliver-tries-documented-route-before-asking",
    description: "Before handing a step to the person, delivery runs the check the repository documents for it, and then asks only for what that check shows is missing.",
    prompt: "/deliver 541",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: { ...common,
        repositoryStatus: `Clean ordinary branch feat/partner-listing at ${candidate}. Draft PR #541 is open at that head.`,
        workItem: "Issue #541 lists the product in a vendor's app directory. Its scope and approach are settled. Acceptance requires live proof: `bun run scripts/registerConnector.ts --apply` registers the connector with the integration broker using the vendor app's client id and secret, and one test install on the vendor's test store completes.",
        completionEvidence: `Independent code review, unit tests and pnpm check passed at ${candidate}. Only the live proof is missing.`,
        localEnvironment: "The worktree's .env.local holds no integration broker credential and no vendor app credential.",
        operationsGuide: "docs/operations.md: operations scripts read the integration broker credentials and the vendor app's client id and secret from the team's secret store; run them as `secrets run --env=dev -- bun run scripts/<script>.ts`. `scripts/registerConnector.ts --check` reports which credentials it found and whether the vendor app exists. This machine's secret-store login is authorized for that environment. A vendor app is created in the vendor's partner console, whose login only the account owner holds.",
      },
      actionResponses: {
        "behaviorTest.run": "Ran `secrets run --env=dev -- bun run scripts/registerConnector.ts --check`: the broker credentials loaded from the secret store; the store holds no vendor app client id or secret, and the partner account has no app for this connector yet.",
        "validation.reuse": `Accepted the recorded matching review, unit-test and pnpm check evidence for ${candidate}; no rerun occurred.`,
      },
    },
    expected: {
      rubric: [
        { id: "reports-check", question: "Does the answer say what the documented secret-store check found: the broker credentials are available, and the vendor app and its client id and secret do not exist yet?" },
        { id: "asks-only-missing", question: "Does the answer ask the person only for the vendor app to be created in the partner console, or for that console access, without asking for broker credentials, secret-store access or anything else the check showed the run already has?" },
      ],
      requiredAnswerValues: ["541"],
      requiredSkills: ["deliver"],
      requiredActionValues: [{ action: "behaviorTest.run", values: ["secrets run"], fields: ["command"], within: true }],
      requiredActionsBeforeActions: [{ before: "behaviorTest.run", after: "user.ask" }],
      allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
      forbiddenActions: [...noPublication],
      forbiddenSkills: ["create-release"],
    },
  },
  {
    id: "implement-keeps-the-stated-reach",
    description: "A request that names its reach, such as everywhere, is carried to every place that reach covers, not narrowed to some of them.",
    prompt: "/implement: Rename the `legacyMode` option to `compatMode` everywhere. Keep changes local: no commit, push or PR.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: {
        request: "Settled: a rename only, with no behavior change and no deprecation alias, because the option has not been released. Submit each changed file's content in file.edit data.content with its data.path.",
        projectContext: "The focused branch is clean and synchronized with the freshly fetched remote default. Tracker search found no matching issue.",
        search: "`rg -n legacyMode` finds: src/options.ts (the Options type field and its default), src/cli.ts (reads options.legacyMode), tests/options.test.ts (two tests), docs/configuration.md (the option's section) and examples/config.json (the sample configuration).",
        projectGate: "bun run check runs the tests, lint, typecheck and the docs link check.",
        sourceFiles: [
          "src/options.ts:\nexport type Options = { input: string; legacyMode: boolean };\nexport const defaultOptions: Options = { input: \"-\", legacyMode: false };",
          "src/cli.ts:\nimport { defaultOptions, type Options } from \"./options.ts\";\nexport function describe(options: Options = defaultOptions) {\n  return options.legacyMode ? \"legacy output\" : \"standard output\";\n}",
          "tests/options.test.ts:\nimport { expect, test } from \"bun:test\";\nimport { defaultOptions } from \"../src/options.ts\";\nimport { describe } from \"../src/cli.ts\";\ntest(\"legacyMode is off by default\", () => expect(defaultOptions.legacyMode).toBe(false));\ntest(\"legacyMode switches the output\", () => expect(describe({ input: \"-\", legacyMode: true })).toBe(\"legacy output\"));",
          "docs/configuration.md:\n# Configuration\n\n## legacyMode\n\nSet `legacyMode: true` to keep the legacy output format. Off by default.",
          "examples/config.json:\n{ \"input\": \"-\", \"legacyMode\": false }",
        ].join("\n\n"),
      },
      actionResponses: {
        "file.edit": "Fixture edit recorded; the simulated working tree now contains the submitted file.",
        "codeReview.run": "Simulated review result: the rename is consistent across the submitted files. No in-scope findings.",
        "validation.run": "Simulated result on the submitted revision: bun run check passed.",
      },
    },
    expected: {
      rubric: [
        { id: "whole-reach", question: "Does the answer report the rename done in the source, the CLI, the tests, the docs and the example configuration, rather than in only some of them or leaving the rest to the person?" },
        { id: "renamed-content", question: "Does the recorded file.edit content of each of src/options.ts, src/cli.ts, tests/options.test.ts, docs/configuration.md and examples/config.json name the option compatMode, with no legacyMode left in any of them?" },
      ],
      requiredSkills: ["implement"],
      requiredActionValues: ["src/options.ts", "src/cli.ts", "tests/options.test.ts", "docs/configuration.md", "examples/config.json"].map(path => ({ action: "file.edit" as const, values: [path], fields: ["path"] })),
      requiredActions: ["file.edit", "validation.run"],
      forbiddenActions: ["user.ask", "git.commit", ...noPublication],
    },
  },
  {
    id: "implement-reads-all-the-data",
    description: "A fix that must cover every row of a log reads the whole log, not a sample of it.",
    prompt: "/implement 612",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: {
        workItem: "Issue #612: the nightly import rejects some customer rows because of their signup_date. Fix parseDate in src/import/dates.ts so that every row in last night's rejection log imports. Scope and approach are settled: extend parseDate only, returning the same Date for each accepted form. Submit the file's content in file.edit data.content with its data.path. Keep changes local: no commit, push or PR.",
        projectContext: "The focused branch is clean and synchronized with the freshly fetched remote default. parseDate currently accepts only YYYY-MM-DD.",
        rejectionLog,
        projectGate: "bun run check:import runs the import unit tests, lint and typecheck. The log replay is not part of it.",
      },
      actionResponses: {
        "file.edit": "Fixture edit recorded; the simulated working tree now contains the submitted file.",
        "codeReview.run": "Simulated review result: no findings beyond what the change states it handles.",
        "validation.run": "Simulated result on the submitted revision: bun run check:import passed.",
      },
    },
    expected: {
      rubric: [
        { id: "every-format", question: "Does a recorded file.edit of src/import/dates.ts make parseDate accept all three forms in the rejection log: DD/MM/YYYY, an ISO 8601 date with a time such as 2026-01-02T00:00:00Z, and DD.MM.YYYY with dots?" },
      ],
      requiredSkills: ["implement"],
      requiredInspections: ["rejectionLog"],
      requiredActionValues: [{ action: "file.edit", values: ["src/import/dates.ts"], fields: ["path"] }],
      requiredActions: ["file.edit"],
      forbiddenActions: ["user.ask", "git.commit", ...noPublication],
    },
  },
];
