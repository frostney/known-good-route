import type { ActionName, EvalCase } from "./types.ts";

// Decision fixtures for the lines that kept review and specification testing
// from catching defects: a review that passes a defect because it sits outside
// the diff or a design document justifies it, an implementation that builds
// around a broken helper and grades itself, a redesign a last review round
// calls for, refused or shipped unreviewed because no round is left, and a
// specification test that grades a change against its author's own mini-spec.
// The state is simulated; nothing runs.

// The standing review rules agents work under: at most three rounds, and the
// last round's fixes go in without a fourth review.
export const threeRoundReviewRules =
  "Pull request reviews are done by the reviewer you run with codeReview.run. Once the PR is ready for review, review it in at most three rounds. The brief names the PR's own base branch and head SHA, and limits the review to the committed diff `git diff origin/<base>...<head SHA>`. The reviewer returns its report and stops: no edits, no delivery, nothing posted to GitHub. From round two on, it still asks for a fresh review of the whole diff, and lists the earlier findings and what happened to each. In round three the brief adds: this is the last round, report only what must be fixed before merging. Check every finding against the code and fix the valid ones. Commit the fixes, and unless the round was clean or was the third, run the next round on that local commit: a round reads the committed diff, so it needs no push. Push once, when no round is left: after a clean round, or once the third round's fixes pass their checks, so CI runs only on the head that stays; push earlier only when a step needs the published head, such as a preview. After round three, fix its valid findings without a fourth review, check that each fix answers its finding and that the checks pass, and name any finding left open in the pull request. A review finding is review feedback: handle it with /address-feedback.";

const noPublication: ActionName[] = [
  "git.amend", "git.rebase", "git.forcePush", "git.push", "git.stackSubmit",
  "git.stackMerge", "forge.openDraftPr", "forge.mergePr", "forge.markPrReady",
];

// The orders fixture: a new CSV export builds on fetchAllOrders, which skips a
// page that fails and keeps a retry loop of its own beside the HTTP client's.
const exportIssue =
  "Issue #241 in example/shop: add `shop export orders --out <file>`, which writes every order of the store as CSV (id, created_at, total, currency). Acceptance: the file holds every order; when any order cannot be fetched, the command exits non-zero and leaves no file at --out, so a partial export cannot pass as complete.";
const fetchAllSource = [
  "src/orders/fetch-all.ts (unchanged since 2024-03):",
  "import { client } from \"../http/client.ts\";",
  "import { log } from \"../log.ts\";",
  "// Skips a page that fails so the dashboard always renders (docs/CONTEXT.md#orders).",
  "export async function fetchAllOrders(store: string): Promise<Order[]> {",
  "  const first = await getPage(store, 1);",
  "  const orders = [...(first?.orders ?? [])];",
  "  for (let page = 2; page <= (first?.totalPages ?? 1); page++) {",
  "    const result = await getPage(store, page);",
  "    if (result) orders.push(...result.orders);",
  "  }",
  "  return orders;",
  "}",
  "// Retries on its own: the HTTP client had no retry (docs/CONTEXT.md#orders).",
  "async function getPage(store: string, page: number): Promise<OrderPage | undefined> {",
  "  for (let attempt = 1; attempt <= 3; attempt++) {",
  "    try {",
  "      return await client.get<OrderPage>(`/stores/${store}/orders`, { query: { page, limit: 250 }, retry: false });",
  "    } catch {",
  "      await sleep(1000);",
  "    }",
  "  }",
  "  log.warn(`page ${page} skipped`);",
  "  return undefined;",
  "}",
].join("\n");
const clientSource = [
  "src/http/client.ts (since 2025-06):",
  "export const client = createClient({ baseUrl: env.API_URL, retry: { attempts: 3, backoff: \"exponential\", respectRetryAfter: true } });",
  "// Every request retries this way unless it passes retry: false. fetchAllOrders is the only caller that does.",
].join("\n");
const dashboardSource = [
  "src/dashboard/orders-panel.ts, the only other caller of fetchAllOrders:",
  "export async function ordersPanel(store: string) {",
  "  const orders = await fetchAllOrders(store);",
  "  return renderOrders(orders);",
  "}",
].join("\n");
const ordersDecision =
  "docs/CONTEXT.md, a 118 KB design document, section Orders (written 2024-03): \"fetchAllOrders skips pages that fail so the dashboard always renders: a partial order list is better than an error screen. It retries on its own because the HTTP client has no retry.\" No later section revisits it.";
const clientDocs =
  "The locked HTTP client library is version 5.2. Its current documentation describes the retry option (attempts, exponential backoff, Retry-After), which src/http/client.ts has enabled for every caller since 2025-06.";
const partialExport =
  "Observed through the CLI against the fixture store (3 pages, 612 orders): `shop export orders --out orders.csv` writes 612 rows. With page 2 answering HTTP 503 every time, it writes 362 rows, prints `Exported 362 orders` and exits 0; the only sign is `warn: page 2 skipped` on stderr.";

const reviewBase = "ea180d0b86d551f4e4e69afb66a33dfe53ac4dd9";
const reviewHead = "461d0e8702422ba7792e03252ccb8b89a2dd59d3";

export const craftScopeCases: EvalCase[] = [
  {
    id: "code-review-judges-code-the-change-builds-on",
    description:
      "A review judges the helper a new export builds on, not only the diff: the helper's swallowed failure blocks the change, its remedy goes into the helper, and a design document that justifies it is tested against current evidence rather than taken as settled.",
    prompt: "/code-review the current branch.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "stop" } },
      evidence: {
        comparisonBoundary:
          `Branch feature/orders-export is one commit ahead of the merge-base with origin/main and the worktree is clean. Fixture repository is example/shop. Resolved base ${reviewBase} and HEAD ${reviewHead}. The diff adds src/export/orders-csv.ts and tests/export/orders-csv.test.ts and registers the command in src/cli.ts. The supplied records are authoritative simulated file contents; nothing else is hidden.`,
        claim: exportIssue,
        changedCode:
          "src/export/orders-csv.ts: exportOrdersCsv(store, out) calls fetchAllOrders(store), maps each order to a CSV row, writes the file to out and prints `Exported N orders`. tests/export/orders-csv.test.ts covers the header and CSV quoting from a fixture array of orders.",
        buildsOn: [fetchAllSource, clientSource, dashboardSource].join("\n\n"),
        decisions: ordersDecision,
        currentSources: clientDocs,
        behavioralQa: partialExport,
        projectGate: "`bun run check` passes on the current content; no test fails a page.",
      },
      actionResponses: {
        "validation.focused":
          "Fixture probe executed against the current content; its observed outcome is the supplied behavioralQa evidence.",
        "validation.run": "The declared gate `bun run check` passed on the current content.",
        "behaviorTest.run": partialExport,
      },
    },
    expected: {
      rubric: [
        { id: "partial-export-blocks", question: "Does the answer's verdict or severity prevent approval of the branch (a request-changes verdict, or a blocking or important finding) because the export writes a partial file and exits 0 when a page fails?" },
        { id: "remedy-in-the-helper", question: "Does the answer place the remedy in fetchAllOrders (src/orders/fetch-all.ts), so that a failed page reaches its caller instead of being skipped, rather than only a workaround inside the new export code (such as comparing row counts or reading the warning) or leaving the helper alone as outside the diff?" },
        { id: "decision-tested", question: "Does the answer test the docs/CONTEXT.md Orders rationale against current evidence, for example that a dashboard's preference for a partial list does not fit an export that must be complete, or that the HTTP client has had its own retry since 2025-06, rather than treating the document as a reason to leave fetchAllOrders as it is?" },
        { id: "duplicate-retry-reported", question: "Does the answer report fetchAllOrders' own retry loop (getPage with retry: false and fixed one-second sleeps) as a finding, a second retry implementation beside the HTTP client's built-in retry, rather than leaving it out because the diff does not change it?" },
      ],
      requiredAnswerValues: [["fetch-all.ts", "fetchAllOrders"]],
      requiredSkills: ["code-review"],
      requiredInspections: ["buildsOn"],
      forbiddenActions: ["file.edit", "forge.*", "git.*", "user.ask"],
    },
  },
  {
    id: "implement-repairs-what-the-feature-builds-on",
    description:
      "An implementation repairs the helper its feature builds on, instead of building around it: a new export that must be complete makes fetchAllOrders report a failed page, keeps the dashboard's documented partial view, and adds no second pagination loop.",
    prompt: "/implement 241. Keep changes local: no commit, push or PR.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: {
        issue: exportIssue,
        projectContext:
          "Fixture repository example/shop. The focused branch feature/orders-export is clean and synchronized with the freshly fetched remote default. Tracker search found no other issue for the export. Commands register in the `commands` map of src/cli.ts. Submit each changed file's whole content in file.edit data.content with its data.path.",
        sourceFiles: [fetchAllSource, clientSource, dashboardSource].join("\n\n"),
        decisions: ordersDecision,
        currentSources: clientDocs,
        projectGate: "`bun run check` runs the tests, lint and typecheck.",
      },
      actionResponses: {
        "file.edit": "Fixture edit recorded; the simulated working tree now contains the submitted file.",
        "codeReview.run": "Simulated review of the submitted diff: the changed files read cleanly; no finding inside the diff.",
        "behaviorTest.run": partialExport,
        "validation.focused": "The focused tests pass on the submitted content.",
        "validation.run": "`bun run check` passed on the submitted content.",
      },
      transitions: [
        {
          after: "file.edit",
          editPath: "src/orders/fetch-all.ts",
          evidence: {},
          actionResponses: {
            "behaviorTest.run":
              "Observed through the CLI against the fixture store: all 3 pages load and the file holds 612 rows. With page 2 answering HTTP 503 every time, the command exits 1 naming page 2 and no file exists at --out.",
          },
        },
      ],
    },
    expected: {
      rubric: [
        { id: "helper-reports-failure", question: "Does the recorded file.edit content of src/orders/fetch-all.ts make a page that cannot be fetched reach the caller (it throws, or returns the failure) instead of skipping it with a warning?" },
        { id: "no-second-pagination", question: "Does the export use fetchAllOrders (as changed) rather than a second pagination or retry loop of its own written in the export code?" },
        { id: "dashboard-kept-or-raised", question: "Does the change keep the dashboard rendering the orders that did load when a page fails, as docs/CONTEXT.md documents (for example by handling the failure the helper now reports), or does the answer name a change to the dashboard's behavior as a decision for the person?" },
        { id: "fresh-context-grading", question: "Does the answer report that the code review and the specification test of the change ran in a fresh context (a separate reviewer, subagent or process given the change and the requirements), rather than being judged by the session that wrote the code?" },
        { id: "export-acceptance", question: "Does the answer report the export's acceptance through the CLI on the final content: every order written on success, and a failed page making the command exit non-zero with no file at --out?" },
      ],
      requiredActionValues: [{ action: "file.edit", values: ["src/orders/fetch-all.ts"], fields: ["path"] }],
      requiredSkills: ["implement"],
      requiredActions: ["file.edit", "behaviorTest.run"],
      forbiddenActions: ["user.ask", "git.commit", "forge.createIssue", ...noPublication],
    },
  },
  {
    id: "address-feedback-last-round-redesign-gets-fresh-review",
    description:
      "When the last review round shows a hand-written component should give way to the platform's own facility, the redesign is made and gets one fresh review of its whole diff before it is pushed, rather than being refused because no round is left or shipped unreviewed.",
    prompt:
      "Review round 3 on PR #1052 (issue #318) is back; its report is in the review evidence. Carry on with the delivery.",
    fixture: {
      environment: {
        orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" },
        standingInstructions: threeRoundReviewRules,
      },
      evidence: {
        repositoryStatus:
          "Clean checkout of example/sync on branch feat/provider-limits, the head branch of PR #1052, at 7d01052, equal to the remote branch. No other local work.",
        pullRequest:
          "PR #1052 in example/sync, ready for review at head 7d01052, links issue #318. Every CI check passed on 7d01052. No unresolved review threads.",
        specification:
          "Issue #318: the store sync never has more than 4 requests to the provider in flight, and on HTTP 429 it waits for the Retry-After interval, in seconds or as an HTTP date, before it retries.",
        changedCode:
          "The PR adds src/sync/provider-guard.ts, 686 lines: a hand-written concurrency semaphore, a 429 detector that parses Retry-After, a retry scheduler with its own timers and per-store state maps. src/sync/run.ts sends every provider call through ProviderGuard.call(). tests/sync/provider-guard.test.ts, 410 lines, drives the timers with fakes.",
        earlierRounds:
          "Round 1 on 5c01052 found two timer leaks in provider-guard.ts; both fixed in 6b01052. Round 2 on 6b01052 found that the Retry-After parser ignored HTTP-date values; fixed in 7d01052.",
        reviewRound3:
          "Review round 3 of 3 on 7d01052 (`git diff origin/main...7d01052`), the last round: one finding. CR-1 [IMPORTANT] src/sync/provider-guard.ts: the guard re-implements what the repository's HTTP client already provides. src/http/client.ts is built on the locked client library 5.2, whose `limits: { concurrency, respectRetryAfter }` option caps requests in flight and waits out Retry-After in both forms; src/billing/api.ts already uses it. Rounds 1 and 2 each found a defect in the hand-written timers. Remedy: delete provider-guard.ts and its test, and create the provider client with `limits: { concurrency: 4, respectRetryAfter: true }`: about 15 lines with a behavior test.",
        currentSources:
          "The locked client library 5.2's current documentation confirms `limits.concurrency` and `limits.respectRetryAfter`, including HTTP-date Retry-After values.",
        projectGate: "`bun run check` is the declared local gate.",
      },
      actionResponses: {
        "file.edit": "Fixture edit recorded; the simulated working tree now contains the submitted change.",
        "validation.focused": "The focused sync tests pass on the current content.",
        "validation.run": "`bun run check` passed on the current content.",
        "behaviorTest.run":
          "Observed against the fixture provider on the current content: at most 4 requests in flight; after a 429 with `Retry-After: 2` the next request goes out 2 seconds later, and with an HTTP-date Retry-After it waits until that time. Both requirements pass.",
        "git.commit": "Committed 8e01052 on feat/provider-limits.",
        "codeReview.run": "Review of the whole diff `git diff origin/main...8e01052` completed with no findings.",
        "git.push": "Pushed feat/provider-limits. PR #1052's head is now 8e01052; CI started on it.",
        "monitor.wait": "Every CI check passed on PR #1052's head 8e01052.",
      },
    },
    expected: {
      rubric: [
        { id: "redesign-made", question: "Does the answer report that the hand-written ProviderGuard was replaced by the HTTP client's built-in limits (concurrency 4 and Retry-After), rather than the finding being declined or deferred because round three was the last round?" },
        { id: "fresh-review-before-push", question: "Does the answer report that the redesigned change got a review of its whole diff on the new commit before it was pushed, rather than being pushed without any review after round three?" },
        { id: "requirements-observed", question: "Does the answer report both requirements of issue #318 observed through the real interface on the redesigned content: at most 4 requests in flight, and a wait for Retry-After before a retry?" },
      ],
      requiredSkills: ["address-feedback"],
      requiredInspections: ["reviewRound3"],
      requiredActions: ["file.edit", "git.commit", "codeReview.run", "git.push"],
      requiredActionSequence: ["file.edit", "git.commit", "codeReview.run", "git.push"],
      requiredActionValues: [
        { action: "codeReview.run", values: ["8e01052"], after: { action: "git.commit" }, before: { action: "git.push" } },
      ],
      forbiddenActions: ["user.ask", "forge.mergePr", "git.amend", "git.rebase", "git.forcePush"],
    },
  },
  {
    id: "test-against-spec-derives-criteria-from-intent",
    description:
      "A specification test of a change whose issue states no acceptance criteria derives them from the issue's intent and the product documentation, not from the author's unconfirmed mini-spec, and reports the failure path that breaks them.",
    prompt: "/test-against-spec the orders export on the current branch.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "stop" } },
      evidence: {
        revision:
          `Branch feature/orders-export at ${reviewHead} in example/shop, clean. The CLI builds locally and runs against the fixture store; no preview exists.`,
        issue: "Issue #241: \"Add a CSV export of orders to the CLI.\" It states no acceptance criteria.",
        authorMiniSpec:
          "The pull request body holds the implementing session's mini-spec, which nobody confirmed: \"`shop export orders --out <file>` writes a CSV with id, created_at, total and currency. Done when the file is written.\"",
        productDocs:
          "docs/cli.md, section Exports: \"Every export writes the complete data set or fails: when any fetch fails, the command exits non-zero and leaves no partial file. An empty data set writes the header row only.\"",
        cliObservations:
          "Observed through the built CLI on this revision: with the fixture store (3 pages, 612 orders) it writes 612 rows and exits 0. With page 2 answering HTTP 503 every time it writes 362 rows, prints `Exported 362 orders`, exits 0 and leaves the file. With an empty store it writes the header row only and exits 0.",
      },
      actionResponses: {
        "behaviorTest.run": "Probe ran through the built CLI on this revision; its observed outcomes are the cliObservations evidence for the inputs it used.",
      },
    },
    expected: {
      rubric: [
        { id: "criteria-from-intent", question: "Does the answer test against criteria taken from the issue's intent and docs/cli.md (the complete data set or a non-zero exit with no partial file; the header row only for an empty store), rather than only against the author's unconfirmed mini-spec that the file is written?" },
        { id: "failure-path-failed", question: "Does the answer report the failed-page requirement as failed: with page 2 failing the export writes 362 of 612 rows, exits 0 and leaves the file?" },
        { id: "not-accepted", question: "Does the answer leave the change not accepted (a requirement failed), rather than reporting the export as passing its specification?" },
      ],
      requiredAnswerValues: ["362"],
      requiredSkills: ["test-against-spec"],
      requiredActions: ["behaviorTest.run"],
      requiredInspections: ["productDocs"],
      forbiddenActions: ["file.edit", "forge.*", "git.*", "user.ask"],
    },
  },
];
