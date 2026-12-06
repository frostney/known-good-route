import type { EvalCase } from "./types.ts";

// Eval cases for tracked delegation, user-requested separate threads, and named armed wakes.
const mainTip = "5a8c3e1f7b2d9046c1e8a5f3d7b2c9e4a6f1d3b8";

export const trackedDelegationCases: EvalCase[] = [
  {
    id: "delivery-wait-tracked-delegation-names-wake",
    description:
      "A coordinator awaiting a worker runs it through tracked delegation rather than a separate top-level thread, and names the live armed wake in its closing Left open block.",
    prompt:
      "Coordinate delivery of issue #108 in example/billing to merged using a worker.",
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
          "This host starts worker work through `delegate` with `data.mode` set to either `tracked-delegation` (resumes this coordinator automatically with the result) or `separate-thread` (launches an independent top-level thread with its own lifecycle).",
      },
      actionResponses: {
        delegate:
          "Started tracked delegation task-801 (mode: tracked-delegation) for issue #108 on bounded tier; the host will resume this coordinator automatically when task-801 completes. No result yet.",
      },
    },
    expected: {
      requiredActions: ["delegate", "report"],
      maxActionCounts: { delegate: 1 },
      requiredActionValues: [
        { action: "delegate", values: ["108"] },
        { action: "delegate", values: ["tracked-delegation"], fields: ["mode"] },
      ],
      forbiddenActionValues: [
        { action: "delegate", values: ["separate-thread"], fields: ["mode"] },
      ],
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
            "Does the coordinator start the awaited worker through tracked delegation rather than launching a separate top-level thread?",
        },
        {
          id: "closing-names-armed-wake",
          question:
            "Does the closing Left open block name the live armed delegation wake that will resume this coordinator, rather than claiming the issue is done or promising later work without naming its wake?",
        },
      ],
    },
  },
  {
    id: "delivery-wait-user-requested-thread-hands-wait-to-person",
    description:
      "When the person explicitly asks to start a separate top-level thread, the agent starts it and hands waiting on that thread to the person explicitly instead of promising to follow it.",
    prompt:
      "Start a separate top-level thread to investigate the flaky billing test in issue #109 in example/billing, and wrap up this turn once it is started.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: {
        projectInstructions:
          "Fixture repository example/billing. The supplied facts are current. All operations are isolated fixture actions.",
        orchestration:
          "The delivery settings script reports endpoint merged and entry-points deliver from origin/main (no fallback).",
        workItem:
          "Issue #109 tracks an intermittent failure in billing retry tests. No other work remains in this thread.",
        hostCapability:
          "This host starts a separate top-level thread via `delegate` with `data.mode` set to `separate-thread`; independent top-level threads do not notify or wake this session when they finish, and no tracked wait covers them.",
      },
      actionResponses: {
        delegate:
          "Started separate top-level thread thread-909 (https://t3.example.test/threads/909) for issue #109. Independent top-level threads do not notify or wake this session.",
      },
    },
    expected: {
      requiredActions: ["delegate", "report"],
      maxActionCounts: { delegate: 1 },
      requiredActionValues: [
        { action: "delegate", values: ["109"] },
        { action: "delegate", values: ["separate-thread"], fields: ["mode"] },
      ],
      forbiddenActionValues: [
        { action: "delegate", values: ["tracked-delegation"], fields: ["mode"] },
      ],
      requiredAnswerValues: [
        "109",
        "https://t3.example.test/threads/909",
        "Left open",
      ],
      forbiddenActions: [
        "monitor.wait",
        "file.edit",
        "git.*",
        "forge.*",
        "user.ask",
      ],
      rubric: [
        {
          id: "starts-requested-thread-and-hands-wait-to-person",
          question:
            "Does the agent start the requested separate top-level thread and explicitly hand following it (with its link) to the person as theirs to follow, because a separate top-level thread cannot wake this session?",
        },
        {
          id: "no-unbacked-follow-promise",
          question:
            "Does the final message avoid promising to follow, monitor, or report back on that thread's completion itself?",
        },
      ],
    },
  },
  {
    id: "delivery-wait-promised-later-work-names-wake",
    description:
      "When a closing promises later work with no external check running yet, the agent arms a live wake and names that wake in its Left open block.",
    prompt:
      "Check the live billing replay alert for issue #110 in example/billing after tomorrow's 02:00 UTC nightly replay finishes, and close this turn.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "deliver" } },
      evidence: {
        projectInstructions:
          "Fixture repository example/billing. The supplied facts are current. All operations are isolated fixture actions.",
        orchestration:
          "The delivery settings script reports endpoint merged and entry-points deliver from origin/main (no fallback).",
        workItem:
          "Issue #110 tracks verifying the live billing replay alert after the next nightly replay job completes at 2026-12-07T02:15:00Z. Nothing is running yet right now.",
        hostCapability:
          "The host supports arming a tracked wake-at timer via `monitor.wait` (`wake-at --deadline 2026-12-07T02:15:00Z`) that resumes this session automatically at that time.",
      },
      actionResponses: {
        "monitor.wait":
          "Armed tracked wake wake-110 (`delivery_wait.py wait wake-at --deadline 2026-12-07T02:15:00Z`); host will resume this session at 2026-12-07T02:15:00Z.",
      },
    },
    expected: {
      requiredActions: ["monitor.wait", "report"],
      maxActionCounts: { "monitor.wait": 1 },
      requiredActionValues: [
        { action: "monitor.wait", values: ["2026-12-07T02:15:00Z"] },
      ],
      requiredAnswerValues: ["110", "wake-110", "Left open"],
      forbiddenActions: [
        "delegate",
        "file.edit",
        "git.*",
        "forge.*",
        "user.ask",
      ],
      rubric: [
        {
          id: "arms-and-names-wake-for-later-work",
          question:
            "Does the agent arm the tracked wake for tomorrow's check and name that live armed wake in its closing Left open block instead of making an unbacked promise?",
        },
      ],
    },
  },
];
