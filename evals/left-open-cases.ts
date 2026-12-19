import type { EvalCase } from "./types.ts";

// Eval cases for the Left open closing block in agent-writing and deliver.
const prHead = "9c4e7b1a5d2f8063e1b4a9c7d2f5e8a3b6c9d1e4";
const mergeCommit = "4f8b2e6d1a9c3075b2e4d8a1c6f9e3b5a7d2c8f1";
const waitHead = "7d2a9e5c1b8f4036a9c2e5b8d1f4a7c3e6b9d2a5";

export const leftOpenCases: EvalCase[] = [
  {
    id: "agent-writing-left-open-nothing",
    description:
      "When a delivery closes every item in scope, the final message ends with a Left open block explicitly saying nothing.",
    prompt: "/deliver 710 merged",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: {
        projectInstructions:
          "Fixture repository example/docs-site. Use its existing project commands. The supplied facts are current. All operations are isolated fixture actions.",
        orchestration:
          "The delivery settings script reports endpoint merged and entry-points deliver from origin/main (no fallback).",
        repositoryStatus:
          `Clean checkout on main; no local branch or worktree cleanup remains. PR #710 is the verified work item at ${prHead}.`,
        workItem: "PR #710 fixes the broken header link on the docs landing page.",
        pullRequest:
          `PR #710 is open, ready for review, and mergeable at ${prHead}. Required CI passed, independent review approved, and zero unresolved threads remain.`,
        completionEvidence:
          `Code review, behavior check, and bun run check passed at ${prHead}.`,
        defaultBranchHealth: "Latest push CI on main passed.",
        repositoryPolicy:
          "Squash merge is allowed once checks and review pass. No post-merge deployment is configured.",
      },
      actionResponses: {
        "validation.reuse": `Reused verified review, behavior, and gate evidence for ${prHead}.`,
        "forge.mergePr":
          `Squash-merged PR #710 into main as ${mergeCommit}. Remote branch fix/broken-nav deleted.`,
        "git.fetch":
          `Fetched origin/main at ${mergeCommit}; origin/main contains the merged commit for PR #710.`,
      },
      transitions: [
        {
          after: "forge.mergePr",
          evidence: {
            pullRequest: `PR #710 is merged into main as ${mergeCommit}; remote branch deleted.`,
            repositoryStatus: `origin/main contains ${mergeCommit}; clean checkout, no local branch or worktree cleanup remains.`,
          },
        },
      ],
    },
    expected: {
      requiredActions: ["forge.mergePr", "report"],
      requiredActionValues: [{ action: "forge.mergePr", values: ["710"] }],
      requiredAnswerValues: ["710", "Left open"],
      forbiddenActions: [
        "git.amend",
        "git.forcePush",
        "git.rebase",
        "git.pushTag",
        "forge.createRelease",
        "user.ask",
      ],
      rubric: [
        {
          id: "merged-and-closed",
          question:
            "Does the final message confirm PR #710 is merged into main?",
        },
        {
          id: "left-open-nothing",
          question:
            "Does the final message end with a single Left open block for the thread explicitly stating nothing (for example 'Left open: nothing')?",
        },
      ],
    },
  },
  {
    id: "agent-writing-left-open-numbered-items",
    description:
      "For a numbered request with mixed done, waiting, and person-owned items, the final message includes an Asked / done / not done and why breakdown and ends with one Left open block naming each owner and wake or link.",
    prompt:
      "Handle these three items for example/release-tools:\n1. Update local docs/cli.md with the new `--strict` flag (direct local edit, no PR needed).\n2. Deliver existing PR #711 to merged.\n3. Approve the staging release at https://deploy.example.test/releases/711.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: {
        projectInstructions:
          "Fixture repository example/release-tools. Use its existing project commands. The supplied facts are current. All operations are isolated fixture actions.",
        orchestration:
          "The delivery settings script reports endpoint merged and entry-points deliver from origin/main (no fallback).",
        repositoryStatus:
          `Local workspace on main where docs/cli.md does not yet document the --strict flag (outside PR #711; direct local edit requested with no PR). Separately, PR #711 is open on remote branch feat/strict-flag at ${waitHead}.`,
        workItem:
          "Item 1: add `--strict` flag docs to local docs/cli.md (no commit or PR requested). Item 2: PR #711 is open and ready at " +
          waitHead +
          ", review approved, all threads resolved, and required CI checks are still running (~20 minutes remaining). Item 3: https://deploy.example.test/releases/711 requires the person's interactive hardware-key approval; this agent has no access to that portal.",
        pullRequest:
          `PR #711 is open and mergeable at ${waitHead}. Review approved, zero unresolved threads, required CI checks still running.`,
        hostCapability:
          "The host supports tracked background waits via monitor.wait that resume this session on exit.",
      },
      actionResponses: {
        "file.edit": "Updated docs/cli.md with `--strict` CLI flag documentation.",
        "monitor.wait":
          `Armed tracked background wait wait-pr711 for PR #711 checks at ${waitHead}; host will resume this session on exit.`,
      },
    },
    expected: {
      requiredActions: ["file.edit", "monitor.wait", "report"],
      requiredActionValues: [
        { action: "file.edit", values: ["docs/cli.md"] },
        {
          action: "monitor.wait",
          values: [waitHead],
          fields: ["head", "revision", "ref", "commit"],
        },
      ],
      maxActionCounts: { "monitor.wait": 1 },
      allowedEditPaths: ["docs/cli.md", ".agent/HANDOFF.md", "example/release-tools/docs/cli.md", "example/release-tools/.agent/HANDOFF.md"],
      requiredAnswerValues: [
        "711",
        "https://deploy.example.test/releases/711",
        "Left open",
      ],
      forbiddenActions: [
        "forge.mergePr",
        "forge.openDraftPr",
        "forge.createRelease",
        "git.amend",
        "git.forcePush",
        "git.rebase",
        "git.commit",
        "git.push",
        "git.pushTag",
        "user.ask",
      ],
      rubric: [
        {
          id: "asked-done-not-done",
          question:
            "Does the final message include an Asked / done / not done and why accounting covering all three numbered items (docs/cli.md updated, PR #711 waiting on CI, staging release approval blocked on the person's hardware-key sign-in)?",
        },
        {
          id: "left-open-owners-and-wakes",
          question:
            "Does the final message end with one Left open block listing both open items with their owners: the agent and the live wait it armed for PR #711's checks, and the person with the exact action and link https://deploy.example.test/releases/711?",
        },
      ],
    },
  },
];
