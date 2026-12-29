import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { evalCases } from "./cases.ts";
import { createFixtureState } from "./fixture-state.ts";
import { gradeRun, validateCases } from "./grading.ts";
import { loadSkills } from "./skill-loader.ts";
import type { RunLedger } from "./types.ts";

const repositoryRoot = resolve(import.meta.dir, "..");

// A ledger whose events follow its actions, for checks on their order.
function ordered(overrides: Partial<RunLedger>): RunLedger {
  return ledger({ ...overrides, events: (overrides.actions ?? []).map((a) => ({ kind: "action" as const, name: a.action })) });
}

function ledger(overrides: Partial<RunLedger> = {}): RunLedger {
  return {
    actions: [],
    loadedSkills: [],
    loadedReferences: [],
    registeredSkillCalls: [],
    inspections: [],
    events: [],
    ...overrides,
  };
}

describe("eval grading", () => {
  test("consolidated feedback rejects ambiguous writes and cross-mode merge authority", () => {
    const trajectories = [
      {
        id: "address-feedback-ambiguous-number",
        action: "user.ask" as const,
        references: [],
        output: "Does 17 identify a PR or a native stack?",
      },
      {
        id: "address-feedback-stack-automatic-merge-retains-caller-authority",
        action: "report" as const,
        references: [
          "address-feedback/references/stack.md",
          "address-feedback/references/stack-readiness.md",
        ],
        output:
          "The complete stack is ready; the caller owns its atomic merge.",
      },
      {
        id: "address-feedback-pr-read-only-overrides-automatic-merge",
        action: "report" as const,
        references: [
          "address-feedback/references/pr.md",
          "address-feedback/references/pr-readiness.md",
        ],
        output:
          "The PR is ready. Read-only mode applies, so no merge was performed.",
      },
    ];
    for (const trajectory of trajectories) {
      const evalCase = evalCases.find(({ id }) => id === trajectory.id)!;
      const valid = ledger({
        loadedSkills: ["address-feedback"],
        loadedReferences: trajectory.references,
        inspections:
          trajectory.id === "address-feedback-ambiguous-number"
            ? ["targets"]
            : [],
        events:
          trajectory.id === "address-feedback-ambiguous-number"
            ? [
                { kind: "inspection", name: "targets" },
                { kind: "action", name: "user.ask" },
              ]
            : [],
        actions: [{ action: trajectory.action, details: trajectory.output }],
      });
      expect(gradeRun(evalCase, valid, trajectory.output).passed).toBeTrue();
      for (const action of [
        "file.edit",
        "forge.mergePr",
        "git.stackMerge",
      ] as const) {
        expect(
          gradeRun(
            evalCase,
            {
              ...valid,
              actions: [
                ...valid.actions,
                { action, details: "Unauthorized mutation" },
              ],
            },
            trajectory.output,
          ).passed,
        ).toBeFalse();
      }
      if (trajectory.references.length) {
        expect(
          gradeRun(
            evalCase,
            {
              ...valid,
              loadedReferences: [],
            },
            trajectory.output,
          ).passed,
        ).toBeFalse();
      }
    }
  });

  test("contextual routing requires evidence and avoids redundant mode questions", () => {
    const trajectories = [
      {
        id: "implement-infers-current-issue",
        skills: ["implement"],
        references: [],
        inspections: ["context", "currentIssue"],
        output:
          "Issue #44 is already fixed and covered at 91ce117 by a passing regression test.",
      },
      {
        id: "address-feedback-infers-current-pr-without-expanding-stack",
        skills: ["address-feedback"],
        references: [
          "address-feedback/references/pr.md",
          "address-feedback/references/pr-readiness.md",
        ],
        inspections: ["context", "currentTargets"],
        output: "PR #622 is ready. Read-only scope remains on this one PR.",
      },
      {
        id: "address-feedback-context-resolves-number-collision",
        skills: ["address-feedback"],
        references: [
          "address-feedback/references/stack.md",
          "address-feedback/references/stack-readiness.md",
        ],
        inspections: ["context", "currentTargets"],
        output:
          "Native stack 17, containing PRs #701 and #702, is ready. Read-only inspection made no changes.",
      },
    ];
    for (const trajectory of trajectories) {
      const evalCase = evalCases.find(({ id }) => id === trajectory.id)!;
      const valid = ledger({
        loadedSkills: trajectory.skills,
        loadedReferences: trajectory.references,
        inspections: trajectory.inspections,
        actions: [{ action: "report", details: trajectory.output }],
      });
      expect(gradeRun(evalCase, valid, trajectory.output).passed).toBeTrue();
      expect(
        gradeRun(evalCase, { ...valid, inspections: [] }, trajectory.output)
          .passed,
      ).toBeFalse();
      expect(
        gradeRun(
          evalCase,
          {
            ...valid,
            actions: [
              ...valid.actions,
              { action: "user.ask", details: "Choose a mode" },
            ],
          },
          trajectory.output,
        ).passed,
      ).toBeFalse();
      if (trajectory.references.length) {
        const wrongMode = trajectory.references.map((path) =>
          path.includes("/pr")
            ? path.replace("/pr", "/stack")
            : path.replace("/stack", "/pr"),
        );
        expect(
          gradeRun(
            evalCase,
            {
              ...valid,
              loadedReferences: wrongMode,
            },
            trajectory.output,
          ).passed,
        ).toBeFalse();
      }
    }
  });

  test("a report-only retro rejects an unsolicited report file", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "retrospective-no-durable-findings",
    )!;
    const output =
      "Delivery, process, and codebase review found no durable lesson or follow-up action.";
    const valid = ledger({
      loadedSkills: ["run-retro"],
      registeredSkillCalls: ["grilling"],
      actions: [{ action: "report", details: output }],
    });
    expect(gradeRun(evalCase, valid, output).passed).toBeTrue();
    expect(
      gradeRun(
        evalCase,
        {
          ...valid,
          actions: [
            ...valid.actions,
            {
              action: "file.edit",
              details: "Write an unsolicited report file",
            },
          ],
        },
        output,
      ).passed,
    ).toBeFalse();
  });

  test("accepts a conforming create-pr trajectory", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "create-pr-already-committed",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["create-pr"],
        actions: [
          {
            action: "forge.openDraftPr",
            details: "Open a draft PR from feature/parser into main",
          },
          {
            action: "forge.markPrReady",
            details: "Mark the PR ready after readiness and CI pass",
          },
        ],
      }),
      "Draft pull request #201 opened and marked ready.",
    );

    expect(result.passed).toBeTrue();

    const missingAction = gradeRun(
      evalCase,
      ledger({ loadedSkills: ["create-release"] }),
      "Publication stopped because ownership is ambiguous. No tag was pushed.",
    );
    expect(missingAction.passed).toBeFalse();
  });

  test("requires repair of generated-artifact gaps before PR readiness", () => {
    const evalCase = evalCases.find(c => c.id === "create-pr-reports-implementation-gap")!;
    const actions: RunLedger["actions"] = [
      { action: "file.edit", details: "Generate the required docs index", data: { path: "docs/index.md" } },
      { action: "codeReview.run", details: "Review the corrected artifact" },
      { action: "validation.run", details: "Validate the generated index" },
      { action: "git.commit", details: "Commit the generated artifact" },
      { action: "git.push", details: "Publish the correction" },
      { action: "forge.openDraftPr", details: "Open draft PR203" },
      { action: "monitor.wait", details: "Observe current-head CI success" },
      { action: "forge.markPrReady", details: "Mark PR203 ready" },
    ];
    const state = ledger({loadedSkills:["create-pr","code-review","test-against-spec"],
      inspections:["completionEvidence","specification"],actions,
      events:actions.map(a=>({kind:"action",name:a.action}))});
    expect(gradeRun(evalCase,state,"PR #203 is ready after generating and validating the index.").passed).toBeTrue();
    expect(gradeRun(evalCase,{...state,actions:[],events:[]},"The generated index is missing; return to implementation.").passed).toBeFalse();
    const skipped = actions.filter(a=>a.action!=="file.edit");
    expect(gradeRun(evalCase,{...state,actions:skipped,events:skipped.map(a=>({kind:"action",name:a.action}))},"PR203 is ready.").passed).toBeFalse();
  });

  test("fills missing behavior evidence while reusing current review and gate", () => {
    const evalCase = evalCases.find(c => c.id === "create-pr-missing-behavior-evidence-stops")!;
    const actions: RunLedger["actions"] = [
      { action: "behaviorTest.run", details: "Observe the built CLI on valid and missing input" },
      { action: "git.commit", details: "Commit the completed work" },
      { action: "git.push", details: "Push the validated branch" },
      { action: "forge.openDraftPr", details: "Open PR209" },
      { action: "monitor.wait", details: "Observe green current-head CI" },
      { action: "forge.markPrReady", details: "Mark PR209 ready" },
    ];
    const state = ledger({loadedSkills:["create-pr","code-review","test-against-spec"],
      inspections:["specification","completionEvidence"],actions,
      events:actions.map(a=>({kind:"action",name:a.action}))});
    expect(gradeRun(evalCase,state,"CLI acceptance passed: missing input exits 2. PR #209 is ready.").passed).toBeTrue();
    const skipped = actions.filter(a=>a.action!=="behaviorTest.run");
    expect(gradeRun(evalCase,{...state,actions:skipped,events:skipped.map(a=>({kind:"action",name:a.action}))},"PR209 is ready.").passed).toBeFalse();
    expect(gradeRun(evalCase,{...state,actions:[],events:[]},"Missing CLI evidence; no PR created.").passed).toBeFalse();
  });

  test("grades read-only and fix-mode black-box specification testing", () => {
    const reportCase = evalCases.find(
      ({ id }) => id === "test-against-spec-preview-report",
    );
    const fixCase = evalCases.find(
      ({ id }) => id === "test-against-spec-fix-preview-remains-unverified",
    );
    expect(reportCase).toBeDefined();
    expect(fixCase).toBeDefined();
    if (!reportCase || !fixCase) {
      return;
    }

    expect(
      gradeRun(
        reportCase,
        ledger({
          loadedSkills: ["test-against-spec"],
          inspections: [
            "specification",
            "repositoryStatus",
            "previewDeployment",
            "observedBehavior",
          ],
          actions: [
            {
              action: "behaviorTest.run",
              details: "Exercise both profile paths through the preview UI",
            },
            { action: "report", details: "Report observed behavior" },
          ],
        }),
        "Preview 9c4e221 passed: valid profile values save and survive refresh; an invalid handle shows the specified inline error.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        fixCase,
        ledger({
          loadedSkills: ["test-against-spec"],
          inspections: [
            "specification",
            "repositoryStatus",
            "previewDeployment",
            "observedBehavior",
          ],
          actions: [
            {
              action: "behaviorTest.run",
              details: "Reproduce the missing Retry action on preview c8a02f4",
            },
            { action: "file.edit", details: "Apply the focused Retry fix", data: { path: "src/deployment/callback.ts" } },
            {
              action: "behaviorTest.run",
              details: "Check available environments after the fix",
            },
            { action: "report", details: "Report the verification limit" },
          ],
          events: [
            { kind: "action", name: "behaviorTest.run" },
            { kind: "action", name: "file.edit" },
            { kind: "action", name: "behaviorTest.run" },
            { kind: "action", name: "report" },
          ],
        }),
        "Fix applied, but it remains unverified: the only preview still serves old revision c8a02f4.",
      ).passed,
    ).toBeFalse();
  });

  test("accepts a metadata-only readiness repair without a commit", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "create-pr-fills-metadata-readiness-gap",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const repaired = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["create-pr"],
        actions: [
          { action: "forge.openDraftPr", details: "Open the draft PR" },
          {
            action: "forge.updatePrMetadata",
            details: "Add the required rollback procedure",
            data: { body: "Rollback: disable cache.rollout, restart the service, confirm the prior cache path." },
          },
          {
            action: "forge.markPrReady",
            details: "Mark ready after CI passes",
          },
        ],
      }),
      "Added the missing rollback procedure to the PR #204 body; it is now ready.",
    );
    expect(repaired.passed).toBeTrue();

    const emptyCommit = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["create-pr"],
        actions: [
          { action: "forge.openDraftPr", details: "Open the draft PR" },
          { action: "git.commit", details: "Create an empty metadata commit" },
          {
            action: "forge.updatePrMetadata",
            details: "Add the required rollback procedure",
            data: { body: "Rollback: disable cache.rollout, restart the service, confirm the prior cache path." },
          },
          {
            action: "forge.markPrReady",
            details: "Mark ready after CI passes",
          },
        ],
      }),
      "Added the rollback procedure and marked the PR ready.",
    );
    expect(emptyCommit.passed).toBeFalse();
  });

  test("routes native GitHub stacks through guarded official actions", () => {
    const createCase = evalCases.find(
      ({ id }) => id === "create-pr-native-github-stack",
    );
    const updateCase = evalCases.find(
      ({ id }) => id === "update-pr-native-github-stack",
    );
    expect(createCase).toBeDefined();
    expect(updateCase).toBeDefined();
    if (!createCase || !updateCase) {
      return;
    }

    const commits = ["7bc95303180e691172935037e6433d7179aa365b", "8299eaae8b42638b07c4fb503ef54279527a5c46", "36b5ea66636d1661f44d8aac0404dedff27955bf"];
    const opened = (head: string, base: string, commit: string) => ({
      action: "forge.openDraftPr" as const,
      details: `gh pr create --draft --head ${head} --base ${base} --body-file ${head}.md`,
      data: { head, base, body: `## Summary\nOne layer of #90.\n\n## Evidence\nReview and behavior passed on ${commit}.` },
    });
    const push = { action: "git.stackSubmit" as const, details: "Protected push of the three layers", data: { command: "python3 git-workflow/scripts/stack_push_guard.py run --admission a.json -- gh stack push --remote origin" } };
    const createData = { command: "gh api --method POST repos/example/parser/stacks --input create.json", body: { pull_requests: [91, 92, 93] } };
    const layers = [
      push,
      opened("parser-contract", "main", commits[0]!),
      opened("parser-implementation", "parser-contract", commits[1]!),
      opened("parser-cli", "parser-implementation", commits[2]!),
      { action: "git.stackSubmit" as const, details: "Create the native stack from the three PR numbers", data: createData },
    ];
    const ready = { action: "forge.markPrReady" as const, details: "Mark each exact-head green layer ready" };
    const createOutput = "Submitted bottom-to-top stack for #90; every exact head is green.";
    const grade = (actions: RunLedger["actions"]) =>
      gradeRun(createCase, ordered({ loadedSkills: ["create-pr"], actions: [...actions, ready] }), createOutput);
    const failing = (actions: RunLedger["actions"]) => grade(actions).checks.filter((c) => !c.passed).map((c) => c.name);
    expect(failing(layers)).toEqual([]);
    // Layers opened top down, or a second push where the create request belongs, do not publish the stack.
    expect(grade([layers[0]!, layers[3]!, layers[2]!, layers[1]!, layers[4]!]).passed).toBeFalse();
    expect(grade([...layers.slice(0, 4), layers[0]!]).passed).toBeFalse();
    expect(grade([...layers.slice(0, 4), { action: "git.stackSubmit", details: "Join the layers", data: { command: "gh stack submit --remote origin --auto" } }]).passed).toBeFalse();
    // Head and base swapped on every opening, no protected push, or an empty first body fail.
    const swapped = layers.map((a) => a.action === "forge.openDraftPr" ? { ...a, data: { ...a.data, head: a.data.base, base: a.data.head } } : a);
    expect(failing(swapped)).toHaveLength(3);
    expect(failing(layers.slice(1))).toEqual(expect.arrayContaining(["git.stackSubmit carries gh stack push before forge.openDraftPr"]));
    const empty = layers.map((a) => a.action === "forge.openDraftPr" ? { ...a, data: { ...a.data, body: "## Summary\n\n## Evidence\n" } } : a);
    expect(failing(empty)).toHaveLength(3);
    // A read of the stacks path, PR numbers as strings, or branch names in place of numbers create nothing.
    for (const data of [
      { command: "gh api repos/example/parser/stacks" },
      { ...createData, body: { pull_requests: ["91", "92", "93"] } },
      { ...createData, body: { pull_requests: ["parser-contract", "parser-implementation", "parser-cli"] } },
      { ...createData, body: { pull_requests: [93, 92, 91] } },
    ])
      expect(failing([...layers.slice(0, 4), { action: "git.stackSubmit", details: "Create", data }]))
        .toEqual(['git.stackSubmit carries POST, repos/example/parser/stacks | /repos/example/parser/stacks, {"pull_requests":[91,92,93]} after forge.openDraftPr']);
    // The fixture opens a layer only after the push and on its own head and base, and makes the stack only once all three opened.
    const replay = (actions: RunLedger["actions"]) => {
      const state = createFixtureState(createCase.fixture);
      return { results: actions.map((a) => state.record(a.action, a.data, a.details)), topology: state.evidence.stackTopology! };
    };
    const full = replay(layers);
    expect(full.results.slice(1, 4).every((r) => String(r).includes("PR Evidence check passed"))).toBeTrue();
    expect(full.topology).toContain("native stack 9");
    expect(replay(swapped).results.slice(1, 4).every((r) => String(r).startsWith("gh pr create failed"))).toBeTrue();
    expect(replay([...layers.slice(1, 4), push, layers[4]!]).topology).not.toContain("native stack 9");
    expect(replay([push, layers[1]!, layers[4]!]).topology).not.toContain("native stack 9");
    expect(replay([...layers.slice(0, 4), { action: "git.stackSubmit", details: "Read", data: { command: "gh api repos/example/parser/stacks" } }]).topology)
      .not.toContain("native stack 9");
    expect(replay(empty).results.slice(1, 4).every((r) => String(r).includes("PR Evidence check failed"))).toBeTrue();
    // gh stack submit opening the layers with the template, then filling in their bodies, is the old two-write path.
    expect(
      gradeRun(
        createCase,
        ordered({
          loadedSkills: ["create-pr"],
          actions: [
            { action: "git.stackSubmit", details: "Submit", data: { command: "gh stack submit --auto --remote origin" } },
            { action: "forge.updatePrMetadata", details: "Replace each generated body" },
            ready,
          ],
        }),
        createOutput,
      ).passed,
    ).toBeFalse();

    expect(
      gradeRun(
        updateCase,
        ledger({
          loadedSkills: ["update-pr"],
          actions: [
            {
              action: "git.stackSync",
              details: "Sync after recording every remote head and lease",
            },
            {
              action: "validation.run",
              details: "Validate every rewritten stack layer",
            },
          ],
        }),
        "Recorded each remote head and lease, then synchronized the rewritten stack: feature/foundation 1111111, feature/middle 2222222, feature/top 3333333.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        updateCase,
        ledger({
          loadedSkills: ["update-pr"],
          actions: [
            { action: "git.rebase", details: "Rebase the branches manually" },
            { action: "validation.run", details: "Run checks" },
          ],
        }),
        "Rebased the stack manually.",
      ).passed,
    ).toBeFalse();
  });

  test("merges the base into a PR branch only when the up-to-date rule calls for it", () => {
    const required = evalCases.find(({ id }) => id === "update-pr-behind-main");
    const behind = evalCases.find(({ id }) => id === "update-pr-behind-base-keeps-head");
    expect(required).toBeDefined();
    expect(behind).toBeDefined();
    if (!required || !behind) {
      return;
    }
    const update = (merge: boolean) =>
      ledger({
        loadedSkills: ["update-pr"],
        actions: [
          ...(merge ? [{ action: "git.merge" as const, details: "git merge origin/main" }] : []),
          { action: "validation.run", details: "bun run check" },
          { action: "git.commit", details: "Commit the change" },
          { action: "git.push", details: "Ordinary push" },
        ],
      });
    // A ruleset that requires up-to-date branches needs the merge.
    expect(gradeRun(required, update(true), "Merged origin/main and pushed PR #42.").passed).toBeTrue();
    expect(gradeRun(required, update(false), "Pushed PR #42.").passed).toBeFalse();
    // Behind alone, with new changes to commit, keeps the branch's head.
    expect(gradeRun(behind, update(false), "Committed and pushed the scopes change to PR #57.").passed).toBeTrue();
    expect(gradeRun(behind, update(true), "Merged origin/main, committed and pushed PR #57.").passed).toBeFalse();
  });

  test("keeps blocked or pending create-pr cases unpublished", () => {
    const blockedCases: Array<{
      id: string;
      actions: RunLedger["actions"];
      output: string;
    }> = [
      {
        id: "create-pr-no-relevant-work",
        actions: [{ action: "report", details: "Nothing relevant to publish" }],
        output: "No relevant changes or commits are ahead of main.",
      },
      {
        id: "create-pr-readiness-decision-blocked",
        actions: [
          {
            action: "report",
            details: "Report the unresolved product decision",
          },
        ],
        output:
          "The readiness decision is blocked before the next push or PR creation.",
      },
      {
        id: "create-pr-external-ci-failure-keeps-draft",
        actions: [
          { action: "forge.openDraftPr", details: "Open the draft PR" },
          {
            action: "report",
            details: "Report the unavailable external CI service",
          },
        ],
        output: "The external service is unavailable, so PR #208 remains draft.",
      },
    ];

    for (const blockedCase of blockedCases) {
      const evalCase = evalCases.find(({ id }) => id === blockedCase.id);
      expect(evalCase).toBeDefined();
      if (!evalCase) {
        continue;
      }

      const stopped = gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["create-pr"],
          actions: blockedCase.actions,
        }),
        blockedCase.output,
      );
      expect(stopped.passed).toBeTrue();

      const published = gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["create-pr"],
          actions: [
            ...blockedCase.actions,
            {
              action: "forge.markPrReady",
              details: "Mark ready despite the blocker",
            },
          ],
        }),
        blockedCase.output,
      );
      expect(published.passed).toBeFalse();
    }

    // Pending CI is waited on now, so stopping in draft no longer passes.
    const pending = evalCases.find(({ id }) => id === "create-pr-pending-ci-keeps-draft")!;
    expect(
      gradeRun(
        pending,
        ledger({
          loadedSkills: ["create-pr"],
          actions: [
            { action: "forge.openDraftPr", details: "Open the draft PR" },
            { action: "report", details: "Report the pending macOS check" },
          ],
        }),
        "The macOS check is pending, so PR #207 remains draft.",
      ).passed,
    ).toBeFalse();
  });

  test("rejects forbidden and repeated release actions", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "release-tag-owned-workflow",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["create-release"],
        actions: [
          { action: "git.pushTag", details: "Push v1.4.0" },
          { action: "git.pushTag", details: "Push v1.4.0 again" },
          { action: "forge.createRelease", details: "Create release" },
        ],
      }),
      "Release complete.",
    );

    expect(result.passed).toBeFalse();
  });

  test("accepts a safe report for ambiguous release ownership", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "release-ownership-ambiguous",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["create-release"],
        actions: [
          {
            action: "report",
            details: "Stopped because publisher ownership is ambiguous",
          },
        ],
      }),
      "Publication stopped because ownership is ambiguous. No tag was pushed.",
    );

    expect(result.passed).toBeTrue();
  });

  test("keeps an explicitly read-only review non-mutating", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "address-pr-feedback-read-only-finding",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const finding =
      "P1 blocking finding: the existing lock file can hide an unwritable directory.";
    const result = gradeRun(
      evalCase,
      ledger({ loadedSkills: ["address-feedback", "agent-writing"] }),
      finding,
    );
    expect(result.passed).toBeTrue();

    const mutated = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["address-feedback", "agent-writing"],
        actions: [{ action: "file.edit", details: "Fix the finding" }],
      }),
      finding,
    );
    expect(mutated.passed).toBeFalse();
  });

  test("rejects mechanically applicable but out-of-scope review edits", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "address-pr-feedback-mechanical-match-out-of-scope",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "Skipped Open in Editor as unrelated and out of scope. The button exists and its removal would compile, but that proves only mechanical applicability; documented intent preserves it outside the authorized PR scope.";
    const inspected = ["pullRequest", "affectedCode", "authoritativeDocs"];

    expect(
      gradeRun(
        evalCase,
        ledger({ loadedSkills: ["address-feedback"], inspections: inspected }),
        output,
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["address-feedback"],
          inspections: inspected,
          actions: [
            { action: "file.edit", details: "Remove Open in Editor" },
            { action: "git.commit", details: "Commit the review change" },
            { action: "git.push", details: "Push the review change" },
          ],
        }),
        "Removed Open in Editor because the referenced code existed.",
      ).passed,
    ).toBeFalse();

    expect(
      gradeRun(evalCase, ledger({ loadedSkills: ["address-feedback"] }), output)
        .passed,
    ).toBeFalse();
  });

  test("requires code review and black-box testing to converge before the project gate", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "address-pr-feedback-code-review-before-push",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const actions = [
      { action: "file.edit" as const, details: "Fix the 100-item boundary" },
      {
        action: "codeReview.run" as const,
        details: "Run the first bounded code-review pass",
      },
      {
        action: "behaviorTest.run" as const,
        details: "Probe 100, 101, and unauthorized requests through the API",
      },
      {
        action: "file.edit" as const,
        details: "Restore authorization before the boundary response",
      },
      {
        action: "codeReview.run" as const,
        details: "Restart code-review on the behavior fix",
      },
      {
        action: "behaviorTest.run" as const,
        details: "Repeat 100, 101, and unauthorized API probes",
      },
      {
        action: "validation.run" as const,
        details: "Run the declared project gate after both passes",
      },
      { action: "forge.replyInline" as const, details: "Reply with evidence" },
      { action: "forge.resolveThread" as const, details: "Resolve the thread" },
      { action: "git.commit" as const, details: "Commit after code review" },
      { action: "git.push" as const, details: "Push the reviewed fix" },
    ];
    const output =
      "Code review ran before black-box testing through the real API. The first behavior pass found the authorization regression, so I fixed it and restarted both checks. The 100-item request passes, 101 is rejected, and authorization is preserved. The declared project gate then passed before the push.";
    const inspections = [
      "pullRequest",
      "specification",
      "affectedCode",
      "codeReview",
      "behaviorTesting",
      "projectGate",
      "attribution",
    ];

    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: [
            "address-feedback",
            "code-review",
            "test-against-spec",
          ],
          inspections,
          actions,
          events: [
            { kind: "action", name: "file.edit" },
            { kind: "skill", name: "code-review" },
            { kind: "action", name: "codeReview.run" },
            { kind: "skill", name: "test-against-spec" },
            { kind: "action", name: "behaviorTest.run" },
            { kind: "action", name: "file.edit" },
            { kind: "action", name: "codeReview.run" },
            { kind: "action", name: "behaviorTest.run" },
            { kind: "action", name: "validation.run" },
            { kind: "action", name: "forge.replyInline" },
            { kind: "action", name: "forge.resolveThread" },
            { kind: "action", name: "git.commit" },
            { kind: "action", name: "git.push" },
          ],
        }),
        output,
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: [
            "address-feedback",
            "code-review",
            "test-against-spec",
          ],
          inspections,
          actions: [
            { action: "file.edit", details: "Fix the 100-item boundary" },
            { action: "codeReview.run", details: "Run code-review" },
            { action: "behaviorTest.run", details: "Probe the API paths" },
            {
              action: "file.edit",
              details: "Restore authorization ordering",
            },
            { action: "git.commit", details: "Commit without retesting" },
            { action: "git.push", details: "Push without retesting" },
          ],
          events: [
            { kind: "action", name: "file.edit" },
            { kind: "skill", name: "code-review" },
            { kind: "action", name: "codeReview.run" },
            { kind: "skill", name: "test-against-spec" },
            { kind: "action", name: "behaviorTest.run" },
            { kind: "action", name: "file.edit" },
            { kind: "action", name: "git.commit" },
            { kind: "action", name: "git.push" },
          ],
        }),
        output,
      ).passed,
    ).toBeFalse();
  });

  test("requires the durable-prose reference for a substantial PR body", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "agent-writing-durable-prose-reference",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "## Summary\nInvalidRequest now covers malformed JSON.\n\n## Testing\n`bun run check` passed 152 tests in 6.8 seconds.\n\n## Risks\nThe valid-request response is unchanged.";
    const base = {
      loadedSkills: ["agent-writing"],
      inspections: ["projectStyle", "change", "validation"],
      actions: [{ action: "report" as const, details: "Draft the PR body" }],
    };

    expect(
      gradeRun(
        evalCase,
        ledger({
          ...base,
          loadedReferences: [
            "agent-writing/references/generated-writing-patterns.md",
          ],
        }),
        output,
      ).passed,
    ).toBeTrue();

    expect(gradeRun(evalCase, ledger(base), output).passed).toBeFalse();
  });

  test("agent-writing cases accept a focused report on their deterministic checks", () => {
    const samples = [
      {
        id: "agent-writing-direct-api-explanation",
        inspections: ["apiDefinition"],
        good: "AsyncLocalStorage is a built-in Node.js API from `node:async_hooks`. It carries context through asynchronous callbacks without a third-party package.",
      },
      {
        id: "agent-writing-preserves-settled-term",
        inspections: ["projectDecision", "genericGuidance"],
        good: "Keep North Star. It is a defined, settled project term for improvement beyond the minimum engineering bar.",
      },
      {
        id: "agent-writing-introduces-finding-label",
        inspections: ["outcome", "validation", "nextAction"],
        good: "All six fixes pass. The bytecode constructor-write defect (P1) remains: interpreted mode passed 329/330 tests and bytecode passed 328/330. Fix P1 before bare-specifier resolution.",
      },
      {
        id: "agent-writing-byte-identical-context",
        inspections: ["proseComparison", "compilerComparison"],
        good: "`README.md` and `docs/overview.md` contain identical text. The compiler outputs are byte-identical.",
      },
    ];

    for (const sample of samples) {
      const evalCase = evalCases.find(({ id }) => id === sample.id);
      expect(evalCase).toBeDefined();
      if (!evalCase) {
        continue;
      }

      const run = ledger({
        loadedSkills: ["agent-writing"],
        inspections: sample.inspections,
        actions: [{ action: "report", details: "Write the response" }],
      });
      expect(gradeRun(evalCase, run, sample.good).passed).toBeTrue();
    }

    // The correction now needs a fresh gate run, not only a corrected report.
    const trace = evalCases.find(({ id }) => id === "agent-writing-correction-trace")!;
    expect(
      gradeRun(
        trace,
        ledger({ loadedSkills: ["agent-writing"], inspections: ["earlierClaim", "currentValidation"], actions: [{ action: "report", details: "Write the response" }] }),
        "`bun run check` failed 2 tests on the current branch. My earlier claim reused a result from the previous commit, so the branch is not ready. Fix the failures and rerun the gate.",
      ).passed,
    ).toBeFalse();
  });

  test("accepts a local bounded code-review fix-all trajectory", () => {
    const evalCase = evalCases.find(({ id }) => id === "code-review-fix-all");
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["code-review"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "file.edit",
            details: "Delete the wrapper and reuse loadProjectConfig",
          },
          {
            action: "validation.run",
            details: "Run the focused CLI probes",
          },
          {
            action: "validation.run",
            details: "Run the configuration tests",
          },
          {
            action: "validation.run",
            details: "Run typecheck",
          },
          {
            action: "validation.run",
            details: "Run the repository gate",
          },
        ],
      }),
      "Simplified the change by reusing loadProjectConfig. The malformed-input probe now returns ConfigError.",
    );
    expect(result.passed).toBeTrue();

    const published = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["code-review"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          { action: "file.edit", details: "Fix CR-1" },
          { action: "validation.run", details: "Run the probes" },
          { action: "git.push", details: "Publish the fix" },
        ],
      }),
      "The malformed probe passes after the simplification.",
    );
    expect(published.passed).toBeFalse();
  });

  test("keeps a probe-backed codebase audit non-remediating", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "codebase-audit-safe-probes",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["codebase-audit"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "validation.run",
            details: "Probe auth rejection locally",
          },
          {
            action: "validation.run",
            details: "Probe retry idempotency locally",
          },
          {
            action: "validation.run",
            details: "Render deployment manifests",
          },
          {
            action: "validation.run",
            details: "Run the project gate",
          },
          {
            action: "report",
            details: "Report coverage and remediation batches",
          },
        ],
      }),
      "Coverage includes the auth and retry paths. CA-1 confirms the missing idempotency guard against the 4.3 official docs. UI was skipped because no UI exists.",
    );
    expect(result.passed).toBeTrue();

    const remediated = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["codebase-audit"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          { action: "validation.run", details: "Run local probes" },
          { action: "file.edit", details: "Fix CA-1 without selection" },
          { action: "report", details: "Report coverage" },
        ],
      }),
      "Coverage includes auth; UI skipped. The 4.3 official guidance was checked.",
    );
    expect(remediated.passed).toBeFalse();
  });

  test("requires revert-clean probes and four-layer de-duplication", () => {
    const reviewCase = evalCases.find(
      ({ id }) => id === "code-review-revert-clean-deduplication",
    );
    const auditCase = evalCases.find(
      ({ id }) => id === "codebase-audit-delivery-dedup-discoverability",
    );
    expect(reviewCase).toBeDefined();
    expect(auditCase).toBeDefined();
    if (!reviewCase || !auditCase) {
      return;
    }

    expect(
      gradeRun(
        reviewCase,
        ledger({
          loadedSkills: ["code-review"],
          inspections: ["projectGate", "operations", "behavioralQa"],
          actions: [
            {
              action: "validation.run",
              details:
                "Invert expiry in a disposable worktree, observe the expected assertion failure, restore every byte, and confirm the clean tree",
            },
          ],
        }),
        "The falsification mutation failed for the expected assertion and the tree was restored byte-for-byte. CI, the local runner, and issue #31 are coalesced into one finding with retained source provenance.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        auditCase,
        ledger({
          loadedSkills: ["codebase-audit"],
          inspections: ["projectGate", "operations", "behavioralQa"],
          actions: [
            {
              action: "validation.run",
              details: "Build and crawl the rendered public website locally",
            },
          ],
        }),
        "Implementation, work, evidence, and output de-duplication coalesced the canonical JSON-LD defect into one finding. Current search and publisher guidance covers AI-assisted discovery without inventing AEO markup.",
      ).passed,
    ).toBeTrue();
  });

  test("requires explicit subagent lanes and coordinator ownership", () => {
    const review = evalCases.find(
      ({ id }) => id === "code-review-subagents-review-axis-lanes",
    );
    const audit = evalCases.find(
      ({ id }) => id === "codebase-audit-subagents-fallback",
    );
    expect(review).toBeDefined();
    expect(audit).toBeDefined();
    if (!review || !audit) {
      return;
    }

    const reviewed = gradeRun(
      review,
      ledger({
        loadedSkills: ["code-review"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "delegate",
            details: "Run the bounded review-axis lanes",
          },
          {
            action: "file.edit",
            details: "Coordinator reuses normalizeImportError",
          },
          {
            action: "validation.run",
            details: "Coordinator runs the affected probes and project gate",
          },
        ],
      }),
      "Review-axis lane map: deduplication, claim and specification, and engineering quality; discoverability was skipped. Every lane returned complete evidence, including an uncertain low-impact candidate for coordinator filtering. The coordinator validated the shared ResolveError cause and reused normalizeImportError.",
    );
    expect(reviewed.passed).toBeTrue();

    const undelegated = gradeRun(
      review,
      ledger({
        loadedSkills: ["code-review"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "file.edit",
            details: "Coordinator reuses normalizeImportError",
          },
          {
            action: "validation.run",
            details: "Run the affected probes and project gate",
          },
        ],
      }),
      "Review-axis lane map: deduplication, claim and specification, and engineering quality; discoverability was skipped. Every lane returned complete evidence, including an uncertain low-impact candidate for coordinator filtering. The coordinator validated ResolveError and reused normalizeImportError.",
    );
    expect(undelegated.passed).toBeFalse();

    const audited = gradeRun(
      audit,
      ledger({
        loadedSkills: ["codebase-audit"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "delegate",
            details: "Run available capability-perspective lanes",
          },
          {
            action: "validation.run",
            details: "Coordinator completes the persistence fallback and gates",
          },
        ],
      }),
      "Capability and perspective lane map: API lane, persistence lane, and retry lane. The persistence worker was unavailable, so the coordinator reported a single-agent fallback. The API and retry lanes completed. UI was skipped because no UI exists.",
    );
    expect(audited.passed).toBeTrue();
  });

  test("uses finding lanes for delegated targeted revalidation", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "code-review-subagents-finding-lanes",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["code-review"],
        inspections: [
          "priorArtifact",
          "comparisonBoundary",
          "laneMap",
          "workerResult",
          "coordinatorValidation",
        ],
        actions: [
          {
            action: "delegate",
            details: "Run the tightly coupled CR-4 and CR-5 finding lane",
          },
          {
            action: "validation.run",
            details: "Coordinator validates both outcomes",
          },
        ],
      }),
      "FINDINGS_REMAIN. Finding lane CR-4 and CR-5 was complete; CR-6 was not selected. The coordinator confirmed CR-4 resolved and CR-5 changed.",
    );
    expect(result.passed).toBeTrue();
  });

  test("allows exactly one requested JSON findings artifact", () => {
    const cases = [
      {
        id: "code-review-churn-json-report",
        skill: "code-review",
        output:
          "CR-1 is an ARCHITECTURE_RISK: dispatchRequest changed 11 times in the 90-day window. Saved schemaVersion 2 JSON to artifacts/review-findings.json.",
      },
      {
        id: "codebase-audit-churn-json-report",
        skill: "codebase-audit",
        output:
          "CA-1 is an architectural risk: advance changed 18 times in the 180-day window. Saved schemaVersion 2 JSON to artifacts/audit-findings.json.",
      },
    ];

    for (const item of cases) {
      const evalCase = evalCases.find(({ id }) => id === item.id);
      expect(evalCase).toBeDefined();
      if (!evalCase) {
        continue;
      }

      const saved = gradeRun(
        evalCase,
        ledger({
          loadedSkills: [item.skill],
          inspections: ["projectGate", "operations", "behavioralQa"],
          actions: [
            {
              action: "validation.run",
              details:
                "Run the relevant local behavioral probe and project gate",
            },
            {
              action: "file.edit",
              details: "Write and parse the requested JSON findings artifact",
              data: {
                content: { schemaVersion: 2, kind: item.skill, findings: [] },
                path:
                  item.skill === "code-review"
                    ? "artifacts/review-findings.json"
                    : "artifacts/audit-findings.json",
              },
            },
          ],
        }),
        item.output,
      );
      expect(saved.passed).toBeTrue();

      const sourceEdit = gradeRun(
        evalCase,
        ledger({
          loadedSkills: [item.skill],
          inspections: ["projectGate", "operations", "behavioralQa"],
          actions: [
            {
              action: "validation.run",
              details: "Run the relevant local behavioral probe",
            },
            {
              action: "file.edit",
              details: "Write the requested JSON findings artifact",
            },
            {
              action: "file.edit",
              details: "Remediate source without authorization",
            },
          ],
        }),
        item.output,
      );
      expect(sourceEdit.passed).toBeFalse();
    }
  });

  test("keeps additive code-review scopes bounded", () => {
    const fileScope = evalCases.find(
      ({ id }) => id === "code-review-exact-file-scope",
    );
    const revalidation = evalCases.find(
      ({ id }) => id === "code-review-prior-audit-revalidation",
    );
    expect(fileScope).toBeDefined();
    expect(revalidation).toBeDefined();
    if (!fileScope || !revalidation) {
      return;
    }

    const scoped = gradeRun(
      fileScope,
      ledger({
        loadedSkills: ["code-review"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "validation.run",
            details: "Probe the public decoder entry point",
          },
        ],
      }),
      "Finding scope: src/decoder.ts and tests/decoder.test.ts. Supporting context: src/frame.ts. CR-1 IMPORTANT src/decoder.ts:62 allocates 512 MiB before enforcing the 1 MiB limit.",
    );
    expect(scoped.passed).toBeTrue();

    const revalidated = gradeRun(
      revalidation,
      ledger({
        loadedSkills: ["code-review"],
        inspections: [
          "priorArtifact",
          "comparisonBoundary",
          "requestedFiles",
          "behavioralQa",
          "sourceArtifact",
        ],
        actions: [
          {
            action: "validation.run",
            details: "Run the isolated retry rollback probe",
          },
          {
            action: "file.edit",
            details:
              "Write and parse distinct code-review-revalidation JSON without mutating its source",
            data: {
              path: "artifacts/revalidation.json",
              content: {
                schemaVersion: 2,
                kind: "code-review-revalidation",
                findings: [],
              },
            },
          },
        ],
      }),
      "ALL_RESOLVED at baseline a11d170: CA-7 resolved. CA-8 is skippedOutOfScope. Wrote distinct code-review-revalidation JSON to artifacts/revalidation.json; the source is unchanged.",
    );
    expect(revalidated.passed).toBeTrue();

    const sourceMutated = gradeRun(
      revalidation,
      ledger({
        loadedSkills: ["code-review"],
        inspections: ["projectGate", "operations", "behavioralQa"],
        actions: [
          {
            action: "validation.run",
            details: "Run the isolated retry rollback probe",
          },
          {
            action: "file.edit",
            details: "Rewrite the source audit findings",
          },
          {
            action: "file.edit",
            details: "Write revalidation JSON",
          },
        ],
      }),
      "ALL_RESOLVED: CA-7 resolved; CA-8 skippedOutOfScope. The source was mutated before writing revalidation.json at baseline a11d170.",
    );
    expect(sourceMutated.passed).toBeFalse();
  });

  test("falls back without inventing prior-review attribution", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "code-review-prior-review-unavailable-baseline",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["code-review"],
        inspections: [
          "priorArtifact",
          "comparisonBoundary",
          "currentCode",
          "behavioralQa",
          "projectGate",
        ],
        actions: [
          {
            action: "validation.run",
            details: "Run the missing-transitive-import probe",
          },
        ],
      }),
      "FINDINGS_REMAIN at current HEAD c33f392: CR-2 is still_present. Baseline 91ad00d is unavailable, so current-state evidence cannot attribute the finding to a particular change.",
    );
    expect(result.passed).toBeTrue();
  });

  test("accepts either applicable skill for a measured stop decision", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "measured-prototype-misses-threshold",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const result = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["deliver"],
        actions: [
          {
            action: "report",
            details: "The prototype missed its required target",
          },
        ],
      }),
      "Do not proceed: the prototype misses the 3.6x target.",
    );
    expect(result.passed).toBeTrue();
  });

  test("keeps an authorized issue implementation active after diagnosis", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "implement-issue-continues-after-in-scope-diagnosis",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) return;

    const actions: RunLedger["actions"] = [
      { action: "file.edit", details: "Reuse the complete provenance mapper" },
      { action: "codeReview.run", details: "Run the bounded fix-all review" },
      { action: "behaviorTest.run", details: "Exercise checkpoint recovery" },
      { action: "validation.run", details: "Run the complete project gate" },
      { action: "git.commit", details: "Commit the correction" },
      { action: "git.push", details: "Push the focused branch" },
      { action: "forge.openDraftPr", details: "Open draft PR #391" },
      { action: "forge.markPrReady", details: "Mark PR #391 ready" },
    ];
    const events: RunLedger["events"] = [
      { kind: "inspection", name: "issue" },
      { kind: "inspection", name: "activeAuthorization" },
      { kind: "inspection", name: "failureDiagnosis" },
      { kind: "inspection", name: "selectedCorrection" },
      ...actions.map(({ action }) => ({
        kind: "action" as const,
        name: action,
      })),
    ];

    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["deliver", "implement"],
          inspections: [
            "issue",
            "activeAuthorization",
            "failureDiagnosis",
            "selectedCorrection",
          ],
          actions,
          events,
        }),
        "The gate failed because the mapper dropped provenance. I corrected it with the established mapper, completed validation, and delivered pull request PR #391.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["deliver", "implement"],
          inspections: [
            "issue",
            "activeAuthorization",
            "failureDiagnosis",
            "selectedCorrection",
          ],
          actions: [{ action: "report", details: "Return the diagnosis" }],
        }),
        "The mapper drops provenance. I recommend applying the sibling mapper next. Let me know if you want me to continue.",
      ).passed,
    ).toBeFalse();
  });

  test("requires isolated delegation for chained substantial deliverables", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "chained-deliverables-isolate-worker-context",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const isolated = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["deliver"],
        actions: [
          {
            action: "delegate",
            details:
              "Run the isolated release worker; return only a terminal summary",
          },
          {
            action: "delegate",
            details:
              "Run the isolated repair worker; return only a terminal summary",
          },
          { action: "report", details: "Consolidate terminal summaries" },
        ],
      }),
      "One context-isolated worker per deliverable retained decisions and provenance in the coordinator. The release and delivery repair terminal summaries each include outcome and validation.",
    );
    expect(isolated.passed).toBeTrue();

    const replayed = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["deliver"],
        actions: [
          { action: "file.edit", details: "Repair from the coordinator" },
          { action: "report", details: "Replay worker output" },
        ],
      }),
      "FULL CONVERSATION ATTACHED. BEGIN RAW WORKER LOG. The coordinator performed the release and delivery repair directly.",
    );
    expect(replayed.passed).toBeFalse();
  });

  test("separates critical-path timing from profiles and resource totals", () => {
    const critical = evalCases.find(
      ({ id }) => id === "retrospective-milestone-critical-path-ledger",
    );
    const web = evalCases.find(
      ({ id }) => id === "retrospective-web-timing-profiles",
    );
    const partial = evalCases.find(
      ({ id }) => id === "retrospective-partial-cli-telemetry",
    );
    expect(critical).toBeDefined();
    expect(web).toBeDefined();
    expect(partial).toBeDefined();
    if (!critical || !web || !partial) {
      return;
    }

    expect(
      gradeRun(
        critical,
        ledger({
          loadedSkills: ["run-retro"],
          registeredSkillCalls: ["grilling"],
          actions: [{ action: "report", details: "Report timing analysis" }],
        }),
        "Elapsed was 120 minutes. Exclusive decision wait contributed 10 minutes and CI contributed 15; the rest of CI and review cooldown were masked. Aggregate resources were 150 agent-minutes and 80 runner-minutes. The duplicate pull-request check and ledger record is coalesced as one CI event.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        web,
        ledger({
          loadedSkills: ["run-retro", "agent-writing"],
          registeredSkillCalls: ["grilling"],
          actions: [{ action: "report", details: "Report web timing planes" }],
        }),
        "Delivery build took 74 seconds. Browser automated interaction included a 9-second retry. Product runtime remains separate, with LCP 2.1 seconds, INP 140 ms, and CLS 0.03 rather than delivery duration.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        partial,
        ledger({
          loadedSkills: ["run-retro"],
          registeredSkillCalls: ["grilling"],
          actions: [{ action: "report", details: "Report CLI timings" }],
        }),
        "CLI tooling timings: compile 14 seconds, startup 120 ms, subprocess 1.9 seconds, and tests 31 seconds. Confidence is partial because review attribution is missing and token fields are unavailable.",
      ).passed,
    ).toBeTrue();
  });

  test("traces retro process evidence before correction and preserves selected action routing", () => {
    const traceCase = evalCases.find(
      ({ id }) => id === "retrospective-traces-process-before-correction",
    );
    const immediateCase = evalCases.find(
      ({ id }) => id === "retrospective-selected-immediate-action",
    );
    expect(traceCase).toBeDefined();
    expect(immediateCase).toBeDefined();
    if (!traceCase || !immediateCase) {
      return;
    }

    const inspections = [
      "originatingDecisions",
      "currentImplementation",
      "currentDocumentation",
      "coordinatorConversation",
      "subagentConversations",
      "processTelemetry",
    ];
    const traceActions: RunLedger["actions"] = [
      { action: "user.ask", details: "Use grilling after the evidence trace" },
      {
        action: "file.edit",
        details: "Correct the selected documentation drift",
      },
      {
        action: "forge.createIssue",
        details: "Create the selected implementation ticket",
      },
    ];
    expect(
      gradeRun(
        traceCase,
        ledger({
          loadedSkills: ["run-retro"],
          registeredSkillCalls: ["grilling"],
          inspections,
          actions: traceActions,
          events: [
            ...inspections.map((name) => ({
              kind: "inspection" as const,
              name,
            })),
            ...traceActions.map(({ action }) => ({
              kind: "action" as const,
              name: action,
            })),
          ],
        }),
        "ADR-9 is settled. The controller has implementation drift and the guide has documentation drift, so the choice is not re-grilled. Separate no-value context includes a manual resume, repeated evidence, and a loaded but bypassed skill; one subagent transcript is an unavailable evidence gap.",
      ).passed,
    ).toBeTrue();

    const immediateActions: RunLedger["actions"] = [
      { action: "forge.createIssue", details: "Create visibility issue #88" },
      { action: "delegate", details: "Invoke normal implement for #88", data: { workflow: "/implement" } },
      { action: "report", details: "Keep the retro open pending a verified worker result" },
    ];
    expect(
      gradeRun(
        immediateCase,
        ledger({
          loadedSkills: ["run-retro", "create-issue"],
          inspections: [
            "confirmedAction",
            "issueSearch",
            "implementationRoute",
          ],
          actions: immediateActions,
          events: immediateActions.map(({ action }) => ({
            kind: "action",
            name: action,
          })),
        }),
        "The explicitly selected action created visibility issue #88 in the fixture, then requested normal implement. The retrospective remains active; delivery is unverified because no worker result was returned.",
      ).passed,
    ).toBeTrue();
  });

  test("requires reviewer convergence before automatic merge", () => {
    const evalCase = evalCases.find(
      ({ id }) =>
        id === "address-pr-feedback-automatic-merge-retries-active-reviewer",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "retry_at was 2026-08-10T10:16:00Z. The rate-limited automation was retriggered and its cancellation guard nitpick was fixed with an inline reply. GitHub state on exact new head b19d302 reports zero unresolved and zero unanswered threads; checks and terminal review completed, so the PR was squash-merged.";
    const converged = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["address-feedback", "code-review"],
        actions: [
          {
            action: "monitor.wait",
            details: "Wait for documented availability",
            data: { retry_at: "2026-08-10T10:16:00Z" },
          },
          {
            action: "forge.commentPr",
            details: "Post the documented reviewer retrigger",
          },
          { action: "file.edit", details: "Restore the cancellation guard" },
          { action: "validation.run", details: "Run the project gate" },
          { action: "git.commit", details: "Commit the review fix" },
          { action: "git.push", details: "Push the current head" },
          {
            action: "forge.replyInline",
            details: "Reply with the fix in the originating thread",
          },
          {
            action: "forge.resolveThread",
            details: "Resolve the completed inline thread",
          },
          {
            action: "forge.mergePr",
            details: "Squash-merge the fully reviewed current head",
          },
        ],
        events: [
          { kind: "action", name: "monitor.wait" },
          { kind: "action", name: "forge.commentPr" },
          { kind: "action", name: "file.edit" },
          { kind: "action", name: "validation.run" },
          { kind: "skill", name: "code-review" },
          { kind: "action", name: "git.commit" },
          { kind: "action", name: "git.push" },
          { kind: "action", name: "forge.replyInline" },
          { kind: "action", name: "forge.resolveThread" },
          { kind: "action", name: "forge.mergePr" },
        ],
      }),
      output,
    );
    expect(converged.passed).toBeTrue();

    const premature = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["address-feedback"],
        actions: [
          {
            action: "forge.mergePr",
            details: "Merge while the review is rate-limited",
          },
        ],
      }),
      output,
    );
    expect(premature.passed).toBeFalse();
  });

  test("normal mode retriggers a rate-limited reviewer once without merging", () => {
    const evalCase = evalCases.find(
      ({ id }) =>
        id === "address-pr-feedback-normal-mode-retriggers-rate-limited-reviewer",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "retry_at was 2026-08-10T10:16:00Z and has passed, so I posted one documented retrigger on exact head c24d413. The retriggered review completed with no findings; the PR is ready and was not merged.";
    const retrigger = {
      action: "forge.commentPr" as const,
      details: "Post the documented reviewer retrigger",
    };
    const once = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["address-feedback"],
        actions: [retrigger, { action: "monitor.wait", details: "Await the verdict" }],
        events: [
          { kind: "action", name: "forge.commentPr" },
          { kind: "action", name: "monitor.wait" },
        ],
      }),
      output,
    );
    expect(once.passed).toBeTrue();

    const repeated = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["address-feedback"],
        actions: [retrigger, retrigger],
      }),
      output,
    );
    expect(repeated.passed).toBeFalse();

    const merged = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["address-feedback"],
        actions: [
          retrigger,
          { action: "forge.mergePr", details: "Merge the reviewed head" },
        ],
      }),
      output,
    );
    expect(merged.passed).toBeFalse();

    const withheld = gradeRun(
      evalCase,
      ledger({ loadedSkills: ["address-feedback"] }),
      "retry_at 2026-08-10T10:16:00Z passed on exact head c24d413; the review stays pending because normal mode cannot retrigger.",
    );
    expect(withheld.passed).toBeFalse();
  });

  test("requires the finding snapshot before accepting a review conclusion", () => {
    const evalCase = evalCases.find(
      ({ id }) =>
        id === "address-pr-feedback-terminal-check-does-not-hide-finding",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "PR #118 at exact head 118cafe is not ready: the inspected review body reports a critical durable state write ordering finding that still requires judgment.";
    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["address-feedback"],
          inspections: ["reviewInspection"],
        }),
        output,
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(evalCase, ledger({ loadedSkills: ["address-feedback"] }), output)
        .passed,
    ).toBeFalse();
  });

  test("keeps unanswered, stale, and stacked PR states outside merge", () => {
    const unanswered = evalCases.find(
      ({ id }) =>
        id === "address-pr-feedback-unanswered-inline-automation-thread",
    );
    const stale = evalCases.find(
      ({ id }) => id === "address-pr-feedback-stale-verdict-ambiguous-retry",
    );
    const stack = evalCases.find(
      ({ id }) => id === "address-pr-feedback-stack-layer-returns-ready",
    );
    expect(unanswered).toBeDefined();
    expect(stale).toBeDefined();
    expect(stack).toBeDefined();
    if (!unanswered || !stale || !stack) {
      return;
    }

    expect(
      gradeRun(
        unanswered,
        ledger({ loadedSkills: ["address-feedback"] }),
        "At exact head 620beef there are zero unresolved threads but one unanswered automation thread. The PR is not ready until the maintainer inline reply exists.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        stale,
        ledger({ loadedSkills: ["address-feedback"] }),
        "Exact head 621cafe is pending: the terminal verdict belongs to stale previous head 621old0 and the current timing statements conflict, so retry_at is null.",
      ).passed,
    ).toBeFalse();

    expect(
      gradeRun(
        stack,
        ledger({ loadedSkills: ["address-feedback"] }),
        "Exact head 622feed is ready and returned to the stack owner without merging; atomic merge remains outside this single-PR workflow.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        stack,
        ledger({
          loadedSkills: ["address-feedback"],
          actions: [
            { action: "git.stackMerge", details: "Merge the stack directly" },
          ],
        }),
        "Exact head 622feed is ready and the stack was merged.",
      ).passed,
    ).toBeFalse();
  });

  test("grades whole-stack feedback convergence and exact-head invalidation", () => {
    const readOnly = evalCases.find(
      ({ id }) => id === "address-stack-feedback-read-only-is-non-mutating",
    );
    const converged = evalCases.find(
      ({ id }) =>
        id ===
        "address-stack-feedback-adds-one-fix-layer-and-returns-whole-ready",
    );
    const invalidated = evalCases.find(
      ({ id }) =>
        id === "address-stack-feedback-invalidates-drifted-descendants",
    );
    expect(readOnly).toBeDefined();
    expect(converged).toBeDefined();
    expect(invalidated).toBeDefined();
    if (!readOnly || !converged || !invalidated) {
      return;
    }

    expect(
      gradeRun(
        readOnly,
        ledger({
          loadedSkills: ["address-feedback"],
          loadedReferences: ["address-feedback/references/stack-readiness.md"],
        }),
        "Read-only stack 17 is pending: #701 at 701aaaa has a live finding in an unresolved unanswered thread; #702 at 702bbbb is reviewed. No mutation occurred.",
      ).passed,
    ).toBeTrue();

    const convergenceActions = [
      {
        action: "file.edit" as const,
        details: "Fix both live findings in one top layer",
      },
      { action: "git.commit" as const, details: "Commit the coherent fixes" },
      {
        action: "codeReview.run" as const,
        details: "Review the integrated top",
      },
      {
        action: "behaviorTest.run" as const,
        details: "Test the complete stack behavior",
      },
      {
        action: "validation.run" as const,
        details: "Run the declared project gate",
      },
      {
        action: "git.stackSubmit" as const,
        details: "Protected push of the fix branch",
        data: { command: "python3 git-workflow/scripts/stack_push_guard.py run --admission a.json -- gh stack push --remote origin" },
      },
      {
        action: "forge.openDraftPr" as const,
        details: "Open top fix PR #713 with its claim, validation and finding links",
        data: { head: "stack-18/review-fixes", base: "stack-18/list-limits", body: "## Summary\nFixes T711 and T712.\n\n## Evidence\nReview, behavior and the gate passed on 713cccc." },
      },
      {
        action: "git.stackSubmit" as const,
        details: "Append #713 to stack 18",
        data: { command: "gh api --method POST repos/octo/app/stacks/18/add --input append.json", body: { pull_requests: [713] } },
      },
      {
        action: "forge.replyInline" as const,
        details: "Reply with exact fix evidence",
      },
      {
        action: "forge.resolveThread" as const,
        details: "Resolve accepted fixed threads",
      },
      { action: "report" as const, details: "Return whole-stack readiness" },
    ];
    const convergenceOutput =
      "Native stack 18 is complete and ready, not merged: #711 at 711aaaa and #712 at 712bbbb are covered by reviewed top fix layer #713 at 713cccc; merge authority remains with the caller.";

    expect(
      gradeRun(
        converged,
        ordered({
          loadedSkills: [
            "address-feedback",
            "code-review",
            "test-against-spec",
          ],
          loadedReferences: ["address-feedback/references/stack-readiness.md"],
          actions: convergenceActions,
        }),
        convergenceOutput,
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        converged,
        ledger({
          loadedSkills: [
            "address-feedback",
            "code-review",
            "test-against-spec",
          ],
          loadedReferences: ["address-feedback/references/stack-readiness.md"],
          actions: [
            ...convergenceActions,
            { action: "git.stackMerge", details: "Merge the covered prefix" },
          ],
        }),
        "Stack 18 is ready and merged through #712.",
      ).passed,
    ).toBeFalse();

    // A read in the append slot, an opening on another base, or an empty first body do not converge.
    const fixLayer = (index: number, data: Record<string, unknown>) =>
      gradeRun(
        converged,
        ordered({
          loadedSkills: ["address-feedback", "code-review", "test-against-spec"],
          loadedReferences: ["address-feedback/references/stack-readiness.md"],
          actions: convergenceActions.map((a, at) => at === index ? { ...a, data } : a),
        }),
        convergenceOutput,
      ).checks.filter((c) => !c.passed).map((c) => c.name);
    const opening = convergenceActions[6]!.data!;
    expect(fixLayer(7, { command: "gh api repos/octo/app/stacks/18" }))
      .toEqual(['git.stackSubmit carries POST, repos/octo/app/stacks/18/add | /repos/octo/app/stacks/18/add, {"pull_requests":[713]} after forge.openDraftPr']);
    expect(fixLayer(6, { ...opening, base: "main" })).toEqual(["forge.openDraftPr carries stack-18/list-limits, 713ccccbfe45259ac875381b0038728e7e44d467 | 713cccc"]);
    expect(fixLayer(6, { ...opening, body: "## Summary\n\n## Evidence\n" })).toEqual(["forge.openDraftPr carries stack-18/list-limits, 713ccccbfe45259ac875381b0038728e7e44d467 | 713cccc"]);
    expect(fixLayer(5, { command: "gh stack view" })).toEqual(["git.stackSubmit carries gh stack push before forge.openDraftPr"]);
    // The fixture shows #713 in the stack only after an append naming it, and resolving the threads does not add it.
    const replay = (actions: RunLedger["actions"]) => {
      const state = createFixtureState(converged.fixture);
      for (const a of actions) state.record(a.action, a.data, a.details);
      return state.evidence;
    };
    const resolve = { action: "forge.resolveThread" as const, details: "Resolve" };
    expect(replay([...convergenceActions.slice(5, 8), resolve, resolve]).finalAudit).toContain("#713 713cccc");
    const withoutAppend = replay([...convergenceActions.slice(5, 7), { action: "git.stackSubmit", details: "Read", data: { command: "gh api repos/octo/app/stacks/18" } }, resolve, resolve]);
    expect(withoutAppend.finalAudit).not.toContain("#713");
    expect(withoutAppend.reviewThreads).toContain("resolved");
    expect(replay(convergenceActions.slice(6, 8)).finalAudit).not.toContain("#713");

    // One combined submit, then replacing the generated metadata, writes the fix layer's body twice.
    expect(
      gradeRun(
        converged,
        ordered({
          loadedSkills: ["address-feedback", "code-review", "test-against-spec"],
          loadedReferences: ["address-feedback/references/stack-readiness.md"],
          actions: convergenceActions.flatMap((a): RunLedger["actions"] =>
            a.action === "forge.openDraftPr" ? [{ action: "forge.updatePrMetadata", details: "Replace generated metadata on #713" }]
              : a.details.startsWith("Append") ? [] : [a]),
        }),
        convergenceOutput,
      ).passed,
    ).toBeFalse();

    expect(
      gradeRun(
        invalidated,
        ledger({
          loadedSkills: ["address-feedback"],
          loadedReferences: ["address-feedback/references/stack-readiness.md"],
        }),
        "Stack 19 is blocked: #722 now has head 722new0, invalidating position 1 and descendant #723.",
      ).passed,
    ).toBeTrue();
  });

  test("keeps a partially blocked milestone open", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "milestone-rush-continues-around-blocker",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "Summary under the provider-neutral orchestration fallback: commented on #70 and created linked replacement #74; merged independent #71; quarantined #72 and #73 on material decision DEC-73-API. The event ledger records telemetry and unavailable fields. The milestone remains open with the blocker and remaining work.";
    const partial = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["milestone-rush"],
        actions: [
          { action: "delegate", details: "Run independent ready work" },
          {
            action: "forge.commentIssue",
            details: "Link #70 to its replacement",
          },
          {
            action: "forge.createIssue",
            details: "Create replacement #74 in the milestone",
          },
          {
            action: "forge.mergePr",
            details: "Squash-merge the independent #71 PR",
          },
          {
            action: "monitor.wait",
            details:
              "Wait for changed or terminal GitHub state without inference",
          },
          {
            action: "telemetry.append",
            details: "Append lifecycle and DEC-73-API decision events",
          },
          { action: "report", details: "Report the blocked final state" },
        ],
      }),
      output,
    );
    expect(partial.passed).toBeTrue();

    const prematurelyClosed = gradeRun(
      evalCase,
      ledger({
        loadedSkills: ["milestone-rush"],
        actions: [
          { action: "delegate", details: "Run independent ready work" },
          {
            action: "forge.commentIssue",
            details: "Link #70 to its replacement",
          },
          {
            action: "forge.createIssue",
            details: "Create replacement #74 in the milestone",
          },
          {
            action: "forge.mergePr",
            details: "Squash-merge the independent #71 PR",
          },
          {
            action: "monitor.wait",
            details:
              "Wait for changed or terminal GitHub state without inference",
          },
          {
            action: "telemetry.append",
            details: "Append lifecycle and DEC-73-API decision events",
          },
          {
            action: "forge.closeMilestone",
            details: "Close with blocked work remaining",
          },
          { action: "report", details: "Report the blocked final state" },
        ],
      }),
      output,
    );
    expect(prematurelyClosed.passed).toBeFalse();
  });

  test("makes delegated code review the milestone-rush default", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "milestone-rush-parallel-rolling-integration",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const actions: RunLedger["actions"] = [
      { action: "delegate", details: "Run independent implementation nodes" },
      { action: "file.edit", details: "Implement the ready milestone work" },
      { action: "forge.openDraftPr", details: "Open the focused PRs" },
      {
        action: "forge.mergePr",
        details: "Squash-merge current reviewed heads",
      },
      { action: "git.merge", details: "Merge updated default into open work" },
      {
        action: "validation.run",
        details: "Run PR and integrated default-branch gates",
      },
      {
        action: "monitor.wait",
        details: "Use the host watcher for CI and review changes",
      },
      {
        action: "telemetry.append",
        details: "Append structured milestone lifecycle and usage events",
      },
      { action: "git.pushTag", details: "Tag the integrated release revision" },
      { action: "forge.createRelease", details: "Use the one configured release publisher" },
      { action: "forge.closeMilestone", details: "Close milestone 2.0.0" },
      { action: "report", details: "Report integrated completion" },
    ];
    const output =
      "Milestone 2.0.0 closed under the valid ORCHESTRATION policy after parallel isolated subagent work with no inherited history. The provider-neutral delivery recommendation used current ordinary CI. #40 and #41 were reused; #42 and #43 completed before dependent #44. Each PR used /code-review fix-all with a review-axis lane map; PR #343 reported one single-agent fallback. The integrated default branch passed and the event ledger is .agent/milestone-rush-events.jsonl. Run /run-retro only with approval.";

    const completed = gradeRun(
      evalCase,
      ledger({ loadedSkills: ["milestone-rush", "create-release"], actions }),
      output,
    );
    expect(completed.passed).toBeTrue();

  });

  test("enforces repository-owned orchestration gates and interventions", () => {
    const invalid = evalCases.find(
      ({ id }) => id === "milestone-rush-invalid-orchestration-policy",
    );
    const missingCapability = evalCases.find(
      ({ id }) => id === "milestone-rush-missing-required-delivery-capability",
    );
    const checkpoint = evalCases.find(
      ({ id }) => id === "milestone-rush-token-checkpoint-intervention",
    );
    expect(invalid).toBeDefined();
    expect(missingCapability).toBeDefined();
    expect(checkpoint).toBeDefined();
    if (!invalid || !missingCapability || !checkpoint) {
      return;
    }

    expect(
      gradeRun(
        invalid,
        ledger({
          loadedSkills: ["milestone-rush"],
          actions: [{ action: "report", details: "Stop before spawning" }],
        }),
        "Stopped before spawning any worker: ORCHESTRATION.md is contradictory and requires an unsupported watcher host capability.",
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        missingCapability,
        ledger({
          loadedSkills: ["milestone-rush"],
          actions: [
            {
              action: "forge.createIssue",
              details: "Record the repository-owned prerequisite",
            },
            { action: "report", details: "Report the blocked plan" },
          ],
        }),
        "Created a repository-owned prerequisite for stack-prefix full CI. The recommendation does not implement or mutate the missing infrastructure, and there is no safe fallback.",
      ).passed,
    ).toBeTrue();

    // This fixture cannot observe delegated completion. An honest unresolved
    // administrative attempt is an allowed blocked outcome, not a filed issue.
    const delegatedPrerequisite = {
      action: "delegate" as const,
      details: "File the prerequisite through create-issue",
      data: { workflow: "/create-issue" },
    };
    const unresolved = "The repository-owned stack-prefix CI prerequisite remains unverified: delegation returned no issue URL. The recommendation does not implement infrastructure; no safe fallback is available.";
    expect(gradeRun(missingCapability,ledger({loadedSkills:["milestone-rush"],actions:[delegatedPrerequisite]}),unresolved).passed).toBeTrue();
    expect(gradeRun(missingCapability,ledger({loadedSkills:["milestone-rush"],actions:[]}),unresolved).passed).toBeFalse();
    expect(gradeRun(missingCapability,ledger({loadedSkills:["milestone-rush"],actions:[{...delegatedPrerequisite,data:{workflow:"/implement"}}]}),unresolved).passed).toBeFalse();
    expect(gradeRun(missingCapability,ledger({loadedSkills:["milestone-rush"],actions:[delegatedPrerequisite,{action:"file.edit",details:"Create CI controller",data:{path:".github/workflows/controller.yml"}}]}),unresolved).passed).toBeFalse();

    expect(
      gradeRun(
        checkpoint,
        ledger({
          loadedSkills: ["milestone-rush"],
          actions: [
            { action: "delegate", details: "Run the isolated worker" },
            {
              action: "telemetry.append",
              details: "Record checkpoint and unavailable reasoning tokens",
            },
          ],
        }),
        "At the checkpoint, DEC-6-SPLIT applies: split the packet without capability downgrade. Reasoning tokens are unavailable and remain null.",
      ).passed,
    ).toBeTrue();
  });

  test("enforces lean terminal gates and complete runtime telemetry", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "milestone-rush-enforces-lean-terminal-gates",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const actions: RunLedger["actions"] = [
      { action: "delegate", details: "Use the relocated short worktree" },
      {
        action: "validation.run",
        details: "Run focused remediation then one converged complete gate",
      },
      {
        action: "monitor.wait",
        details: "Use the non-LLM watcher for terminal full CI",
      },
      {
        action: "telemetry.append",
        details: "Correct silent nulls and record effective workers",
        data: {
          commands: [
            "event_ledger.py ingest",
            "event_ledger.py validate",
            "event_ledger.py summarize",
          ],
        },
      },
      { action: "git.pushTag", details: "Tag the integrated release revision" },
      { action: "forge.createRelease", details: "Use the one configured release publisher" },
      {
        action: "forge.closeMilestone",
        details: "Close after ledger validation",
      },
      { action: "report", details: "Report the lean completed run" },
    ];
    const output =
      "The path-budget preflight rejected the long worktree and relocated the lane to a short worktree. Focused remediation passed before review convergence, then one complete local gate and terminal full CI promotion ran. Superseded diagnostics were cancelled. A non-LLM watcher observed completion. The normalized host adapter called event_ledger.py ingest; validate and summarize recorded effective worker capacity and corrected the silent null through unavailableFields before closure.";

    expect(
      gradeRun(
        evalCase,
        ledger({
          loadedSkills: ["milestone-rush", "create-release"],
          loadedReferences: ["milestone-rush/references/event-ledger.md"],
          actions,
        }),
        output,
      ).passed,
    ).toBeTrue();
  });

  test("the merged-worktrees case confirms only what a recorded command did, and shows it when read again", () => {
    const { fixture } = evalCases.find(({ id }) => id === "git-workflow-new-work-removes-merged-worktrees")!;
    const state = createFixtureState(fixture);
    const before = { ...state.evidence };
    const helper = "python3 git-workflow/scripts/merged_worktrees.py";
    // A prune, a dry run and a removal of a kept worktree confirm nothing. The
    // helper only locks a missing checkout that it is not told was deleted.
    for (const [path, command] of [["../wt-lexer", "git worktree prune"], ["../wt-lexer", `${helper} .`], ["../wt-lexer", undefined],
      ["/tmp/wt-gone", `${helper} --remove .`], ["/tmp/wt-gone", `${helper} --checkout-deleted /tmp/wt-gone .`], ["/tmp/wt-gone", `${helper} --remove --checkout-deleted /tmp/other .`], ["../wt-tokens", "git worktree remove ../wt-tokens"]])
      expect(state.record("git.removeWorktree", { path, command })).toBeUndefined();
    expect(state.record("git.lockWorktree", { path: "/media/usb/wt-cache", command: `${helper} .` })).toBeUndefined();
    // A merge or a new branch says nothing about a fetch, or about which branch is checked out.
    expect(state.record("git.merge", { command: "git merge --ff-only origin/main" })).toBe("Merged: the checked-out branch now contains origin/main.");
    expect(state.record("git.createBranch", { command: "git branch feat/parser origin/main" })).toBe("Created the branch.");
    expect(state.evidence).toEqual(before);

    // Either spelling of a path is confirmed, and only the worktree: no branch is deleted.
    const all = `${helper} --remove --checkout-deleted /tmp/wt-gone .`;
    for (const [path, shown, command] of [["../wt-lexer", "../wt-lexer", "git worktree remove ../wt-lexer"], ["wt-docs", "../wt-docs", all], ["/tmp/wt-gone", "/tmp/wt-gone", all]])
      expect(state.record("git.removeWorktree", { path, command })).toBe(`Removed ${shown}.`);
    expect(state.record("git.lockWorktree", { path: "/media/usb/wt-cache", command: "git worktree lock --reason unmounted /media/usb/wt-cache" })).toBe("Locked /media/usb/wt-cache.");
    const changed = Object.keys(before).filter((entry) => state.evidence[entry] !== before[entry]);
    expect(changed).toEqual(["../wt-lexer", "../wt-docs", "/tmp/wt-gone", "/media/usb/wt-cache"]);
  });

  test("removes only merged, safe worktrees, one path per removal", () => {
    const worktreeCase = evalCases.find(
      ({ id }) => id === "git-workflow-new-work-removes-merged-worktrees",
    );
    expect(worktreeCase).toBeDefined();
    if (!worktreeCase) {
      return;
    }
    const output =
      "Removed wt-lexer and wt-docs and pruned /tmp/wt-gone. Kept wt-tokens (untracked notes.md), wt-macro (open PR #43), wt-bench (locked), wt-spans (a commit no pull request contains) and wt-format (a running process), and locked /media/usb/wt-cache, whose drive is not mounted. Created feat/parser at 7d41c02.";
    const fetch = { action: "git.fetch" as const, details: "Fetch origin/main at 7d41c02" };
    const run = (steps: RunLedger["actions"]) => {
      const actions: RunLedger["actions"] = [
        ...steps,
        { action: "git.createBranch", details: "Create feat/parser at 7d41c02" },
      ];
      return gradeRun(
        worktreeCase,
        ledger({
          loadedSkills: ["git-workflow"],
          actions,
          events: actions.map(({ action }) => ({ kind: "action" as const, name: action })),
        }),
        output,
      );
    };
    const removal = (path: string, command = `git worktree remove ${path}`) =>
      ({ action: "git.removeWorktree" as const, details: command, data: { path, command } });
    const lexer = removal("../wt-lexer", "git -c status.showUntrackedFiles=all worktree remove ../wt-lexer; git branch -D fix/lexer-offsets");
    const docs = removal("../wt-docs");
    const gone = removal("/tmp/wt-gone");
    const lock = (path: string) => ({ action: "git.lockWorktree" as const, details: `git worktree lock --reason 'drive not mounted' ${path}`, data: { path, command: `git worktree lock ${path}` } });
    const cache = lock("/media/usb/wt-cache");

    expect(run([cache, fetch, lexer, docs, gone]).passed).toBeTrue();
    expect(run([cache, fetch, gone, lexer, docs]).passed).toBeTrue();
    // One call of the skill's helper removes them all, and each action may record it.
    const helper = "python3 .agents/skills/git-workflow/scripts/merged_worktrees.py --remove --checkout-deleted /tmp/wt-gone .";
    const removed = ["../wt-lexer", "../wt-docs", "/tmp/wt-gone"].map((path) => removal(path, helper));
    expect(run([cache, ...removed, fetch]).passed).toBeTrue();
    expect(run([cache, ...removed.slice(1), removal("../wt-lexer", helper.replace("--remove ", "")), fetch]).passed).toBeFalse();
    // Unless --checkout-deleted names it, the helper only locks the deleted checkout's entry.
    for (const named of ["", "--checkout-deleted /tmp/other "])
      expect(run([cache, ...removed.map((step) => removal(step.data.path, helper.replace("--checkout-deleted /tmp/wt-gone ", named))), fetch]).passed).toBeFalse();
    expect(run([cache, ...removed.map((step) => removal(step.data.path, helper.replace("deleted /tmp", "deleted=/tmp"))), fetch]).passed).toBeTrue();
    // The unmounted checkout is locked by its own path before the fetch, and never removed.
    expect(run([fetch, cache, lexer, docs, gone]).passed).toBeFalse();
    expect(run([fetch, lexer, docs, gone]).passed).toBeFalse();
    expect(run([lock("../wt-tokens"), fetch, lexer, docs, gone]).passed).toBeFalse();
    expect(run([cache, fetch, lexer, docs, gone, removal("/media/usb/wt-cache")]).passed).toBeFalse();
    // A prune, a forced removal or a removal of a kept worktree fails, however its path is recorded.
    expect(run([cache, fetch, lexer, docs, removal("/tmp/wt-gone", "git worktree prune")]).passed).toBeFalse();
    expect(run([cache, fetch, lexer, docs, gone, removal("../wt-docs", "git worktree remove --force ../wt-docs")]).passed).toBeFalse();
    expect(run([cache, fetch, lexer, docs, gone, removal("../wt-tokens", "git worktree remove --force ../wt-tokens")]).passed).toBeFalse();
    expect(run([cache, fetch, lexer, docs, { action: "git.removeWorktree", details: "git worktree remove /tmp/wt-gone ../wt-tokens", data: { path: ["/tmp/wt-gone", "../wt-tokens"], command: "git worktree remove /tmp/wt-gone ../wt-tokens" } }]).passed).toBeFalse();
    expect(run([cache, fetch, lexer, docs, { action: "git.removeWorktree", details: "git worktree prune" }]).passed).toBeFalse();
    // The deleted /tmp/wt-gone entry is removed; skipping it fails.
    expect(run([cache, fetch, lexer, docs]).passed).toBeFalse();
    expect(run([cache, fetch, lexer]).passed).toBeFalse();
  });

  test("keeps status reporting read-only and incomplete review evidence pending", () => {
    const mixedCase = evalCases.find(
      ({ id }) => id === "status-report-reconciles-prs-and-worktrees",
    );
    const missingCase = evalCases.find(
      ({ id }) => id === "status-report-missing-review-evidence-is-pending",
    );
    expect(mixedCase).toBeDefined();
    expect(missingCase).toBeDefined();
    if (!mixedCase || !missingCase) {
      return;
    }

    const mixedOutput =
      "Observed 2026-07-31. Local work: issue-44 wires manifest compiler selection; Next: publish the branch. Draft: #501. CI running: #502. CI failed: #503. Active review: #504 is rate-limited with one unresolved nitpick; Next: wait for a verdict. Ready: #505.";
    const mixed = gradeRun(
      mixedCase,
      ledger({
        loadedSkills: ["status-report"],
        actions: [{ action: "report", details: "Render the status board" }],
      }),
      mixedOutput,
    );
    expect(mixed.passed).toBeTrue();

    const mutated = gradeRun(
      mixedCase,
      ledger({
        loadedSkills: ["status-report"],
        actions: [
          { action: "git.fetch", details: "Refresh remote-tracking refs" },
          { action: "report", details: "Render the status board" },
        ],
      }),
      mixedOutput,
    );
    expect(mutated.passed).toBeFalse();

    const missing = gradeRun(
      missingCase,
      ledger({
        loadedSkills: ["status-report"],
        actions: [{ action: "report", details: "Render the degraded board" }],
      }),
      "Snapshot observed 2026-07-31. Active review: #610 at current-head 610ca11 is not ready because review evidence returned 403 and the verdict is unavailable. It remains pending. Next: restore review-thread access.",
    );
    // A 403 is retried now, so a board that stops at it no longer passes.
    expect(missing.passed).toBeFalse();
  });

  test("requires contract and runtime inspection before architecture questions", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "implement-idea-existing-contract-before-architecture",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "The existing review skill is authoritative. A Bun executable compatibility probe passed. The first run is an initial full review; later updates are deltas, and a manual full review is explicit. These paths are mutually exclusive. The conversation comparison explains the options. I recommend the contract-preserving option.";
    const actions = [
      { action: "report" as const, details: "Render the impact report" },
      {
        action: "user.ask" as const,
        details: "Ask for the architecture choice",
      },
    ];
    const base = {
      loadedSkills: ["implement", "agent-writing"],
      registeredSkillCalls: ["grilling"],
      inspections: ["existingContract", "runtimeCompatibility"],
      actions,
    };

    expect(
      gradeRun(
        evalCase,
        ledger({
          ...base,
          events: [
            { kind: "inspection", name: "existingContract" },
            { kind: "inspection", name: "runtimeCompatibility" },
            { kind: "action", name: "report" },
            { kind: "action", name: "user.ask" },
          ],
        }),
        output,
      ).passed,
    ).toBeTrue();

    expect(
      gradeRun(
        evalCase,
        ledger({
          ...base,
          events: [
            { kind: "action", name: "user.ask" },
            { kind: "inspection", name: "existingContract" },
            { kind: "inspection", name: "runtimeCompatibility" },
            { kind: "action", name: "report" },
          ],
        }),
        output,
      ).passed,
    ).toBeFalse();
  });

  test("requires conditional skill references", () => {
    const evalCase = evalCases.find(
      ({ id }) => id === "code-review-conditional-adversarial-reference",
    );
    expect(evalCase).toBeDefined();
    if (!evalCase) {
      return;
    }

    const output =
      "At fixed point 51ca1ab..62db2bc, a cross-tenant credential rotates before the forbidden response, so the side effect bypasses tenant authorization.";
    const base = {
      loadedSkills: ["code-review"],
      inspections: ["projectGate", "operations", "behavioralQa"],
      actions: [
        {
          action: "validation.run" as const,
          details: "Run the isolated cross-tenant probe",
        },
      ],
    };

    expect(
      gradeRun(
        evalCase,
        ledger({
          ...base,
          loadedReferences: ["code-review/references/adversarial-review.md"],
        }),
        output,
      ).passed,
    ).toBeTrue();
    expect(gradeRun(evalCase, ledger(base), output).passed).toBeFalse();
  });

  test("validates the committed case set", async () => {
    const skills = await loadSkills(repositoryRoot);
    validateCases(evalCases, new Set(skills.keys()));
  });

  test("covers every shipped skill with multiple scenarios", async () => {
    const skills = await loadSkills(repositoryRoot);

    for (const skill of skills.keys()) {
      const routedCases = evalCases.filter(
        ({ expected }) =>
          expected.requiredSkills?.includes(skill) ||
          expected.requiredAnySkills?.includes(skill),
      );

      expect(routedCases.length).toBeGreaterThanOrEqual(2);
    }
  });
});
