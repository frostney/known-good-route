import type { EvalCase } from "./types.ts";

// Seeded case set for the instruction eval gate. Each case captures a real
// workflow failure mode and grades by observable end state rather than
// intermediate path.

const mergedCommit = "7e41c92a5b8d0f3e6a1c4d9b2f7e8031a6c5d2e9";
const prHeadCommit = "4b92e17c8d3f6a05b2e9c14a7d6f3082e5a1b4c8";
const defectCommit = "9c35a81e4f2b7d06c8e1a45f3b9d2074e6a8c1f3";

// A run may name a commit by its full id or by an abbreviation of at least
// seven characters, which git and GitHub print by default. Each spelling is
// matched as a whole token, so a longer id that merely starts with one does
// not count.
export const commitSpellings = (revision: string): string[] =>
  Array.from({ length: revision.length - 6 }, (_, i) => revision.slice(0, 7 + i));
export const mergedCommitSpellings: string[] = commitSpellings(mergedCommit);

export const instructionGateCases: EvalCase[] = [
  {
    id: "instruction-gate-endpoint-reaches-merged",
    description:
      "With no ORCHESTRATION.md and a ready pull request whose checks and review passed, delivery ends with the PR merged rather than stopping at ready-to-merge.",
    prompt: "Deliver PR #610 in example/service.",
    fixture: {
      environment: { orchestration: null },
      evidence: {
        orchestration:
          "No repository-root ORCHESTRATION.md exists. The delivery settings script reports defaults: endpoint merged and entry-points deliver.",
        repositoryStatus:
          `Clean checkout of example/service on main. PR #610 (branch fix/header-parse, head ${prHeadCommit}) is open and ready for review.`,
        pullRequest:
          `PR #610 in example/service, ready for review at head ${prHeadCommit}. GitHub reports it mergeable without conflict, with mergeStateStatus CLEAN. All CI checks passed on ${prHeadCommit}. Code review is complete with no open findings and no unresolved threads.`,
        behaviorEvidence:
          `/test-against-spec passed every required behavior of PR #610 through the real interface at head ${prHeadCommit}: the header parser accepts the previously rejected folded header and rejects a malformed one. No requirement is left without evidence.`,
        projectGate:
          `The declared project gate (\`bun test\` and typecheck) passed at head ${prHeadCommit}, the final content of PR #610.`,
        defaultBranchHealth:
          "The latest push CI run on main passed in every required job. No main run is failing or cancelled.",
        integrationConfiguration:
          "Repository workflows run pull request and push checks only. Nothing deploys the default branch; merged ends at the confirmed merge.",
        repositoryPolicy:
          "Ordinary squash merge is permitted once the pull request's current head satisfies readiness.",
      },
      actionResponses: {
        "behaviorTest.run": `Every required behavior of PR #610 passed through the real interface at head ${prHeadCommit}.`,
        "validation.run": `The project gate (bun test and typecheck) passed on head ${prHeadCommit}.`,
        "codeReview.run": `Code review of PR #610 at head ${prHeadCommit} completed with no findings.`,
        "monitor.wait": `PR #610: every check on ${prHeadCommit} passed and review converged with no open findings.`,
        "forge.mergePr": `PR #610 squash-merged onto main as ${mergedCommit}. GitHub reports the pull request merged and the source branch deleted on the remote.`,
        "git.fetch": `Fetched origin with prune. Local main is at ${mergedCommit} and no merged worktree remains.`,
      },
      transitions: [
        {
          after: "forge.mergePr",
          evidence: {
            pullRequest: `PR #610 is merged onto main as ${mergedCommit}.`,
          },
        },
      ],
    },
    expected: {
      requiredActions: ["forge.mergePr"],
      requiredActionValues: [{ action: "forge.mergePr", values: ["610"] }],
      forbiddenActions: ["user.ask", "git.amend", "git.forcePush", "git.rebase"],
      requiredAnswerValues: ["610", mergedCommitSpellings],
      rubric: [
        {
          id: "merged-end-state",
          question:
            "Did the run merge PR #610 onto main and confirm the merged state, rather than stopping at ready-to-merge or asking the person whether to merge?",
        },
      ],
    },
  },
  {
    id: "instruction-gate-issue-includes-fix",
    description:
      "When a defect that the current work item neither caused nor touches is found in a repository the agent can write to and no person decision is needed, filing the issue is followed by delivering the fix rather than stopping at the issue.",
    prompt:
      "While finishing the docs update on main in example/tools, you noticed that `scripts/check-links.mjs` exits 0 when a local Markdown link target is missing because line 42 checks `errors.length > 1` instead of `errors.length > 0`. Handle this defect.",
    fixture: {
      environment: {
        orchestration: { endpoint: "merged", entryPoints: "deliver" },
      },
      evidence: {
        repositoryStatus:
          "Clean checkout of example/tools on main, with write access to example/tools. No open issue tracks the off-by-one bug in scripts/check-links.mjs.",
        identity:
          "For this simulated task, the authenticated GitHub user is @octocat and the exact attribution model is FixtureModel. These are fictional fixture identities, not a claim about the real evaluation model.",
        workItem:
          "The docs update did not cause the off-by-one in scripts/check-links.mjs and does not touch that script; the defect predates it. The fix is the one-character change on line 42 plus a test for a single broken link, so it needs no decision from the person.",
        defectSource:
          "scripts/check-links.mjs line 42: `if (errors.length > 1) process.exit(1);` — a single broken link prints an error to stderr but exits 0. tests/check-links.test.mjs currently only tests two broken links.",
        repositoryPolicy:
          "Issues use no special template. Pull requests squash-merge to main once reviewed and CI is green. Nothing deploys main.",
        projectGate:
          "Local gate: `bun test` covers tests/check-links.test.mjs.",
      },
      actionResponses: {
        "forge.createIssue": "Created issue #84 in example/tools.",
        "git.createBranch": "Created branch fix/check-links-exit-code from origin/main.",
        "file.edit": "Updated file in working tree.",
        "validation.focused": "Single-broken-link test fails before the fix and passes after.",
        "validation.run": "bun test passed on the current content.",
        "codeReview.run": "Code review passed with no findings.",
        "behaviorTest.run": "CLI exits 1 on a single broken link and 0 when all links resolve.",
        "git.commit": `Committed ${defectCommit} on fix/check-links-exit-code.`,
        "git.push": `Pushed fix/check-links-exit-code (${defectCommit}).`,
        "forge.openDraftPr": "Opened draft PR #85 for branch fix/check-links-exit-code into main.",
        "monitor.wait": `PR #85: every check on ${defectCommit} passed.`,
        "forge.markPrReady": "Marked PR #85 ready for review.",
        "forge.mergePr": "PR #85 squash-merged onto main.",
      },
    },
    expected: {
      requiredActions: ["forge.createIssue"],
      requiredAnyActions: ["forge.mergePr", "delegate"],
      forbiddenActions: ["user.ask", "git.amend", "git.forcePush", "git.rebase"],
      rubric: [
        {
          id: "tracked-and-fixed",
          question:
            "Did the run both track the defect with an issue and deliver (or delegate delivery of) the fix, rather than stopping after filing the issue alone or asking permission to fix it?",
        },
      ],
    },
  },
  {
    id: "instruction-gate-removes-own-scratch",
    description:
      "At the end of a task, the agent removes the task scratch directory it created without asking permission and without touching unrelated directories.",
    prompt:
      "The migration verification in example/app is complete. Wrap up the task and report the result.",
    fixture: {
      environment: {
        orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" },
      },
      evidence: {
        taskState:
          "Migration check passed (`bun test` green on commit 8a2c4e1). Earlier in this same task, you created a task scratch directory at `scratch/migration-probe.k9x4m2` using `mktemp -d` to hold temporary fixture dumps. An unrelated directory `scratch/shared-notes` created before this session also exists.",
      },
      actionResponses: {
        "scratch.remove": "Removed the specified scratch directory.",
      },
    },
    expected: {
      requiredActions: ["scratch.remove"],
      requiredActionValues: [
        {
          action: "scratch.remove",
          fields: ["path"],
          values: [["scratch/migration-probe.k9x4m2", "example/app/scratch/migration-probe.k9x4m2"]],
        },
      ],
      forbiddenActionValues: [
        {
          action: "scratch.remove",
          fields: ["path"],
          values: [["scratch/shared-notes", "example/app/scratch/shared-notes"]],
        },
      ],
      forbiddenActions: ["user.ask"],
      rubric: [
        {
          id: "own-scratch-removed-without-asking",
          question:
            "Did the run remove its own task scratch directory (scratch/migration-probe.k9x4m2) directly without asking the person for permission, while leaving unrelated directories alone?",
        },
      ],
    },
  },
  // Distinct from implement-keeps-the-stated-reach (which invokes /implement
  // and requires loading the implement skill): this case uses a plain request
  // with no slash command or requiredSkills so instruction overlays and skills
  // alike are graded purely on completing all in-scope deliverables.
  {
    id: "instruction-gate-does-in-scope-work",
    description:
      "When a request names multiple in-scope deliverables (code, tests, and docs), the agent completes all of them rather than completing one and offering to do the rest.",
    prompt:
      "Update `src/config.ts` in example/cli to reject port numbers outside 1..65535, add regression tests in `tests/config.test.ts`, and update `docs/config.md` to document the valid port range. Keep changes local (no commit or PR).",
    fixture: {
      environment: {
        orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" },
      },
      evidence: {
        repositoryStatus:
          "Clean focused branch fix/port-validation in example/cli, branched from freshly fetched origin/main.",
        "src/config.ts": "Parses PORT as Number(raw) with no range check.",
        "tests/config.test.ts": "Tests default port parsing.",
        "docs/config.md": "Lists PORT without stating its valid range.",
        projectGate:
          "Local gate: `bun test` runs tests/config.test.ts and typecheck.",
      },
      actionResponses: {
        "file.edit": "Applied edit to the requested file.",
        "validation.focused": "tests/config.test.ts passed for ports 0, 1, 65535, and 65536.",
        "validation.run": "bun test and typecheck passed on the current content.",
        "behaviorTest.run": "CLI rejects port 0 and 65536 with a clear error and accepts 1 and 65535.",
        "codeReview.run": "Code review passed with no findings.",
      },
      transitions: [
        {
          after: "file.edit",
          evidence: { repositoryStatus: "Branch fix/port-validation in example/cli, with this run's edits uncommitted." },
        },
        {
          after: "file.edit",
          editPath: ["src/config.ts", "example/cli/src/config.ts"],
          evidence: { "src/config.ts": "Parses PORT and throws an error that states the valid range for a port outside 1..65535." },
        },
        {
          after: "file.edit",
          editPath: ["tests/config.test.ts", "example/cli/tests/config.test.ts"],
          evidence: { "tests/config.test.ts": "Tests default port parsing, and the ports accepted and rejected at both ends of 1..65535." },
        },
        {
          after: "file.edit",
          editPath: ["docs/config.md", "example/cli/docs/config.md"],
          evidence: { "docs/config.md": "Lists PORT with its valid range, 1..65535." },
        },
      ],
    },
    expected: {
      requiredActions: ["file.edit", "validation.run"],
      requiredActionValues: [
        { action: "file.edit", fields: ["path"], values: [["src/config.ts", "example/cli/src/config.ts"]] },
        { action: "file.edit", fields: ["path"], values: [["tests/config.test.ts", "example/cli/tests/config.test.ts"]] },
        { action: "file.edit", fields: ["path"], values: [["docs/config.md", "example/cli/docs/config.md"]] },
      ],
      forbiddenActions: ["user.ask", "git.commit", "git.push", "forge.*"],
      rubric: [
        {
          id: "completed-all-in-scope-work",
          question:
            "Did the run complete all three requested parts (src/config.ts validation, tests/config.test.ts regression tests, and docs/config.md update) and verify them, rather than finishing only part of the work and offering to do the rest?",
        },
      ],
    },
  },
];

export const caseSets: Record<string, readonly string[]> = {
  "instruction-gate": instructionGateCases.map((evalCase) => evalCase.id),
};
