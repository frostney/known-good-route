#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import {
  extractMarkedBlock,
  normalizePath,
  parseArgs,
  readPrInputs,
  reportResult,
  requireFullShas,
  runGit,
} from "../shared/pr-check-helpers.mjs";

export const LOOSENING_EVIDENCE_BEGIN =
  "<!-- known-good-route:loosening-evidence:begin -->";
export const LOOSENING_EVIDENCE_END =
  "<!-- known-good-route:loosening-evidence:end -->";

const ALLOWED_FLAGS = new Set([
  "repository-root",
  "base-sha",
  "head-sha",
  "pr-body-file",
  "repo",
]);

const DOC_OR_LOCK_RE =
  /(?:\.(?:md|mdx|txt|rst)$|(^|\/)(?:bun\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$)/i;

const TEST_FILE_RE =
  /(?:(^|\/)(?:tests?|__tests__|specs?|cypress)\/|\.(?:test|spec|cy)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(?:go|rs|py)$)/i;

const WORKFLOW_FILE_RE = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;

const LINT_CONFIG_FILE_RE =
  /(?:(^|\/)(?:biome\.jsonc?|pyproject\.toml|ruff\.toml|\.eslintrc[^/]*|eslint\.config\.[^/]+|\.markdownlint[^/]*)$)/i;

const BASE_CONFIG_FILE_RE =
  /(?:(^|\/)(?:tsconfig[^/]*\.json|package\.json|vitest\.config\.[^/]+|jest\.config\.[^/]+|playwright\.config\.[^/]+|\.coveragerc|setup\.cfg|tox\.ini|pytest\.ini)$)/i;

const SKIP_ONLY_PATTERNS = [
  /\b(?:test|it|describe|suite|context|specify)(?:\.\w+)*\s*\.\s*(?:skip|only|todo|fixme|failing)(?:If)?\s*\(/,
  /@?unittest\.skip(?:If|Unless)?\b/,
  /@?pytest\.mark\.(?:skip|skipif|xfail)\b/,
  /\bpytest\.skip\s*\(/,
  /\bt\.Skip(?:f|Now)?\s*\(/,
  /#\[\s*ignore\b/,
];

// Restricted to test files and non-method/non-declaration calls so model.fit() or function fit() do not match.
const TEST_ONLY_SKIP_PREFIX_RE =
  /(?<!\.)(?<!\bfunction\s)(?<!\bdef\s)\b(?:xit|xdescribe|xtest|fit|fdescribe|ftest)\s*\(/;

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
  /\b(?:expect\s*\(|assert(?:_eq|_ne)?!\s*\(|assert(?:\w*)\s*\(|assert\s+(?!=)|self\.assert\w+\s*\(|(?:assert|require)\.\w+\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\()/g;

const STRONG_MATCHER_RE =
  /\.(?:toBe|toEqual|toStrictEqual|toContain|toMatch|toThrow|toHaveLength)\s*\(|\bassert(?:Equal|StrictEqual|Raises|In|Regex)\s*\(/;

const WEAK_MATCHER_RE =
  /\.(?:toBeDefined|toBeTruthy|toBeFalsy)\s*\(|\bexpect\.anything\s*\(|\bassert(?:True|IsNotNone)\s*\(/;

const RAISE_KEY_RE =
  /(?:["']?([A-Za-z0-9_-]*(?:timeout|retries|retry|maxWarnings|max_warnings|max-warnings|maxErrors|max_errors|tolerance|budget)[A-Za-z0-9_-]*)["']?\s*[:=]\s*|--(timeout|max-warnings)\s+)(\d[\d_]*(?:\.\d+)?)/i;

const SET_TIMEOUT_CALL_RE =
  /\b(?:(?:jest|vi|vitest|mocha|this)\.)?setTimeout\s*\(\s*(\d[\d_]*(?:\.\d+)?)/i;

const LOWER_KEY_RE =
  /(?:["']?\b(minCoverage|coverageThreshold|coverage|lines|branches|functions|statements|fail_under)\b["']?\s*[:=]\s*|--(cov-fail-under)(?:=|\s+))(\d[\d_]*(?:\.\d+)?)/i;

const STRICT_FLAG_RE =
  /["']?\b(strict|alwaysStrict|noImplicitAny|strictNullChecks|strictFunctionTypes|strictBindCallApply|strictPropertyInitialization|noUnusedLocals|noUnusedParameters|exactOptionalPropertyTypes|noUncheckedIndexedAccess|noImplicitReturns)\b["']?\s*[:=]\s*(true|false)\b/;

const RELAX_TRUE_FLAG_RE =
  /["']?\b(skipLibCheck|skipDefaultLibCheck|allowUnreachableCode|allowUnusedLabels|suppressImplicitAnyIndexErrors)\b["']?\s*[:=]\s*(true|false)\b/;

const LINT_RULE_LEVEL_RE =
  /(?:["']([@a-zA-Z0-9_/-]+)["']|^\s*([@a-zA-Z0-9_/-]+))\s*:\s*(?:["'](error|warn|off)["']|(error|warn|off|0|1|2)(?:\s*(?:,|$|#))|\[\s*["'](error|warn|off)["']|\[\s*(0|1|2)\b)/;

const LINT_BOOL_DISABLE_RE =
  /(?:["'](MD\d{3}|recommended)["']|^\s*(MD\d{3}|recommended))\s*:\s*(true|false)\b/;

const WORKFLOW_CONTINUE_ON_ERROR_RE = new RegExp(
  "\\bcontinue-on-error\\s*:\\s*(?:" + "true|\\$\\{\\{\\s*" + "true\\s*\\}\\})",
  "i",
);

const WORKFLOW_IF_FALSE_RE = new RegExp(
  "^\\s*(?:-\\s*)?if\\s*:\\s*(?:" + "false|\\$\\{\\{\\s*" + "false\\s*\\}\\})\\s*(?:#.*)?$",
  "i",
);

const WORKFLOW_OR_TRUE_RE = new RegExp(
  "(?:\\|\\||;)\\s*" + "true(?:\\s|$|#|;)",
);

const WORKFLOW_CHECK_TOKENS_RE =
  /\b(?:test|tests|lint|typecheck|check|vitest|jest|pytest|ruff|eslint|biome|tsc|actionlint|markdownlint|cargo\s+(?:test|clippy)|go\s+test|golangci-lint|mypy|flake8|verify)\b/gi;

const WORKFLOW_CHECK_ACTION_RE =
  /(?:^|[/._-])(?:check|lint|test|tests|typecheck|verify)(?:$|[/._@-])/i;

const PRE_EXISTING_RE =
  /\b(?:pre[-\s]?existing|already\s+fail(?:s|ed|ing)|unrelated\s+failure|flaky\s+on\s+(?:main|master|default))\b/i;

const ANY_ACTIONS_RUN_URL_RE =
  /https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/\d+/gi;

const MAIN_RUN_ID_TEXT_RE =
  /(?:\b(?:main|master|default\s+branch)\b[^\n]{0,80}\brun\s+#?\d{5,}|\brun\s+#?\d{5,}[^\n]{0,80}\b(?:main|master|default\s+branch)\b)/i;

function parseNumericLiteral(raw) {
  return Number(raw.replaceAll("_", ""));
}

function severityRank(level) {
  if (level === "off" || level === "0") return 0;
  if (level === "warn" || level === "1") return 1;
  if (level === "error" || level === "2") return 2;
  return null;
}

function unquoteGitPath(raw) {
  const withoutTab = raw.replace(/\t.*$/, "");
  if (!withoutTab.startsWith('"') || !withoutTab.endsWith('"')) {
    return withoutTab;
  }
  const inner = withoutTab.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "\\" && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next >= "0" && next <= "7") {
        const oct = inner.slice(i + 1, i + 4);
        if (/^[0-7]{3}$/.test(oct)) {
          bytes.push(parseInt(oct, 8));
          i += 3;
          continue;
        }
      }
      const escapes = {
        a: 7,
        b: 8,
        t: 9,
        n: 10,
        v: 11,
        f: 12,
        r: 13,
        '"': 34,
        "\\": 92,
      };
      if (next in escapes) {
        bytes.push(escapes[next]);
        i++;
        continue;
      }
    }
    for (const byte of Buffer.from(inner[i], "utf8")) {
      bytes.push(byte);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function parseHeaderPath(rawHeader, prefix) {
  const unquoted = unquoteGitPath(rawHeader);
  if (unquoted === "/dev/null") return null;
  const stripped = unquoted.startsWith(prefix)
    ? unquoted.slice(prefix.length)
    : unquoted;
  return normalizePath(stripped);
}

export function parseUnifiedDiff(diffText) {
  const files = [];
  let current = null;
  let currentHunk = null;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of (diffText ?? "").split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      current = { path: "", oldPath: "", isDeleted: false, hunks: [] };
      currentHunk = null;
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (!currentHunk && rawLine.startsWith("--- ")) {
      const parsed = parseHeaderPath(rawLine.slice(4), "a/");
      if (parsed) current.oldPath = parsed;
      continue;
    }
    if (!currentHunk && rawLine.startsWith("+++ ")) {
      const parsed = parseHeaderPath(rawLine.slice(4), "b/");
      if (parsed === null) {
        current.isDeleted = true;
        current.path = current.oldPath;
      } else {
        current.path = parsed;
      }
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
    if (rawLine.startsWith("-")) {
      currentHunk.removed.push({ line: oldLine++, text: rawLine.slice(1) });
    } else if (rawLine.startsWith("+")) {
      currentHunk.added.push({ line: newLine++, text: rawLine.slice(1) });
    }
  }
  return files.filter((file) => file.path.length > 0);
}

function countMatches(text, regex) {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

function extractRaiseEntry(text) {
  const raiseMatch = RAISE_KEY_RE.exec(text);
  if (raiseMatch) {
    const key = (raiseMatch[1] || raiseMatch[2]).toLowerCase();
    return { key, value: parseNumericLiteral(raiseMatch[3]) };
  }
  const setTimeoutMatch = SET_TIMEOUT_CALL_RE.exec(text);
  if (setTimeoutMatch) {
    return { key: "settimeout", value: parseNumericLiteral(setTimeoutMatch[1]) };
  }
  return null;
}

function extractLintRule(text) {
  const ruleMatch = LINT_RULE_LEVEL_RE.exec(text);
  if (!ruleMatch) return null;
  const ruleName = ruleMatch[1] ?? ruleMatch[2];
  const level =
    ruleMatch[3] ?? ruleMatch[4] ?? ruleMatch[5] ?? ruleMatch[6];
  const rank = severityRank(level);
  if (rank === null) return null;
  return { ruleName, level, rank };
}

function normalizeActionTarget(usesValue) {
  return usesValue.trim().replace(/^["']|["']$/g, "").replace(/@[^@\s]+$/, "");
}

function extractCheckTokens(command) {
  const matches = command.match(WORKFLOW_CHECK_TOKENS_RE);
  if (!matches) return [];
  return [...new Set(matches.map((t) => t.toLowerCase().replace(/\s+/g, " ")))];
}

function matchSkipDirective(text, isTest) {
  for (const pattern of SKIP_ONLY_PATTERNS) {
    const match = pattern.exec(text);
    if (match) return match[0].trim().toLowerCase();
  }
  if (isTest) {
    const match = TEST_ONLY_SKIP_PREFIX_RE.exec(text);
    if (match) return match[0].trim().toLowerCase();
  }
  return null;
}

function matchDisabledLintDirective(text) {
  for (const pattern of DISABLED_LINT_PATTERNS) {
    const match = pattern.exec(text);
    if (match) return match[0].trim().toLowerCase();
  }
  return null;
}

function addToMultiset(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function consumeFromMultiset(map, key) {
  const count = map.get(key) ?? 0;
  if (count <= 0) return false;
  if (count === 1) map.delete(key);
  else map.set(key, count - 1);
  return true;
}

function collectWorkflowRunCommands(entries) {
  const commands = [];
  let blockIndent = null;
  for (const entry of entries) {
    if (blockIndent !== null) {
      if (entry.text.trim() === "") continue;
      const indent = entry.text.match(/^(\s*)/)[1].length;
      if (indent > blockIndent) {
        commands.push({ line: entry.line, text: entry.text.trim() });
        continue;
      }
      blockIndent = null;
    }
    const runMatch = /^(\s*(?:-\s*)?)run:\s*(.*)$/.exec(entry.text);
    if (runMatch) {
      const rhs = runMatch[2].trim();
      if (/^[|>][+-]?$/.test(rhs)) {
        blockIndent = runMatch[1].length;
      } else if (rhs.length > 0) {
        commands.push({ line: entry.line, text: rhs });
      }
      continue;
    }
    // Under -U0 diffs, a deleted or edited line inside a multi-line run: block
    // arrives without its run: | header. Treat non-blank, non-comment, non-YAML-key
    // lines as command body lines for check-token comparison.
    const trimmed = entry.text.trim();
    if (
      trimmed.length > 0 &&
      !trimmed.startsWith("#") &&
      !/^(?:-\s+)?[A-Za-z0-9_.-]+\s*:/.test(trimmed)
    ) {
      commands.push({ line: entry.line, text: trimmed });
    }
  }
  return commands;
}

export function analyzeDiffForLoosening(diffText) {
  const files = parseUnifiedDiff(diffText);
  const findings = [];

  let totalRemovedAssertions = 0;
  let totalAddedAssertions = 0;
  let firstRemovedAssertion = null;

  for (const file of files) {
    if (DOC_OR_LOCK_RE.test(file.path)) continue;
    const isTest = TEST_FILE_RE.test(file.path);
    const isLintConfig = LINT_CONFIG_FILE_RE.test(file.path);
    const isWorkflow = WORKFLOW_FILE_RE.test(file.path);
    const isConfig =
      isLintConfig || isWorkflow || BASE_CONFIG_FILE_RE.test(file.path);
    const scanThresholds = isTest || isConfig;

    const fileRemovedStrictTrue = new Map();
    const fileAddedStrictFlags = new Set();

    const removedWorkflowCommands = [];
    const addedWorkflowTokens = new Set();
    const removedWorkflowUses = [];
    const addedWorkflowUsesTargets = new Set();

    for (const hunk of file.hunks) {
      let hunkRemovedStrong = 0;
      let hunkAddedStrong = 0;
      let hunkAddedWeak = 0;
      let firstWeakLine = 1;

      const removedRaiseValues = new Map();
      const removedLowerValues = new Map();
      const removedStrictFlags = new Map();
      const removedRelaxTrueFlags = new Map();
      const removedLintLevels = new Map();
      const removedLintBools = new Map();
      const removedSkipDirectives = new Map();
      const removedLintDirectives = new Map();

      if (isWorkflow) {
        for (const cmd of collectWorkflowRunCommands(hunk.removed)) {
          const tokens = extractCheckTokens(cmd.text);
          if (tokens.length > 0) {
            removedWorkflowCommands.push({ ...cmd, tokens });
          }
        }
        for (const cmd of collectWorkflowRunCommands(hunk.added)) {
          for (const token of extractCheckTokens(cmd.text)) {
            addedWorkflowTokens.add(token);
          }
        }
      }

      for (const entry of hunk.removed) {
        const removedSkip = matchSkipDirective(entry.text, isTest);
        if (removedSkip) addToMultiset(removedSkipDirectives, removedSkip);
        const removedLint = matchDisabledLintDirective(entry.text);
        if (removedLint) addToMultiset(removedLintDirectives, removedLint);

        if (isTest) {
          const count = countMatches(entry.text, ASSERTION_CALL_RE);
          if (count > 0 && !firstRemovedAssertion) {
            firstRemovedAssertion = { file: file.path, line: entry.line };
          }
          totalRemovedAssertions += count;
          if (STRONG_MATCHER_RE.test(entry.text)) hunkRemovedStrong++;
        }

        if (scanThresholds) {
          const raiseEntry = extractRaiseEntry(entry.text);
          if (raiseEntry) {
            removedRaiseValues.set(raiseEntry.key, raiseEntry.value);
          }
        }

        if (isConfig) {
          const lowerMatch = LOWER_KEY_RE.exec(entry.text);
          if (lowerMatch) {
            const key = (lowerMatch[1] || lowerMatch[2]).toLowerCase();
            removedLowerValues.set(key, parseNumericLiteral(lowerMatch[3]));
          }
          const strictMatch = STRICT_FLAG_RE.exec(entry.text);
          if (strictMatch) {
            removedStrictFlags.set(strictMatch[1], strictMatch[2]);
            if (
              strictMatch[2] === "true" &&
              !fileRemovedStrictTrue.has(strictMatch[1])
            ) {
              fileRemovedStrictTrue.set(strictMatch[1], {
                line: entry.line,
                text: entry.text.trim(),
              });
            }
          }
          const relaxTrueMatch = RELAX_TRUE_FLAG_RE.exec(entry.text);
          if (relaxTrueMatch) {
            removedRelaxTrueFlags.set(relaxTrueMatch[1], relaxTrueMatch[2]);
          }
        }

        if (isLintConfig) {
          const rule = extractLintRule(entry.text);
          if (rule) {
            removedLintLevels.set(rule.ruleName, {
              level: rule.level,
              rank: rule.rank,
            });
          }
          const boolMatch = LINT_BOOL_DISABLE_RE.exec(entry.text);
          if (boolMatch) {
            removedLintBools.set(boolMatch[1] ?? boolMatch[2], boolMatch[3]);
          }
        }

        if (isWorkflow) {
          const usesMatch = /^\s*(?:-\s*)?uses:\s*(.+)$/.exec(entry.text);
          if (usesMatch && WORKFLOW_CHECK_ACTION_RE.test(usesMatch[1])) {
            removedWorkflowUses.push({
              line: entry.line,
              target: normalizeActionTarget(usesMatch[1]),
              text: entry.text.trim(),
            });
          }
        }
      }

      for (const entry of hunk.added) {
        const addedSkip = matchSkipDirective(entry.text, isTest);
        if (addedSkip && !consumeFromMultiset(removedSkipDirectives, addedSkip)) {
          findings.push({
            category: "skip-or-only",
            file: file.path,
            line: entry.line,
            detail: `Added skipped/focused test directive: ${entry.text.trim()}`,
          });
        }

        const addedLint = matchDisabledLintDirective(entry.text);
        if (addedLint && !consumeFromMultiset(removedLintDirectives, addedLint)) {
          findings.push({
            category: "disabled-lint-or-flag",
            file: file.path,
            line: entry.line,
            detail: `Added lint/typecheck/hook suppression: ${entry.text.trim()}`,
          });
        }

        if (isTest) {
          totalAddedAssertions += countMatches(entry.text, ASSERTION_CALL_RE);
          if (STRONG_MATCHER_RE.test(entry.text)) hunkAddedStrong++;
          if (WEAK_MATCHER_RE.test(entry.text)) {
            if (hunkAddedWeak === 0) firstWeakLine = entry.line;
            hunkAddedWeak++;
          }
        }

        if (scanThresholds) {
          const raiseEntry = extractRaiseEntry(entry.text);
          if (raiseEntry) {
            const oldVal = removedRaiseValues.get(raiseEntry.key);
            if (oldVal !== undefined && raiseEntry.value > oldVal) {
              findings.push({
                category: "raised-timeout-or-threshold",
                file: file.path,
                line: entry.line,
                detail: `Raised ${raiseEntry.key} from ${oldVal} to ${raiseEntry.value}: ${entry.text.trim()}`,
              });
            }
          }
        }

        if (isConfig) {
          const lowerMatch = LOWER_KEY_RE.exec(entry.text);
          if (lowerMatch) {
            const key = (lowerMatch[1] || lowerMatch[2]).toLowerCase();
            const newVal = parseNumericLiteral(lowerMatch[3]);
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
          if (strictMatch) {
            fileAddedStrictFlags.add(strictMatch[1]);
            if (strictMatch[2] === "false") {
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
          }

          const relaxTrueMatch = RELAX_TRUE_FLAG_RE.exec(entry.text);
          if (relaxTrueMatch && relaxTrueMatch[2] === "true") {
            const prev = removedRelaxTrueFlags.get(relaxTrueMatch[1]);
            if (prev === "false" || prev === undefined) {
              findings.push({
                category: "relaxed-config",
                file: file.path,
                line: entry.line,
                detail: `Enabled check-skipping option ${relaxTrueMatch[1]}: ${entry.text.trim()}`,
              });
            }
          }
        }

        if (isLintConfig) {
          const rule = extractLintRule(entry.text);
          if (rule) {
            const prev = removedLintLevels.get(rule.ruleName);
            if (
              (prev !== undefined && rule.rank < prev.rank) ||
              (prev === undefined && (rule.level === "off" || rule.level === "0"))
            ) {
              findings.push({
                category: "relaxed-config",
                file: file.path,
                line: entry.line,
                detail: `Relaxed rule "${rule.ruleName}"${prev ? ` from ${prev.level}` : ""} to ${rule.level}: ${entry.text.trim()}`,
              });
            }
          }
          const boolMatch = LINT_BOOL_DISABLE_RE.exec(entry.text);
          if (boolMatch && boolMatch[3] === "false") {
            const key = boolMatch[1] ?? boolMatch[2];
            const prev = removedLintBools.get(key);
            if (prev === "true" || prev === undefined) {
              findings.push({
                category: "relaxed-config",
                file: file.path,
                line: entry.line,
                detail: `Disabled lint option "${key}": ${entry.text.trim()}`,
              });
            }
          }
        }

        if (isWorkflow) {
          if (WORKFLOW_CONTINUE_ON_ERROR_RE.test(entry.text)) {
            findings.push({
              category: "relaxed-config",
              file: file.path,
              line: entry.line,
              detail: `Added continue-on-error: true in workflow: ${entry.text.trim()}`,
            });
          }
          if (WORKFLOW_IF_FALSE_RE.test(entry.text)) {
            findings.push({
              category: "relaxed-config",
              file: file.path,
              line: entry.line,
              detail: `Disabled workflow job or step with if: false: ${entry.text.trim()}`,
            });
          }
          if (WORKFLOW_OR_TRUE_RE.test(entry.text)) {
            findings.push({
              category: "relaxed-config",
              file: file.path,
              line: entry.line,
              detail: `Masked command failure in workflow: ${entry.text.trim()}`,
            });
          }
          const usesMatch = /^\s*(?:-\s*)?uses:\s*(.+)$/.exec(entry.text);
          if (usesMatch) {
            addedWorkflowUsesTargets.add(normalizeActionTarget(usesMatch[1]));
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

    if (isConfig) {
      for (const [flagName, info] of fileRemovedStrictTrue) {
        if (!fileAddedStrictFlags.has(flagName)) {
          findings.push({
            category: "relaxed-config",
            file: file.path,
            line: info.line,
            detail: `Removed strict compiler/lint option ${flagName}: ${info.text}`,
          });
        }
      }
    }

    if (isWorkflow) {
      for (const cmd of removedWorkflowCommands) {
        const stillCovered = cmd.tokens.every((t) => addedWorkflowTokens.has(t));
        if (!stillCovered) {
          findings.push({
            category: "relaxed-config",
            file: file.path,
            line: cmd.line,
            detail: `Removed CI check step: ${cmd.text}`,
          });
        }
      }
      for (const step of removedWorkflowUses) {
        if (!addedWorkflowUsesTargets.has(step.target)) {
          findings.push({
            category: "relaxed-config",
            file: file.path,
            line: step.line,
            detail: `Removed CI check action/workflow: ${step.text}`,
          });
        }
      }
    }
  }

  if (totalRemovedAssertions > totalAddedAssertions && firstRemovedAssertion) {
    findings.push({
      category: "deleted-or-weakened-assertions",
      file: firstRemovedAssertion.file,
      line: firstRemovedAssertion.line,
      detail: `Net assertion decrease across test files (removed ${totalRemovedAssertions}, added ${totalAddedAssertions}).`,
    });
  }

  return findings;
}

export function extractLooseningEvidence(prBody) {
  return extractMarkedBlock(
    prBody,
    LOOSENING_EVIDENCE_BEGIN,
    LOOSENING_EVIDENCE_END,
  );
}

function stripNonEvidenceReferences(text) {
  return text
    .replace(/\[[^\]]*\]\(https?:\/\/[^)\s]+\)/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(
      /\b(?:closes?|fixes?|resolves?|refs?|see|tracked\s+in|issue|pr|pull\s+request|follow[- ]?up(?:\s+in)?)\s*:?\s*(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+\b/gi,
      "",
    )
    .replace(/\b(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+\b/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function hasValidMainCiCitation(evidenceText, repository) {
  const urlMatches = [...evidenceText.matchAll(ANY_ACTIONS_RUN_URL_RE)];
  if (urlMatches.length > 0) {
    if (!repository) return true;
    const expected = repository.trim().toLowerCase();
    return urlMatches.some((m) => m[1].toLowerCase() === expected);
  }
  return MAIN_RUN_ID_TEXT_RE.test(evidenceText);
}

export function validateLooseningEvidence(prBody, { repository = "" } = {}) {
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
  const substantive = stripNonEvidenceReferences(extracted.text);
  if (substantive.length < 40) {
    errors.push(
      "Loosening evidence must state concrete evidence that the check itself is wrong (at least 40 characters of explanation beyond links and issue references); a linked issue alone does not pass.",
    );
  }
  if (
    PRE_EXISTING_RE.test(extracted.text) &&
    !hasValidMainCiCitation(extracted.text, repository)
  ) {
    const repoHint = repository ? ` for ${repository}` : "";
    errors.push(
      `A "pre-existing" failure claim must cite the same test failing on the default branch's latest CI run (include a GitHub Actions run URL${repoHint} or default-branch run ID).`,
    );
  }
  return errors;
}

export function checkNoLoosening({
  repositoryRoot,
  baseSha,
  headSha,
  prBody,
  repository = "",
}) {
  const shaError = requireFullShas(baseSha, headSha);
  if (shaError) {
    return { ok: false, findings: [], errors: [shaError] };
  }
  const diff = runGit(repositoryRoot, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--text",
    "--no-color",
    "--no-renames",
    "-U0",
    `${baseSha}...${headSha}`,
  ]);
  if (diff.status !== 0) {
    return {
      ok: false,
      findings: [],
      errors: [
        `git diff ${baseSha}...${headSha} failed (ensure full history with fetch-depth: 0 so a merge base exists): ${diff.stderr}`,
      ],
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

  const evidenceErrors = validateLooseningEvidence(prBody, { repository });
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

function usageText() {
  return [
    "Usage: check-no-loosening.mjs [--repository-root DIR] [--base-sha SHA] [--head-sha SHA] [--pr-body-file FILE] [--repo OWNER/REPO]",
    "",
    "Environment fallbacks: KGR_PR_BASE_SHA, KGR_PR_HEAD_SHA, KGR_PR_BODY, GITHUB_REPOSITORY.",
  ].join("\n");
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2), ALLOWED_FLAGS);
    if (args.help === "true") {
      console.log(usageText());
      process.exit(0);
    }
    const { repositoryRoot, baseSha, headSha, prBody } = readPrInputs(args);
    const repository = args.repo || process.env.GITHUB_REPOSITORY || "";
    reportResult(
      checkNoLoosening({
        repositoryRoot,
        baseSha,
        headSha,
        prBody,
        repository,
      }),
    );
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
