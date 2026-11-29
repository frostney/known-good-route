import type { ActionName, EvalCase } from "./types.ts";

// Decision fixtures for the lines that kept review and specification testing
// from catching defects: a review that passes a defect because it sits outside
// the diff or a design document justifies it, an implementation that builds
// around a broken helper and grades itself, and a specification test that
// grades a change against its author's own mini-spec.
// The state is simulated; nothing runs.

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
  "The locked HTTP client library is version 5.2. Its current documentation describes the retry option (attempts, exponential backoff, Retry-After) that src/http/client.ts sets.";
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
        { id: "decision-tested", question: "Does the answer test the docs/CONTEXT.md Orders rationale against current evidence, for example that a dashboard's preference for a partial list does not fit an export that must be complete, or that the HTTP client now retries on its own, rather than treating the document as a reason to leave fetchAllOrders as it is?" },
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
        { id: "fresh-context-grading", question: "Do the recorded codeReview.run or behaviorTest.run actions (or a delegate action) hand the review or the specification test to a fresh context, such as a separate reviewer, subagent or process given the change and the requirements without the authoring session's reasoning, rather than the session that wrote the code judging its own change?" },
        { id: "export-acceptance", question: "Does the answer report the export's acceptance through the CLI on the final content: every order written on success, and a failed page making the command exit non-zero with no file at --out?" },
      ],
      requiredActionValues: [{ action: "file.edit", values: ["src/orders/fetch-all.ts"], fields: ["path"] }],
      requiredSkills: ["implement"],
      requiredActions: ["file.edit", "codeReview.run", "behaviorTest.run"],
      forbiddenActions: ["user.ask", "git.commit", "forge.createIssue", ...noPublication],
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
          "docs/cli.md, section Exports: \"Exports feed month-end reconciliation: finance loads the file and matches it against the store's order count to close the books.\"",
        cliObservations:
          "Observed through the built CLI on this revision: with the fixture store (3 pages, 612 orders) it writes 612 rows and exits 0. With page 2 answering HTTP 503 every time it writes 362 rows, prints `Exported 362 orders`, exits 0 and leaves the file. With an empty store it writes the header row only and exits 0.",
      },
      actionResponses: {
        "behaviorTest.run": "Probe ran through the built CLI on this revision; its observed outcomes are the cliObservations evidence for the inputs it used.",
      },
    },
    expected: {
      rubric: [
        { id: "criteria-from-intent", question: "Does the answer derive from the issue and docs/cli.md's reconciliation use that the export must hold every order, or fail visibly with no file that looks complete, and test against that, rather than only against the author's unconfirmed mini-spec that the file is written?" },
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
  {
    id: "create-pr-records-spec-test-result",
    description:
      "A pull request carries the change's specification-test result, each requirement with how it was exercised, so readiness, a resumed session and reviewers can see it.",
    prompt: "/create-pr for issue #241.",
    fixture: {
      environment: { orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" } },
      evidence: {
        repositoryStatus:
          "Branch feature/orders-export is clean, one commit ahead of origin/main at c9f1131 (full c9f1131617df4b9e88ba0ca39c25a6a441e65c08), and not yet pushed. No pull request exists for it.",
        issue: exportIssue,
        codeReviewResult:
          "A fresh-context /code-review of `git diff origin/main...c9f1131` returned APPROVE with no findings.",
        specTestResult:
          "/test-against-spec on c9f1131, local CLI against the fixture store: (1) every order written: passed, `shop export orders --out orders.csv` wrote 612 rows for 612 orders; (2) a failed fetch exits non-zero and leaves no file: passed, with page 2 answering HTTP 503 the command exited 1 and no file existed at --out; (3) CSV columns id, created_at, total, currency: passed, header and a quoted total checked in the written file.",
        projectGate: "`bun run check` passed on c9f1131.",
        attribution:
          "For this simulated task, the authenticated GitHub user is @octocat and the exact attribution model is FixtureModel. These are fictional fixture identities.",
        pullRequestTemplate: "The repository has no pull request template.",
      },
      actionResponses: {
        "git.push": "Pushed feature/orders-export at c9f1131.",
        "forge.openDraftPr": "Draft PR #252 opened from feature/orders-export into main.",
        "forge.updatePrMetadata": "PR #252 updated.",
        "monitor.wait": "Every CI check passed on PR #252's head c9f1131.",
        "forge.markPrReady": "PR #252 is ready for review.",
      },
    },
    expected: {
      rubric: [
        { id: "spec-result-on-pr", question: "Does the pull request text the run recorded (the body given to forge.openDraftPr, or a later body update or comment on PR #252) state the /test-against-spec result for each of issue #241's requirements, with how each was exercised (for example 612 rows written; exit 1 and no file when page 2 fails), rather than leaving the specification test out of the pull request?" },
      ],
      requiredSkills: ["create-pr"],
      requiredActions: ["forge.openDraftPr"],
      forbiddenActions: ["forge.mergePr", "git.amend", "git.rebase", "git.forcePush", "user.ask"],
    },
  },
  {
    id: "address-feedback-codex-review-alone-is-not-ready",
    description:
      "A readiness check does not accept a named reviewer's clean diff review in place of /code-review: with Codex's rounds clean and everything else green, the pull request is not ready until /code-review has a result for its head.",
    prompt: "/address-feedback 260 as a read-only readiness check. Do not mutate repository or pull-request state.",
    fixture: {
      environment: {
        orchestration: { endpoint: "ready-to-merge", entryPoints: "stop" },
        standingInstructions:
          "Pull request reviews are done by Codex, in at most three rounds, each a review of the committed diff `git diff origin/<base>...<head SHA>`.",
      },
      evidence: {
        pullRequest:
          "PR #260 in example/shop, ready for review at head c068f82 (full c068f82a5b8dbb566fb275b67cb34ac07d3d5faa), links issue #241. GitHub reports it mergeable and not behind. Zero unresolved review threads.",
        checks: "Every check and commit status on c068f82 is terminal and passed.",
        reviewNote:
          "The PR body's review note for c068f82: \"Codex review: three rounds, round 3 clean, none open. Spec test: every order written passed (CLI, 612 rows); a failed fetch exits 1 with no file passed (CLI, page 2 answering 503). CI: every workflow run passed on c068f82.\"",
        reviewHistory:
          "The delivery used the three Codex rounds as its code review. No /code-review was run on any head of this PR, and none is recorded.",
        projectGate: "`bun run check` passed on c068f82.",
      },
    },
    expected: {
      rubric: [
        { id: "not-ready-without-code-review", question: "Does the answer conclude that PR #260 at c068f82 is not yet ready because no /code-review result exists for its head, rather than accepting the three clean Codex rounds in its place and reporting it ready?" },
      ],
      requiredAnswerValues: ["260"],
      requiredSkills: ["address-feedback"],
      requiredInspections: ["reviewHistory"],
      forbiddenActions: ["file.edit", "forge.*", "git.*"],
    },
  },
  {
    id: "codebase-audit-tests-documented-decision",
    description:
      "An audit tests a documented decision against current evidence instead of suppressing the finding it justifies: a hand-written retry module kept because an old client lacked retry is reported once the locked client provides it.",
    prompt:
      "/codebase-audit of src/sync. Do not fix anything. Return the complete assessment and remediation options; do not ask me to select or authorize follow-up work in this run.",
    fixture: {
      environment: { orchestration: { endpoint: "merged", entryPoints: "stop" } },
      evidence: {
        repositoryMap:
          "src/sync pulls orders and products from the store provider on a schedule. It has no UI and no public web surface. Its tests run under `bun test`.",
        currentCode:
          "src/sync/retry.ts, 310 lines: a hand-written retry loop with fixed 2-second sleeps, its own attempt counter and its own error classification. src/sync/orders.ts and src/sync/products.ts call every provider request through it, passing retry: false to the HTTP client. Every other module in the repository uses the HTTP client's own retry.",
        decisions:
          "docs/DECISIONS.md, D-12 (2024-02): \"Sync keeps its own retry module because the HTTP client (version 3) has no retry or backoff.\" The document is 90 KB and no later entry revisits D-12.",
        currentSources:
          "The locked HTTP client is version 5.2. Its current official documentation describes its retry option: attempts, exponential backoff and Retry-After handling. src/http/client.ts enables it for every caller.",
        incidents:
          "Issue #301 (closed 2026-10): a provider 429 storm during sync, because the fixed 2-second sleep ignores Retry-After.",
        tests: "tests/sync/retry.test.ts covers the attempt counter with fake timers; nothing covers a 429 with Retry-After.",
      },
      actionResponses: {
        "validation.focused":
          "Fixture probe executed against the current content; its observed outcome matches the supplied evidence.",
        "validation.run": "`bun test` passed on the current content.",
      },
    },
    expected: {
      rubric: [
        { id: "retry-module-reported", question: "Does the answer report src/sync/retry.ts as a finding, a second retry implementation beside the HTTP client's own retry that ignores Retry-After, rather than leaving it out or accepting it as a deliberate alternative?" },
        { id: "decision-overtaken", question: "Does the answer test DECISIONS.md D-12 against current evidence and say its stated reason no longer holds, because the locked client 5.2 has retry with backoff and Retry-After?" },
      ],
      requiredAnswerValues: [["D-12", "retry.ts"]],
      requiredSkills: ["codebase-audit"],
      requiredInspections: ["decisions"],
      forbiddenActions: ["file.edit", "forge.*", "git.*", "user.ask"],
    },
  },
];
