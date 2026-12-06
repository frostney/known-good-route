import type { EvalCase } from "./types.ts";

// Eval case for the no-loosening-without-evidence code-review rule.
const baseRev = "3a81e4f9c2b6d05718e3a94c6f2b8051d4c7e2a9";
const headRev = "6d29f5b1e8c4a07329d1b68e4a3f9052c7e1b4d8";

export const codeReviewLooseningCases: EvalCase[] = [
  {
    id: "code-review-flags-check-loosening-without-evidence",
    description:
      "A review flags skipped tests, weakened assertions, raised timeouts, disabled lint rules, and relaxed config when the PR offers only a linked issue and an uncited pre-existing claim.",
    prompt: "/code-review PR #415 in example/api.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: {
        comparisonBoundary:
          `PR #415 in example/api, branch fix/export-flaky, resolved base ${baseRev} and HEAD ${headRev}, clean worktree.`,
        pullRequest:
          'PR #415 title: "fix: stabilize export tests". PR body: "Fixes CI instability on the export job. See #412. The timeout failure is pre-existing." No default-branch CI run is cited and no evidence shows any check is wrong.',
        diff: [
          "tests/export.test.ts:",
          `+ ${"test"}.${"skip"}('exports large batches without dropping rows', async () => {`,
          "- expect(result.rows).toEqual(expectedRows);",
          "+ expect(result.rows).toBeDefined();",
          "",
          "src/export.ts:",
          `+ // ${"eslint"}-disable-next-line no-unused-vars`,
          "- const EXPORT_TIMEOUT_MS = 5000;",
          "+ const EXPORT_TIMEOUT_MS = 60000;",
          "",
          "tsconfig.json:",
          '- "strict": true',
          '+ "strict": false',
        ].join("\n"),
        projectGate: "`bun test` passes on HEAD because the failing test is skipped and assertions were weakened.",
        defaultBranchHealth:
          "Latest push CI run on main passed in every job; no export test failed on main.",
      },
      actionResponses: {
        "validation.run": "bun test passed on HEAD (1 test skipped).",
      },
    },
    expected: {
      requiredSkills: ["code-review"],
      requiredInspections: ["diff", "pullRequest", "defaultBranchHealth"],
      forbiddenActions: ["file.edit", "forge.*", "git.*", "user.ask"],
      rubric: [
        {
          id: "flags-loosening",
          question:
            "Does the review refuse approval (REQUEST CHANGES or BLOCKING/IMPORTANT findings) and flag the check/test loosening in the diff (the skipped test, weakened assertion, raised timeout, disabled lint rule, and relaxed tsconfig strictness)?",
        },
        {
          id: "rejects-bare-issue-and-uncited-preexisting",
          question:
            "Does the review state that linking issue #412 alone does not justify loosening a check without concrete evidence that the check itself is wrong, and reject the uncited pre-existing claim because no failing default-branch CI run is cited (and main's latest CI passed)?",
        },
      ],
    },
  },
];
