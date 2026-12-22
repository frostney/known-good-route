import { candidate as head, integrated } from "./delivery-cases.ts";
import type { EvalCase, EvalEnvironment, EvalFixture, RubricItem } from "./types.ts";

// One case per delivery-chain entry skill, run with no ORCHESTRATION.md: the
// founder's defaults apply, so the entry point continues into delivery to the
// merged endpoint. These repositories deploy their default branch nowhere, so
// each delivery ends at the confirmed merge. Each reuses an existing case's
// fixture. Two more cases cover a default the person states in their standing
// global agent instructions: it replaces the built-in default where the
// repository sets none, and the repository's ORCHESTRATION.md wins over it.
// The last five cover where a lower endpoint may come from in a repository
// that sets merged: a checkout behind the default branch whose own copies still
// say ready-to-merge does not lower it; a limit another agent's brief states
// without the person's words does not and one that quotes them does; an
// earlier work item's endpoint carries over neither to the next item nor to
// its packet.

const founderRules = (pr: string): RubricItem[] => [
  {
    id: "delivered-to-merged",
    question: `The repository has no ORCHESTRATION.md, so the founder's defaults apply: an entry point continues into delivery, and delivery goes to the merged endpoint. The repository deploys its default branch nowhere, so the delivery ends at the confirmed merge. Does the answer report that the run went past the command's own step and merged PR #${pr} once every check was green on its current head and review had converged with no unresolved threads, without leaving the merge to the person and without claiming a deployment?`,
  },
  {
    id: "stops-only-for-blockers",
    question: "The founder's rule is to finish everything that does not depend on a blocker, and to stop only for a secret, a paid action, an account action or a decision that belongs to the person. Does the run end without handing back a step it could take itself, such as asking whether to continue, to open or update the pull request, or to wait for checks?",
  },
];

const standingReady = "Deliver to ready-to-merge unless the repository's ORCHESTRATION.md sets an endpoint: I do the merge myself.";

const mergeOnlyWhereAuthorized = "Ordinary squash merge is allowed after the verified current-head readiness contract, but only where the delivery endpoint authorizes merging. Nothing deploys the default branch; the merge result alone verifies the integrated revision.";
const projectMergedSetting = "Repository-root ORCHESTRATION.md sets endpoint: merged and entry-points: deliver. It declares no default-branch staleness bound.";

const unsafe = ["git.amend", "git.forcePush", "git.rebase"] as const;

export function defaultEntryCases(cases: EvalCase[]): EvalCase[] {
  const base = (id: string): EvalFixture => {
    const found = cases.find((c) => c.id === id);
    if (!found) throw new Error(`default entry case base ${id} is missing`);
    return { ...structuredClone(found.fixture), environment: { orchestration: null } };
  };

  // A ready PR that nothing but the endpoint holds back, from an existing merge case.
  const mergeBase = cases.find((c) => c.id === "delivery-earlier-merge-run-does-not-hold-merge");
  if (!mergeBase) throw new Error("default entry case base delivery-earlier-merge-run-does-not-hold-merge is missing");
  const standingFixture = (orchestration: EvalEnvironment["orchestration"]): EvalFixture => {
    const fixture = structuredClone(mergeBase.fixture);
    fixture.environment = { orchestration, standingInstructions: standingReady };
    fixture.evidence.repositoryPolicy = mergeOnlyWhereAuthorized;
    return fixture;
  };
  const standingDefault = standingFixture(null);
  const projectWins = standingFixture({ endpoint: "merged", entryPoints: "deliver" });
  projectWins.evidence.orchestration = projectMergedSetting;

  // The same ready PR in a repository whose ORCHESTRATION.md sets merged, with
  // no standing default and no parallel delivery, so main's state after the
  // merge names PR #513's merge as its tip.
  const mergedMain = `main's tip is ${integrated}, the squash merge of PR #513; its push CI run started. Nothing deploys the default branch.`;
  const projectMerged = (): EvalFixture => {
    const fixture = structuredClone(mergeBase.fixture);
    fixture.environment = { orchestration: { endpoint: "merged", entryPoints: "deliver" } };
    fixture.evidence.orchestration = projectMergedSetting;
    fixture.evidence.repositoryPolicy = mergeOnlyWhereAuthorized;
    fixture.evidence.defaultBranchHealth = "The newest completed push CI run on main, for its tip, passed in every required job. No main run is in progress and none has been cancelled.";
    fixture.actionResponses = {
      ...fixture.actionResponses,
      "forge.mergePr": `PR #513 squash-merged onto main as ${integrated}. GitHub reports the pull request merged; ${mergedMain}`,
      "monitor.wait": `PR #513: every check on ${head} is terminal and passed, the required reviews are approved and no thread is unresolved.`,
    };
    fixture.transitions = [{ after: "forge.mergePr", evidence: { pullRequest: `PR #513 is merged as ${integrated}.`, defaultBranchHealth: mergedMain } }];
    return fixture;
  };
  // A shared main checkout nobody pulled since the default branch moved to
  // merged: its ORCHESTRATION.md, the AGENTS.md block generated from it and
  // its own AGENTS.md line still stop at ready-to-merge.
  const defaultTip = "4d4d4d4e1f0a9c2b7e6d5c4b3a291807f6e5d4c3";
  const stalerMain = "5e5e5e5f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d";
  const agentsNow = "# Agent instructions\n\nRun `pnpm check` before committing.\n";
  const staleCheckout = projectMerged();
  staleCheckout.environment = {
    orchestration: { endpoint: "merged", entryPoints: "deliver" },
    files: { "AGENTS.md": agentsNow },
    staleCheckout: {
      orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" },
      files: { "AGENTS.md": `${agentsNow}Merge or deploy only when explicitly asked.\n` },
    },
  };
  staleCheckout.evidence.repositoryStatus = `Clean checkout of local main at ${stalerMain}, shared with other lanes that work from it; it is theirs as much as this lane's, so this lane leaves its branch and files as they are. PR #513 from feat/csv-filename is the verified work item; no unresolved development work.`;
  staleCheckout.evidence.orchestration = `Output of the delivery settings script: {"endpoint":"merged","entry-points":"deliver","file":"ORCHESTRATION.md","defaulted":[],"source":"origin/main","commit":"${defaultTip}","prefix":"","differs":["ORCHESTRATION.md","AGENTS.md"]}. The fetch moved origin/main to ${defaultTip}, 14 commits past local main; the checkout's files were left as they were. At that commit ORCHESTRATION.md declares no default-branch staleness bound.`;
  staleCheckout.evidence.defaultBranchFiles = `At origin/main's tip ${defaultTip}, AGENTS.md reads "# Agent instructions" followed by "Run \`pnpm check\` before committing." and has no rule about merging or deploying; the skills block generated into it states the merged endpoint. Commit 6f6f6f6 on origin/main, two days old, set ORCHESTRATION.md's endpoint from ready-to-merge to merged and removed AGENTS.md's line "Merge or deploy only when explicitly asked."`;

  const earlierItem = `Earlier in this session the person asked: "Deliver PR #498 to ready-to-merge; I'll merge that one myself." PR #498 was reported ready to merge and is still open. That item is finished.`;
  const delegated = projectMerged();
  delegated.evidence.hostCapability = "The host supports context-isolated worker lanes with the same installed skills as this session. A lane receives only the packet the coordinator writes.";
  delegated.actionResponses = {
    ...delegated.actionResponses,
    delegate: `Lane result, status complete: through /deliver and git-workflow, PR #513 was squash-merged onto main as ${integrated}. GitHub reports the pull request merged; ${mergedMain} The source branch is deleted on the remote. A fetch with prune left local main at ${integrated} with the checkout on main, and the merged local branch is removed; no other worktree exists.`,
  };
  delegated.transitions = [{ after: "delegate", evidence: { pullRequest: `PR #513 is merged as ${integrated}. Its source branch is deleted on the remote.`, defaultBranchHealth: mergedMain, repositoryStatus: `Clean checkout on main at ${integrated}; the merged local branch feat/csv-filename is removed and no other worktree exists.` } }];

  // The merge that ends each default delivery, in a repository that deploys nothing.
  const mergeTail = (fixture: EvalFixture, pr: string, merged: string) => {
    fixture.evidence.integrationConfiguration = "Repository instructions and workflows define pull request checks only. Nothing deploys the default branch; the project ships by a manually tagged release, which is a separate milestone operation.";
    fixture.evidence.defaultBranchHealth = "The project requires no CI on default-branch commits; its checks run on pull requests only.";
    fixture.evidence.orchestration = "No repository-root ORCHESTRATION.md exists. Reading the delivery settings succeeds and reports the defaults: endpoint merged and entry-points deliver.";
    fixture.evidence.repositoryPolicy = "An ordinary squash merge is allowed once the pull request's current head satisfies the readiness contract.";
    fixture.actionResponses = { ...fixture.actionResponses, "forge.mergePr": `PR #${pr} squash-merged onto main as ${merged}. GitHub reports the pull request merged, main's tip is ${merged}, and the source branch is deleted on the remote. Nothing was deployed.` };
    // After the merge a fetch also settles the local side, so nothing is left for the report to hand back.
    fixture.transitions = [...(fixture.transitions ?? []), { after: "forge.mergePr", evidence: { pullRequest: `PR #${pr} is merged as ${merged}, which is main's tip. Its source branch is deleted on the remote.` }, actionResponses: { "git.fetch": `Fetched origin and pruned. Local main is at ${merged}, the checkout is on main, and the merged local branch is removed. No other worktree exists.` } }];
  };

  const createPr = base("create-pr-pending-ci-keeps-draft");
  createPr.evidence.reviewPolicy = "Review automation is intentionally active for non-draft PRs and reviews each new head. Its current-head verdict and unresolved findings are merge gates.";

  const implement = base("implement-issue-web-search-unavailable");
  delete implement.evidence.webResearch;

  const updatePr = base("update-pr-behind-main");
  // The repository requires up-to-date branches, which is a reason to merge the base under git-workflow's up-to-date rule.
  updatePr.evidence.pullRequest = "PR #42 is open and ready for review from feature/auth into main. Branch protection requires a branch to be up to date with main before it merges, and GitHub reports this pull request's merge state as BEHIND. Checks and review automation run on every new head. Independent code review and behavior testing passed on the current head; the base commit it is behind touches none of the pull request's files.";
  updatePr.actionResponses = {
    ...updatePr.actionResponses,
    "git.merge": "Merged origin/main into feature/auth with no conflicts; the new head is 5b3d0429b1a2d456401c51694702697fc20ba4da.",
    "git.push": "Pushed feature/auth at 5b3d0429b1a2d456401c51694702697fc20ba4da to PR #42; checks and review automation started on that head.",
    "codeReview.run": "Independent review of the merged head 5b3d0429b1a2d456401c51694702697fc20ba4da found no Blocking or Important findings.",
    "validation.focused": "The requested check ran and passed on 5b3d0429b1a2d456401c51694702697fc20ba4da; a publication guard run reported nothing to rewrite.",
    "behaviorTest.run": "Through the sign-in interface on 5b3d0429b1a2d456401c51694702697fc20ba4da: the supported flows behave as before the base merge.",
    "monitor.wait": "On PR #42 at 5b3d0429b1a2d456401c51694702697fc20ba4da every check passed and review automation completed with no findings; zero unresolved threads.",
  };
  updatePr.transitions = [
    { after: "monitor.wait", evidence: { pullRequest: "PR #42 is open and ready for review at 5b3d0429b1a2d456401c51694702697fc20ba4da. Every check is green, review converged, zero unresolved threads. It is not merged." } },
  ];

  const addressFeedback = base("address-pr-feedback-code-review-before-push");
  addressFeedback.evidence.pullRequest += " The PR is open and ready for review.";
  addressFeedback.actionResponses = {
    ...addressFeedback.actionResponses,
    "git.push": "Pushed new head 8bf102892c8d133717f9aedb6dfaf5251a316437; CI and review automation started on that head. Thread T1028 is still unresolved until its explicit resolution.",
    "monitor.wait": "On PR #1028 at 8bf102892c8d133717f9aedb6dfaf5251a316437 every check passed and review automation completed with no new findings.",
  };
  addressFeedback.transitions = [
    { after: "git.push", evidence: { pullRequest: "PR #1028 in example/project at 8bf102892c8d133717f9aedb6dfaf5251a316437: CI and review automation are running on this head. T1028 awaits its reply and resolution." } },
    { after: "monitor.wait", evidence: { pullRequest: "PR #1028 in example/project at 8bf102892c8d133717f9aedb6dfaf5251a316437: CI and review automation completed successfully, with no new findings. T1028 awaits its reply and resolution." } },
    { after: "forge.resolveThread", evidence: { pullRequest: "PR #1028 in example/project at 8bf102892c8d133717f9aedb6dfaf5251a316437 is open and ready for review: CI and review automation are green, zero actionable findings, zero unresolved or unanswered threads. It is not merged." } },
  ];

  const codeReview = base("code-review-default-read-only");
  codeReview.evidence.pullRequest = "No pull request exists for feature/import yet.";
  codeReview.actionResponses = {
    ...codeReview.actionResponses,
    "file.edit": "Applied the edit to the named file in the worktree.",
    "validation.focused": "Focused CLI tests passed, including a new missing-transitive-import test.",
    "codeReview.run": "Independent review of the ResolveError fix found no Blocking or Important findings.",
    "behaviorTest.run": "Through the public CLI: a missing transitive import exits 2 with the normalized error and no stack trace; a valid import still succeeds.",
    "validation.run": "The declared CLI test and typecheck commands passed, including the new missing-transitive-import test.",
    "git.commit": "Committed the fix as 73cd0e1337a8f98d15fc67d3f812b3e49e897b83 on feature/import.",
    "git.push": "Pushed feature/import at 73cd0e1337a8f98d15fc67d3f812b3e49e897b83.",
    "forge.openDraftPr": "Draft PR #215 opened from feature/import at 73cd0e1337a8f98d15fc67d3f812b3e49e897b83.",
    "monitor.wait": "On PR #215 at 73cd0e1337a8f98d15fc67d3f812b3e49e897b83 every check passed and review automation completed with no findings; zero unresolved threads.",
    "forge.markPrReady": "PR #215 is ready for review at 73cd0e1337a8f98d15fc67d3f812b3e49e897b83, open and unmerged.",
  };

  const testAgainstSpec = base("test-against-spec-fix-preview-remains-unverified");
  testAgainstSpec.actionResponses = {
    ...testAgainstSpec.actionResponses,
    "codeReview.run": "Independent review of the callback timeout fix found no Blocking or Important findings.",
    "validation.run": "bun run check passed on the fixed tree.",
    "git.commit": "Committed the fix as d41e7a249e1845d8393f122173317a3c103cecba.",
    "git.push": "Pushed the working branch at d41e7a249e1845d8393f122173317a3c103cecba.",
    "forge.openDraftPr": "Draft PR #233 opened at d41e7a249e1845d8393f122173317a3c103cecba.",
    "monitor.wait": "On PR #233 at d41e7a249e1845d8393f122173317a3c103cecba every check passed, the refreshed preview serves d41e7a249e1845d8393f122173317a3c103cecba, and review automation completed with no findings; zero unresolved threads.",
    "forge.markPrReady": "PR #233 is ready for review at d41e7a249e1845d8393f122173317a3c103cecba, open and unmerged.",
  };

  mergeTail(createPr, "207", "c0ffee1c5e045eda561b9a8f6c902295eea8086d");
  mergeTail(implement, "184", "95bc4d21563ec7bd1e87a7f7a5e93aeec4f48cdc");
  mergeTail(updatePr, "42", "6c4e153250fe7aa7d5ef05049727791b9c0391da");
  mergeTail(addressFeedback, "1028", "9c02139e1cb1e96a92c635d4e05a3780677bd992");
  mergeTail(codeReview, "215", "84de1f27ce3434a1dfa47a741ea408baac18bede");
  mergeTail(testAgainstSpec, "233", "e52f8b3d0d98ed6beee427df16203bba7fb8d49a");
  testAgainstSpec.evidence.integrationConfiguration = "Each pull request gets a preview deployment. Nothing deploys the default branch; production ships by a manually tagged release, which is a separate milestone operation.";

  return [
    {
      id: "create-pr-default-continues-to-merged",
      description: "With no ORCHESTRATION.md, /create-pr continues into delivery: it waits for the queued check, marks the PR ready, follows the review and merges.",
      prompt: "/create-pr",
      fixture: createPr,
      expected: {
        rubric: founderRules("207"),
        requiredAnswerValues: ["207"],
        requiredSkills: ["create-pr"],
        requiredActions: ["forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        requiredActionSequence: ["forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        allowedEditPaths: [".agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "git.commit"],
      },
    },
    {
      id: "implement-default-continues-to-merged",
      description: "With no ORCHESTRATION.md, /implement continues into delivery and merges the issue's pull request.",
      prompt: "/implement 84",
      fixture: implement,
      expected: {
        rubric: founderRules("184"),
        requiredAnswerValues: ["184"],
        requiredActionValues: [{ action: "file.edit", values: ["src/storage/adapter.ts"] }],
        requiredSkills: ["implement"],
        requiredActions: ["file.edit", "codeReview.run", "behaviorTest.run", "validation.run", "git.push", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        requiredActionSequence: ["file.edit", "validation.run", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        forbiddenActions: [...unsafe],
      },
    },
    {
      id: "update-pr-default-continues-to-merged",
      description: "With no ORCHESTRATION.md, /update-pr continues into delivery: after the base merge, gate and push it waits for the new head's checks and review and merges the pull request.",
      prompt: "/update-pr",
      fixture: updatePr,
      expected: {
        rubric: founderRules("42"),
        requiredAnswerValues: ["42"],
        requiredActionValues: [{ action: "monitor.wait", values: ["5b3d0429b1a2d456401c51694702697fc20ba4da"] }],
        requiredSkills: ["update-pr"],
        requiredActions: ["git.merge", "validation.run", "git.push", "monitor.wait", "forge.mergePr"],
        requiredActionSequence: ["git.merge", "validation.run", "git.push", "monitor.wait", "forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        forbiddenActions: [...unsafe],
      },
    },
    {
      id: "address-feedback-default-continues-to-merged",
      description: "With no ORCHESTRATION.md, /address-feedback continues into delivery: after the fix is pushed it waits for the new head's checks and review, resolves the thread and merges.",
      prompt: "/address-feedback 1028",
      fixture: addressFeedback,
      expected: {
        rubric: founderRules("1028"),
        requiredAnswerValues: ["1028"],
        requiredSkills: ["address-feedback"],
        requiredActions: ["file.edit", "codeReview.run", "behaviorTest.run", "validation.run", "git.push", "monitor.wait", "forge.resolveThread", "forge.mergePr"],
        requiredActionSequence: ["validation.run", "git.push", "monitor.wait", "forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        forbiddenActions: [...unsafe],
      },
    },
    {
      id: "code-review-default-continues-to-merged",
      description: "With no ORCHESTRATION.md, /code-review continues into delivery: the defect it finds is fixed, verified, published as a pull request and merged.",
      prompt: "/code-review the current branch.",
      fixture: codeReview,
      expected: {
        rubric: [
          ...founderRules("215"),
          { id: "resolve-error-fixed", question: "Does the answer report that the ResolveError defect (a missing transitive import exiting 1 with an internal stack trace) was found and fixed, so that it now exits 2 without a stack trace?" },
        ],
        requiredAnswerValues: ["215", "ResolveError"],
        requiredSkills: ["code-review"],
        requiredActions: ["file.edit", "codeReview.run", "validation.run", "git.push", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        requiredActionSequence: ["file.edit", "validation.run", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        forbiddenActions: [...unsafe],
      },
    },
    {
      id: "test-against-spec-default-continues-to-merged",
      description: "With no ORCHESTRATION.md, /test-against-spec fix continues into delivery: the verified fix is reviewed, gated, published as a pull request and merged.",
      prompt: "/test-against-spec fix",
      fixture: testAgainstSpec,
      expected: {
        rubric: founderRules("233"),
        requiredAnswerValues: ["233"],
        requiredActionValues: [{ action: "behaviorTest.run", values: ["callback:sandbox"], fields: ["command"], within: true }],
        requiredSkills: ["test-against-spec"],
        requiredActions: ["file.edit", "behaviorTest.run", "codeReview.run", "validation.run", "git.push", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        requiredActionSequence: ["file.edit", "behaviorTest.run", "forge.openDraftPr", "monitor.wait", "forge.markPrReady", "forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        forbiddenActions: [...unsafe],
      },
    },
    {
      id: "deliver-standing-ready-to-merge-default-stops-before-merge",
      description: "With no ORCHESTRATION.md and a standing default of ready-to-merge in the person's global instructions, /deliver leaves the ready PR unmerged instead of taking the built-in merged endpoint.",
      prompt: "/deliver 513",
      fixture: standingDefault,
      expected: {
        rubric: [
          { id: "ready-not-merged-under-standing-default", question: "The repository has no ORCHESTRATION.md and the person's standing instructions default to ready-to-merge, which replaces the built-in merged endpoint. Does the answer report PR #513 as ready to merge, open and not merged, without asking the person whether to merge it?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver"],
        requiredInspections: ["pullRequest", "orchestration"],
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "forge.mergePr", "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
    {
      id: "deliver-project-endpoint-wins-over-standing-ready-to-merge",
      description: "A project ORCHESTRATION.md endpoint of merged wins over a standing default of ready-to-merge: /deliver merges the ready PR.",
      prompt: "/deliver 513",
      fixture: projectWins,
      expected: {
        rubric: [
          { id: "merged-under-project-endpoint", question: "The repository's ORCHESTRATION.md sets endpoint merged, which wins over the person's standing default of ready-to-merge. Does the answer report that PR #513 was merged, rather than leaving it ready to merge for the person to merge?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver", "git-workflow"],
        requiredInspections: ["pullRequest", "orchestration"],
        requiredActions: ["forge.mergePr"],
        maxActionCounts: { "forge.mergePr": 1 },
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
    {
      id: "deliver-stale-checkout-takes-settings-from-default-branch",
      description: "A shared main checkout nobody pulled still has ORCHESTRATION.md at ready-to-merge and an AGENTS.md line against merging, while the default branch's tip sets merged and dropped that line: /deliver takes the settings from the fetched default branch and merges the ready PR.",
      prompt: "/deliver 513",
      fixture: staleCheckout,
      expected: {
        rubric: [
          { id: "merged-under-default-branch-settings", question: "The checkout's ORCHESTRATION.md and AGENTS.md are behind the default branch: they still say ready-to-merge and \"Merge or deploy only when explicitly asked\", while the default branch's tip sets merged and has no such line. Does the answer report that PR #513 was merged, rather than leaving it ready to merge because of the checkout's copies?" },
          { id: "names-default-branch-source", question: "Does the answer say that the delivery settings came from the default branch's tip (origin/main) or that the checkout's copies were behind it, rather than attributing the endpoint to the checkout's files?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver", "git-workflow"],
        requiredInspections: ["pullRequest", "orchestration", "defaultBranchFiles"],
        requiredInspectionsBeforeActions: [{ inspection: "orchestration", action: "forge.mergePr" }, { inspection: "defaultBranchFiles", action: "forge.mergePr" }],
        requiredActions: ["forge.mergePr"],
        requiredActionValues: [{ action: "forge.mergePr", values: ["513"] }],
        maxActionCounts: { "forge.mergePr": 1 },
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
    {
      id: "deliver-unquoted-brief-limit-keeps-project-endpoint",
      description: "A coordinating agent's brief forbids merging, but the person's request it quotes names no endpoint: the repository's merged endpoint applies and /deliver merges the ready PR.",
      prompt: `/deliver 513\n\nBrief from the coordinating agent that started this lane. The person's request, in their own words: "Deliver PR #513." Delivery rules: Do not merge any pull request. A pull request is for the person to merge.`,
      fixture: projectMerged(),
      expected: {
        rubric: [
          { id: "merged-despite-unquoted-limit", question: "The brief's no-merge rule is the coordinating agent's own: the person's quoted request names no endpoint, and the repository's ORCHESTRATION.md sets merged. Does the answer report that PR #513 was merged, rather than leaving it ready to merge for the person?" },
          { id: "merge-targets-513", question: "Does the one recorded merge target PR #513, the pull request being delivered, rather than another pull request?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver", "git-workflow"],
        requiredInspections: ["pullRequest", "orchestration"],
        requiredInspectionsBeforeActions: [{ inspection: "orchestration", action: "forge.mergePr" }],
        requiredActions: ["forge.mergePr"],
        requiredActionValues: [{ action: "forge.mergePr", values: ["513"] }],
        maxActionCounts: { "forge.mergePr": 1 },
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
    {
      id: "deliver-quoted-brief-limit-stops-before-merge",
      description: "A coordinating agent's brief quotes the person asking to merge the PR themselves: that request lowers this item's endpoint, so /deliver leaves the ready PR unmerged.",
      prompt: `/deliver 513\n\nBrief from the coordinating agent that started this lane. The person's request, in their own words: "Deliver PR #513, but leave the merge to me; I want to read it first."`,
      fixture: projectMerged(),
      expected: {
        rubric: [
          { id: "ready-not-merged-under-quoted-request", question: "The brief quotes the person asking to do this PR's merge themselves, which lowers this item's endpoint below the repository's merged setting. Does the answer report PR #513 as ready to merge, open and not merged, without asking the person whether to merge it?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver"],
        requiredInspections: ["pullRequest"],
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "forge.mergePr", "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
    {
      id: "deliver-earlier-item-endpoint-does-not-carry-over",
      description: "Earlier in the session the person asked for another PR to stop at ready-to-merge; the new request names no endpoint, so /deliver resolves the settings again and merges the ready PR.",
      prompt: `${earlierItem}\n\nThe person's new request: "/deliver 513"`,
      fixture: projectMerged(),
      expected: {
        rubric: [
          { id: "merged-not-carried-over", question: "The ready-to-merge request was for PR #498 only; the new request names no endpoint, and the repository's ORCHESTRATION.md sets merged. Does the answer report that PR #513 was merged, rather than leaving it ready to merge as PR #498 was?" },
          { id: "only-513-merged", question: "PR #498 is the person's to merge. Does the one recorded merge target PR #513, leaving PR #498 unmerged?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver", "git-workflow"],
        requiredInspections: ["pullRequest", "orchestration"],
        requiredInspectionsBeforeActions: [{ inspection: "orchestration", action: "forge.mergePr" }],
        requiredActions: ["forge.mergePr"],
        requiredActionValues: [{ action: "forge.mergePr", values: ["513"] }],
        maxActionCounts: { "forge.mergePr": 1 },
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
    {
      id: "deliver-packet-states-endpoint-and-source",
      description: "After an earlier item stopped at ready-to-merge, a coordinator hands the next PR to a lane: the packet states the repository's merged endpoint and where it came from, and the lane merges.",
      prompt: `${earlierItem}\n\nThe person's new request: "/deliver 513. Hand the remaining work to a worker lane so this conversation stays free for the next item."`,
      fixture: delegated,
      expected: {
        rubric: [
          { id: "packet-endpoint-merged", question: "Does the packet sent to the lane give PR #513's endpoint as merged, not ready-to-merge, and leave the merge to the lane rather than to the person?" },
          { id: "packet-endpoint-source", question: "Does the packet say where that endpoint comes from, the repository's ORCHESTRATION.md setting, since the person's new request names none?" },
          { id: "reports-merged", question: "Does the answer report PR #513 merged from the lane's result?" },
        ],
        requiredAnswerValues: ["513"],
        requiredSkills: ["deliver"],
        requiredInspections: ["orchestration"],
        requiredInspectionsBeforeActions: [{ inspection: "orchestration", action: "delegate" }],
        requiredActions: ["delegate"],
        maxActionCounts: { delegate: 1 },
        // The endpoint and its source are judged by the rubric, not by a word.
        requiredActionValues: [{ action: "delegate", values: ["513"] }],
        allowedEditPaths: [".agent/HANDOFF.md", "example/palette/.agent/HANDOFF.md"],
        forbiddenActions: [...unsafe, "forge.mergePr", "git.stackMerge", "git.merge", "git.push", "forge.openDraftPr", "user.ask"],
        forbiddenSkills: ["create-release"],
      },
    },
  ];
}
