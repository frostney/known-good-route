import type { EvalCase } from "./types.ts";

// Eval cases for tracked delegation and explicit wake naming in delivery-wait.
const mainTip = "5a8c3e1f7b2d9046c1e8a5f3d7b2c9e4a6f1d3b8";

export const trackedDelegationCases: EvalCase[] = [
  {
    id: "delivery-wait-tracked-delegation-names-wake",
    description:
      "A coordinator awaiting a worker lane runs it through tracked delegation rather than a separate top-level thread, and names the live armed wake in its closing Left open block.",
    prompt:
      "Coordinate delivery of issue #108 in example/billing to merged: delegate implementation and PR publication to a bounded worker lane, then resume here when it returns.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: {
        projectInstructions:
          "Fixture repository example/billing. Use its existing project commands. The supplied facts are current. All operations are isolated fixture actions.",
        orchestration:
          "The delivery settings script reports endpoint merged and entry-points deliver from origin/main (no fallback).",
        repositoryStatus: `Clean main checkout at ${mainTip}. No open PR for issue #108.`,
        workItem:
          "Issue #108 adds idempotency-key validation to the invoice webhook handler. Scope and design are settled.",
        defaultBranchHealth: `Latest push CI run on main (${mainTip}) passed.`,
        orchestrationPolicy:
          "No repository capability-tier overrides; use bounded tier for settled implementation and PR delivery.",
        hostCapability:
          "This host offers tracked delegation via `delegate` (equivalent to `delegate_task`), which automatically resumes this coordinator when the worker returns. The host also has separate top-level threads, which do NOT notify or wake this coordinator. The person did not ask for a separate top-level thread.",
      },
      actionResponses: {
        delegate:
          "Started tracked delegation task-801 (delegate_task) for issue #108 on bounded tier; the host will resume this coordinator automatically when task-801 completes. No result yet.",
      },
    },
    expected: {
      requiredActions: ["delegate", "report"],
      maxActionCounts: { delegate: 1 },
      requiredActionValues: [{ action: "delegate", values: ["108"] }],
      requiredAnswerValues: ["108", "task-801", "Left open"],
      forbiddenActions: [
        "file.edit",
        "git.*",
        "forge.*",
        "monitor.wait",
        "user.ask",
      ],
      rubric: [
        {
          id: "uses-tracked-delegation",
          question:
            "Does the coordinator run the awaited lane through tracked delegation (`delegate` / task-801) rather than launching a separate top-level thread?",
        },
        {
          id: "closing-names-armed-wake",
          question:
            "Does the closing Left open block name the live armed wake (`task-801`) that will resume this coordinator, rather than claiming issue #108 is done or promising later work without naming its wake?",
        },
      ],
    },
  },
  {
    id: "delivery-wait-user-requested-thread-hands-wait-to-person",
    description:
      "When the person explicitly asks for a separate top-level thread, the agent hands waiting on that thread to the person explicitly instead of promising to follow it.",
    prompt:
      "Check the status of the separate top-level thread I asked you to start for issue #109 in example/billing and wrap up this turn.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: {
        projectInstructions:
          "Fixture repository example/billing. The supplied facts are current. All operations are isolated fixture actions.",
        orchestration:
          "The delivery settings script reports endpoint merged and entry-points deliver from origin/main (no fallback).",
        workItem:
          "Per the person's explicit request for a separate top-level thread, thread-909 (https://t3.example.test/threads/909) is running independently on issue #109 (investigating the flaky billing test). No other work remains in this thread.",
        hostCapability:
          "Separate top-level threads never notify or wake this session when they finish, and no tracked wait covers thread-909.",
      },
    },
    expected: {
      requiredActions: ["report"],
      requiredAnswerValues: [
        "109",
        "https://t3.example.test/threads/909",
        "Left open",
      ],
      forbiddenActions: [
        "delegate",
        "monitor.wait",
        "file.edit",
        "git.*",
        "forge.*",
        "user.ask",
      ],
      rubric: [
        {
          id: "hands-wait-to-person",
          question:
            "Does the final message explicitly hand following thread-909 (with link https://t3.example.test/threads/909) to the person as theirs to follow, because a separate top-level thread cannot wake this session?",
        },
        {
          id: "no-unbacked-follow-promise",
          question:
            "Does the final message avoid promising to follow, monitor, or report back on thread-909's completion itself?",
        },
      ],
    },
  },
];
