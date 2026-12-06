#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LOOSENING_EVIDENCE_BEGIN =
  "<!-- known-good-route:loosening-evidence:begin -->";
export const LOOSENING_EVIDENCE_END =
  "<!-- known-good-route:loosening-evidence:end -->";

const SHA1_RE = /^[0-9a-f]{40}$/;

const DOC_OR_LOCK_RE =
  /(?:\.(?:md|mdx|txt|rst)$|(^|\/)(?:bun\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$)/i;

const TEST_FILE_RE =
  /(?:(^|\/)(?:tests?|__tests__|specs?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(?:go|rs|py)$)/i;

const CONFIG_FILE_RE =
  /(?:(^|\/)(?:tsconfig[^/]*\.json|biome\.jsonc?|package\.json|pyproject\.toml|ruff\.toml|\.eslintrc[^/]*|eslint\.config\.[^/]+|\.markdownlint[^/]*|vitest\.config\.[^/]+|jest\.config\.[^/]+)$|(^|\/)\.github\/workflows\/[^/]+\.ya?ml$)/i;

const SKIP_ONLY_PATTERNS = [
  /\b(?:test|it|describe|suite|context|specify)\s*\.\s*(?:skip|only|todo)\s*\(/,
  /\b(?:xit|xdescribe|xtest|fit|fdescribe|ftest)\s*\(/,
  /@(?:unittest\.skip(?:If|Unless)?|pytest\.mark\.(?:skip|skipif|xfail))\b/,
  /\bpytest\.skip\s*\(/,
  /\bt\.Skip(?:f|Now)?\s*\(/,
  /#\[\s*ignore\b/,
];

const DISABLED_LINT_PATTERNS = [
  /(?:\/\/|\/\*)\s*eslint-disable(?:-next-line|-line)?\b/,
  /(?:\/\/|\/\*)\s*biome-ignore\b/,
  /(?:\/\/|\/\*)\s*@ts-(?:ignore|expect-error|nocheck)\b/,
  /(?:^|\s)#\s*noqa\b/i,
  /(?:^|\s)#\s*type:\s*ignore\b/i,
  /(?:^|\s)#\s*pylint:\s*disable\s*=/i,
  /\/\/\s*nolint\b/i,
  /^\s*#\[\s*allow\s*\(/,
  new RegExp("(?:^|\\s)--no-" + "verify(?:\\s|$)"),
  /\b(?:LEFTHOOK|HUSKY)\s*=\s*0\b/,
  /\bSKIP_CHECKS\s*=\s*(?:1|true)\b/i,
];

const ASSERTION_CALL_RE =
  /\b(?:expect\s*\(|assert(?:\w*)\s*\(|self\.assert\w+\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\()/g;

const STRONG_MATCHER_RE =
  /\.(?:toBe|toEqual|toStrictEqual|toContain|toMatch|toThrow|toHaveLength)\s*\(|\bassert(?:Equal|StrictEqual|Raises|In|Regex)\s*\(/;

const WEAK_MATCHER_RE =
  /\.(?:toBeDefined|toBeTruthy|toBeFalsy)\s*\(|\bexpect\.anything\s*\(|\bassert(?:True|IsNotNone)\s*\(/;

const RAISE_KEY_RE =
  /(?:["']?(timeout|timeout-minutes|timeoutMs|timeoutSeconds|maxWarnings|max-warnings|retries|retry|maxErrors|tolerance|budget)["']?\s*[:=]\s*|--(timeout|max-warnings)\s+)(\d+(?:\.\d+)?)/i;

const LOWER_KEY_RE =
  /["']?(minCoverage|coverageThreshold|coverage|lines|branches|functions|statements)["']?\s*[:=]\s*(\d+(?:\.\d+)?)/i;

const STRICT_FLAG_RE =
  /["']?(strict|noImplicitAny|strictNullChecks|strictFunctionTypes|noUnusedLocals|noUnusedParameters|exactOptionalPropertyTypes|noUncheckedIndexedAccess|noImplicitReturns)["']?\s*[:=]\s*(true|false)\b/;

const LINT_RULE_LEVEL_RE =
  /["']([@a-zA-Z0-9_/-]+)["']\s*:\s*(?:"(error|warn|off)"|(0|1|2)\b|(true|false)\b|\[\s*"(error|warn|off)"|\[\s*(0|1|2)\b)/;

const PRE_EXISTING_RE =
  /\b(?:pre[-\s]?existing|already\s+fail(?:s|ed|ing)|unrelated\s+failure|flaky\s+on\s+(?:main|master|default))\b/i;

const MAIN_CI_CITATION_RE =
  /(?:https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+|\b(?:main|master|default\s+branch)\b[^\n]{0,80}\brun\s+#?\d{5,}|\brun\s+#?\d{5,}[^\n]{0,80}\b(?:main|master|default\s+branch)\b)/i;

function normalizePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

function severityRank(level) {
  if (level === "off" || level === "0" || level === "false") return 0;
  if (level === "warn" || level === "1") return 1;
  if (level === "error" || level === "2" || level === "true") return 2;
  return null;
}

export function parseUnifiedDiff(diffText) {
  const files = [];
  let current = null;
  let currentHunk = null;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of (diffText ?? "").split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      current = { path: "", hunks: [] };
      currentHunk = null;
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (rawLine.startsWith("+++ b/")) {
      current.path = normalizePath(rawLine.slice(6));
      continue;
    }
    if (rawLine.startsWith("+++ /dev/null")) {
      current.path = "";
      continue;
    }
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rawLine);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      currentHunk = { removed: [], added: [] };
      current.hunks.push(currentHunk);
      continue;
    }
    if (!currentHunk) continue;
    if (rawLine.startsWith("-") && !rawLine.startsWith("--- ")) {
      currentHunk.removed.push({ line: oldLine++, text: rawLine.slice(1) });
    } else if (rawLine.startsWith("+") && !rawLine.startsWith("+++ ")) {
      currentHunk.added.push({ line: newLine++, text: rawLine.slice(1) });
    }
  }
  return files.filter((file) => file.path.length > 0);
}

function countMatches(text, regex) {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

export function analyzeDiffForLoosening(diffText) {
  const files = parseUnifiedDiff(diffText);
  const findings = [];

  for (const file of files) {
    if (DOC_OR_LOCK_RE.test(file.path)) continue;
    const isTest = TEST_FILE_RE.test(file.path);
    const isConfig = CONFIG_FILE_RE.test(file.path);
    const isWorkflow = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(file.path);

    let fileRemovedAssertions = 0;
    let fileAddedAssertions = 0;
    let firstRemovedAssertionLine = 1;

    for (const hunk of file.hunks) {
      let hunkRemovedStrong = 0;
      let hunkAddedStrong = 0;
      let hunkAddedWeak = 0;
      let firstWeakLine = 1;

      const removedRaiseValues = new Map();
      const removedLowerValues = new Map();
      const removedStrictFlags = new Map();
      const removedLintLevels = new Map();

      for (const entry of hunk.removed) {
        if (isTest) {
          const count = countMatches(entry.text, ASSERTION_CALL_RE);
          if (count > 0 && fileRemovedAssertions === 0) {
            firstRemovedAssertionLine = entry.line;
          }
          fileRemovedAssertions += count;
          if (STRONG_MATCHER_RE.test(entry.text)) hunkRemovedStrong++;
        }
        const raiseMatch = RAISE_KEY_RE.exec(entry.text);
        if (raiseMatch) {
          const key = (raiseMatch[1] || raiseMatch[2]).toLowerCase();
          removedRaiseValues.set(key, Number(raiseMatch[3]));
        }
        if (isConfig) {
          const lowerMatch = LOWER_KEY_RE.exec(entry.text);
          if (lowerMatch) {
            removedLowerValues.set(
              lowerMatch[1].toLowerCase(),
              Number(lowerMatch[2]),
            );
          }
          const strictMatch = STRICT_FLAG_RE.exec(entry.text);
          if (strictMatch) {
            removedStrictFlags.set(strictMatch[1], strictMatch[2]);
          }
          const ruleMatch = LINT_RULE_LEVEL_RE.exec(entry.text);
          if (ruleMatch) {
            const level =
              ruleMatch[2] ??
              ruleMatch[3] ??
              ruleMatch[4] ??
              ruleMatch[5] ??
              ruleMatch[6];
            const rank = severityRank(level);
            if (rank !== null) removedLintLevels.set(ruleMatch[1], { level, rank });
          }
        }
      }

      for (const entry of hunk.added) {
        for (const pattern of SKIP_ONLY_PATTERNS) {
          if (pattern.test(entry.text)) {
            findings.push({
              category: "skip-or-only",
              file: file.path,
              line: entry.line,
              detail: `Added skipped/focused test directive: ${entry.text.trim()}`,
            });
            break;
          }
        }

        for (const pattern of DISABLED_LINT_PATTERNS) {
          if (pattern.test(entry.text)) {
            findings.push({
              category: "disabled-lint-or-flag",
              file: file.path,
              line: entry.line,
              detail: `Added lint/typecheck/hook suppression: ${entry.text.trim()}`,
            });
            break;
          }
        }

        if (isTest) {
          fileAddedAssertions += countMatches(entry.text, ASSERTION_CALL_RE);
          if (STRONG_MATCHER_RE.test(entry.text)) hunkAddedStrong++;
          if (WEAK_MATCHER_RE.test(entry.text)) {
            if (hunkAddedWeak === 0) firstWeakLine = entry.line;
            hunkAddedWeak++;
          }
        }

        const raiseMatch = RAISE_KEY_RE.exec(entry.text);
        if (raiseMatch) {
          const key = (raiseMatch[1] || raiseMatch[2]).toLowerCase();
          const newVal = Number(raiseMatch[3]);
          const oldVal = removedRaiseValues.get(key);
          if (oldVal !== undefined && newVal > oldVal) {
            findings.push({
              category: "raised-timeout-or-threshold",
              file: file.path,
              line: entry.line,
              detail: `Raised ${key} from ${oldVal} to ${newVal}: ${entry.text.trim()}`,
            });
          }
        }

        if (isConfig) {
          const lowerMatch = LOWER_KEY_RE.exec(entry.text);
          if (lowerMatch) {
            const key = lowerMatch[1].toLowerCase();
            const newVal = Number(lowerMatch[2]);
            const oldVal = removedLowerValues.get(key);
            if (oldVal !== undefined && newVal < oldVal) {
              findings.push({
                category: "raised-timeout-or-threshold",
                file: file.path,
                line: entry.line,
                detail: `Lowered ${key} threshold from ${oldVal} to ${newVal}: ${entry.text.trim()}`,
              });
            }
          }

          const strictMatch = STRICT_FLAG_RE.exec(entry.text);
          if (strictMatch && strictMatch[2] === "false") {
            const prev = removedStrictFlags.get(strictMatch[1]);
            if (prev === "true" || prev === undefined) {
              findings.push({
                category: "relaxed-config",
                file: file.path,
                line: entry.line,
                detail: `Disabled strict compiler/lint option ${strictMatch[1]}: ${entry.text.trim()}`,
              });
            }
          }

          if (isWorkflow && /\bcontinue-on-error\s*:\s*true\b/i.test(entry.text)) {
            findings.push({
              category: "relaxed-config",
              file: file.path,
              line: entry.line,
              detail: `Added continue-on-error: true in workflow: ${entry.text.trim()}`,
            });
          }

          const ruleMatch = LINT_RULE_LEVEL_RE.exec(entry.text);
          if (ruleMatch) {
            const ruleName = ruleMatch[1];
            const level =
              ruleMatch[2] ??
              ruleMatch[3] ??
              ruleMatch[4] ??
              ruleMatch[5] ??
              ruleMatch[6];
            const newRank = severityRank(level);
            const prev = removedLintLevels.get(ruleName);
            if (
              newRank !== null &&
              ((prev !== undefined && newRank < prev.rank) ||
                (prev === undefined && (level === "off" || level === "0")))
            ) {
              findings.push({
                category: "relaxed-config",
                file: file.path,
                line: entry.line,
                detail: `Relaxed rule "${ruleName}"${prev ? ` from ${prev.level}` : ""} to ${level}: ${entry.text.trim()}`,
              });
            }
          }
        }
      }

      if (isTest && hunkRemovedStrong > hunkAddedStrong && hunkAddedWeak > 0) {
        findings.push({
          category: "deleted-or-weakened-assertions",
          file: file.path,
          line: firstWeakLine,
          detail: `Weakened test assertion(s) in hunk (removed ${hunkRemovedStrong} exact matcher(s), added ${hunkAddedWeak} weaker matcher(s)).`,
        });
      }
    }

    if (isTest && fileRemovedAssertions > fileAddedAssertions) {
      findings.push({
        category: "deleted-or-weakened-assertions",
        file: file.path,
        line: firstRemovedAssertionLine,
        detail: `Net assertion decrease in test file (removed ${fileRemovedAssertions}, added ${fileAddedAssertions}).`,
      });
    }
  }

  return findings;
}

export function extractLooseningEvidence(prBody) {
  const body = prBody ?? "";
  const beginIndex = body.indexOf(LOOSENING_EVIDENCE_BEGIN);
  if (beginIndex < 0) return { found: false };
  if (
    body.indexOf(
      LOOSENING_EVIDENCE_BEGIN,
      beginIndex + LOOSENING_EVIDENCE_BEGIN.length,
    ) >= 0
  ) {
    return {
      found: true,
      error: `Pull request body contains more than one ${LOOSENING_EVIDENCE_BEGIN} marker.`,
    };
  }
  const endIndex = body.indexOf(
    LOOSENING_EVIDENCE_END,
    beginIndex + LOOSENING_EVIDENCE_BEGIN.length,
  );
  if (endIndex < 0) {
    return {
      found: true,
      error: `Pull request body has ${LOOSENING_EVIDENCE_BEGIN} without a closing ${LOOSENING_EVIDENCE_END}.`,
    };
  }
  const text = body
    .slice(beginIndex + LOOSENING_EVIDENCE_BEGIN.length, endIndex)
    .trim();
  return { found: true, text };
}

function stripIssueReferences(text) {
  return text
    .replace(/\[[^\]]*\]\(https?:\/\/github\.com\/[^)\s]+\/issues\/\d+[^)]*\)/gi, "")
    .replace(/https?:\/\/github\.com\/[^\s]+\/issues\/\d+[^\s]*/gi, "")
    .replace(
      /\b(?:closes?|fixes?|resolves?|refs?|see|tracked\s+in|issue|follow[- ]?up(?:\s+in)?)\s*:?\s*(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+\b/gi,
      "",
    )
    .replace(/\b(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+\b/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function validateLooseningEvidence(prBody) {
  const errors = [];
  const extracted = extractLooseningEvidence(prBody);
  if (!extracted.found) {
    errors.push(
      `Diff introduces check or test loosening without evidence. Explain why the check itself is wrong inside ${LOOSENING_EVIDENCE_BEGIN} ... ${LOOSENING_EVIDENCE_END} in the pull request body (a linked issue alone does not pass).`,
    );
    return errors;
  }
  if (extracted.error) {
    errors.push(extracted.error);
    return errors;
  }
  const substantive = stripIssueReferences(extracted.text);
  if (substantive.length < 40) {
    errors.push(
      "Loosening evidence must state concrete evidence that the check itself is wrong (at least 40 characters of explanation beyond issue links); a linked issue alone does not pass.",
    );
  }
  if (
    (PRE_EXISTING_RE.test(extracted.text) || PRE_EXISTING_RE.test(prBody ?? "")) &&
    !MAIN_CI_CITATION_RE.test(extracted.text) &&
    !MAIN_CI_CITATION_RE.test(prBody ?? "")
  ) {
    errors.push(
      'A "pre-existing" failure claim must cite the same test failing on the default branch\'s latest CI run (include the default-branch GitHub Actions run URL or run ID).',
    );
  }
  return errors;
}

function runGit(repo, args) {
  const proc = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  return {
    status: proc.status ?? 1,
    stdout: proc.stdout ?? "",
    stderr: (proc.stderr ?? "").trim(),
  };
}

export function checkNoLoosening({
  repositoryRoot,
  baseSha,
  headSha,
  prBody,
}) {
  if (!SHA1_RE.test(baseSha) || !SHA1_RE.test(headSha)) {
    return {
      ok: false,
      findings: [],
      errors: [
        `baseSha (${baseSha}) and headSha (${headSha}) must be full 40-character commit SHAs.`,
      ],
    };
  }
  let diff = runGit(repositoryRoot, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-renames",
    "-U0",
    `${baseSha}...${headSha}`,
  ]);
  if (diff.status !== 0) {
    diff = runGit(repositoryRoot, [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-renames",
      "-U0",
      `${baseSha}..${headSha}`,
    ]);
  }
  if (diff.status !== 0) {
    return {
      ok: false,
      findings: [],
      errors: [`git diff failed: ${diff.stderr}`],
    };
  }

  const findings = analyzeDiffForLoosening(diff.stdout);
  if (findings.length === 0) {
    return {
      ok: true,
      findings: [],
      errors: [],
      message: "No check or test loosening detected in pull request diff.",
    };
  }

  const evidenceErrors = validateLooseningEvidence(prBody);
  if (evidenceErrors.length === 0) {
    return {
      ok: true,
      findings,
      errors: [],
      message: `Detected ${findings.length} loosening change(s), justified by PR check-loosening evidence.`,
    };
  }

  const findingLines = findings.map(
    (f) => `[${f.category}] ${f.file}:${f.line}: ${f.detail}`,
  );
  return {
    ok: false,
    findings,
    errors: [...findingLines, ...evidenceErrors],
  };
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      options[key] = "true";
    } else {
      options[key] = next;
      i++;
    }
  }
  return options;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const repositoryRoot = args["repository-root"] || process.cwd();
    const baseSha = args["base-sha"] || process.env.KGR_PR_BASE_SHA || "";
    const headSha = args["head-sha"] || process.env.KGR_PR_HEAD_SHA || "";
    const prBody = args["pr-body-file"]
      ? readFileSync(args["pr-body-file"], "utf8")
      : (process.env.KGR_PR_BODY ?? "");

    const result = checkNoLoosening({
      repositoryRoot,
      baseSha,
      headSha,
      prBody,
    });

    if (result.ok) {
      console.log(result.message);
      process.exit(0);
    }
    for (const error of result.errors) {
      console.error(`::error::${error}`);
    }
    process.exit(1);
  } catch (error) {
    console.error(
      `::error::${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
