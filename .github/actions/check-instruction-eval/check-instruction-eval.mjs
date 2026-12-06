#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const EVAL_RECORD_BEGIN = "<!-- known-good-route:eval-record:begin -->";
export const EVAL_RECORD_END = "<!-- known-good-route:eval-record:end -->";

export const DEFAULT_INSTRUCTION_PATHS = [
  "**/SKILL.md",
  "**/references/*.md",
  "**/AGENTS.md",
  "**/CLAUDE.md",
];

export const VALID_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const MODEL_RE = /^(codex|claude):[a-zA-Z0-9._-]+$/;

const VALID_EFFORT_SET = new Set(VALID_EFFORTS);
const VALID_MODES = new Set(["skills-tree", "instruction-overlay"]);
const UNSUPPORTED_GLOB_CHARS = /[!{}[\]]/;
const SHA1_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const ALLOWED_AUTH = new Set(["native-cli-login", "provider-proxy"]);

function normalizePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function compileGlob(pattern) {
  const normalized = normalizePath(pattern.trim());
  if (!normalized) {
    throw new Error("Empty path pattern is not allowed.");
  }
  if (normalized.startsWith("/") || normalized.endsWith("/")) {
    throw new Error(
      `Invalid path pattern "${pattern}": patterns must be repository-relative with no leading or trailing slash.`,
    );
  }
  if (UNSUPPORTED_GLOB_CHARS.test(normalized)) {
    throw new Error(
      `Unsupported glob syntax in pattern "${pattern}": only *, **, and ? wildcards are supported (no !, {}, or []).`,
    );
  }
  let regex = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 2;
        } else {
          regex += ".*";
          i += 1;
        }
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if ("\\^$.|+()".includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
  }
  regex += "$";
  return new RegExp(regex, "s");
}

export function parseLineList(raw) {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

export function parsePathPatterns(raw) {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return [...DEFAULT_INSTRUCTION_PATHS];
  }
  const patterns = parseLineList(raw);
  if (patterns.length === 0) {
    throw new Error(
      "Configured paths input contains only comments or blank lines; supply at least one path pattern or leave it empty for defaults.",
    );
  }
  // Validate every pattern up front so misconfiguration fails closed even on no-op PRs.
  patterns.forEach(compileGlob);
  return patterns;
}

export function parseBooleanInput(raw, name, fallback = false) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(`${name} must be "true" or "false" (got ${JSON.stringify(raw)}).`);
}

export function matchInstructionPaths(files, patterns) {
  const matchers = patterns.map(compileGlob);
  return files
    .map(normalizePath)
    .filter((file) => matchers.some((matcher) => matcher.test(file)));
}

export function extractEvalRecordBlock(prBody) {
  const body = prBody ?? "";
  const beginIndex = body.indexOf(EVAL_RECORD_BEGIN);
  if (beginIndex < 0) return { found: false };
  if (body.indexOf(EVAL_RECORD_BEGIN, beginIndex + EVAL_RECORD_BEGIN.length) >= 0) {
    return {
      found: true,
      error: `Pull request body contains more than one ${EVAL_RECORD_BEGIN} marker.`,
    };
  }
  const endIndex = body.indexOf(EVAL_RECORD_END, beginIndex + EVAL_RECORD_BEGIN.length);
  if (endIndex < 0) {
    return {
      found: true,
      error: `Pull request body has ${EVAL_RECORD_BEGIN} without a closing ${EVAL_RECORD_END}.`,
    };
  }
  const inner = body
    .slice(beginIndex + EVAL_RECORD_BEGIN.length, endIndex)
    .trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(inner);
  const rawJson = fenced ? fenced[1].trim() : inner;
  try {
    return { found: true, record: JSON.parse(rawJson) };
  } catch (error) {
    return {
      found: true,
      error: `Instruction eval record JSON could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function isNonNegativeInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validateCounts(counts, label, errors) {
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) {
    errors.push(`${label} outcome counts must be an object.`);
    return false;
  }
  for (const key of ["pass", "fail", "review", "error", "total"]) {
    if (!isNonNegativeInt(counts[key])) {
      errors.push(`${label}.${key} must be a non-negative integer.`);
      return false;
    }
  }
  const sum = counts.pass + counts.fail + counts.review + counts.error;
  if (sum !== counts.total) {
    errors.push(
      `${label} counts do not sum to total (${sum} !== ${counts.total}).`,
    );
    return false;
  }
  if (counts.total === 0) {
    errors.push(`${label}.total must be greater than 0.`);
    return false;
  }
  return true;
}

export function gateFailures(record, requireAllPass = false) {
  const errors = [];
  if (isNonNegativeInt(record.regressions) && record.regressions > 0) {
    errors.push(
      `Eval comparison reported ${record.regressions} regression(s) from base to head.`,
    );
  }
  if (record.base && isNonNegativeInt(record.base.error) && record.base.error > 0) {
    errors.push(
      `Eval comparison reported ${record.base.error} errored base case(s); rerun against a working baseline.`,
    );
  }
  if (record.head && isNonNegativeInt(record.head.error) && record.head.error > 0) {
    errors.push(
      `Eval comparison reported ${record.head.error} errored head case(s); fix the error and rerun.`,
    );
  }
  if (
    requireAllPass &&
    record.head &&
    ((isNonNegativeInt(record.head.fail) && record.head.fail > 0) ||
      (isNonNegativeInt(record.head.review) && record.head.review > 0))
  ) {
    errors.push(
      `require-all-pass is enabled, but head has ${record.head.fail} failure(s) and ${record.head.review} review item(s).`,
    );
  }
  return errors;
}

export function computeRecordDigest(record) {
  const canonical = {
    schemaVersion: record.schemaVersion,
    kind: record.kind,
    generatedAt: record.generatedAt,
    baseSha: record.baseSha,
    headSha: record.headSha,
    harnessCommit: record.harnessCommit,
    harnessDirty: record.harnessDirty,
    comparisonMode: record.comparisonMode,
    evaluatedPaths: record.evaluatedPaths,
    usedLocalOverrides: record.usedLocalOverrides,
    allowIdentical: record.allowIdentical,
    caseSet: record.caseSet,
    cases: record.cases,
    models: record.models,
    efforts: record.efforts,
    repeat: record.repeat,
    authentication: record.authentication,
    base: record.base,
    head: record.head,
    regressions: record.regressions,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function runGit(repo, args) {
  const proc = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
  });
  return {
    status: proc.status ?? 1,
    stdout: proc.stdout ?? "",
    stderr: (proc.stderr ?? "").trim(),
  };
}

function gitChangedFiles(repo, fromRef, toRef, threeDot = false) {
  const range = threeDot ? `${fromRef}...${toRef}` : `${fromRef}..${toRef}`;
  // Disable path quoting and rename detection so non-ASCII paths and renamed
  // instruction files are always matched verbatim.
  const result = runGit(repo, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    range,
  ]);
  if (result.status !== 0) {
    return { error: `git diff --name-only ${range} failed: ${result.stderr}` };
  }
  return {
    files: result.stdout ? result.stdout.split("\0").filter(Boolean) : [],
  };
}

export function coversChangedFile(changedFile, mode, evaluatedPaths) {
  const file = normalizePath(changedFile);
  if (mode === "instruction-overlay") {
    return evaluatedPaths.some((p) => normalizePath(p) === file);
  }
  // skills-tree mode lists the exact evaluated skill directories (e.g. "deliver"
  // or ".agents/skills/deliver"). Only files inside one of those directories
  // (excluding AGENTS.md and CLAUDE.md) count as covered.
  return evaluatedPaths.some((rawDir) => {
    const trimmed = String(rawDir).trim().replaceAll("\\", "/");
    if (!trimmed || trimmed.startsWith("/") || trimmed.split("/").includes("..")) {
      return false;
    }
    const dir = normalizePath(trimmed).replace(/\/+$/, "");
    if (!dir || dir === ".") return false;
    const dirSegments = dir.split("/");
    const leafDir = dirSegments[dirSegments.length - 1];
    if (!leafDir || leafDir.startsWith(".")) return false;
    if (!file.startsWith(`${dir}/`)) return false;
    const rel = file.slice(dir.length + 1);
    const segments = rel.split("/");
    const baseName = segments[segments.length - 1];
    if (!baseName || baseName === "AGENTS.md" || baseName === "CLAUDE.md") return false;
    return true;
  });
}

export function checkInstructionEval({
  repositoryRoot,
  baseSha,
  headSha,
  prBody,
  patterns = DEFAULT_INSTRUCTION_PATHS,
  requireAllPass = false,
  requiredCases = [],
  expectedComparisonMode = "",
}) {
  if (expectedComparisonMode && !VALID_MODES.has(expectedComparisonMode)) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles: [],
      errors: [
        `Invalid comparison-mode input "${expectedComparisonMode}" (expected "skills-tree" or "instruction-overlay").`,
      ],
    };
  }
  try {
    patterns.forEach(compileGlob);
  } catch (error) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles: [],
      errors: [error instanceof Error ? error.message : String(error)],
    };
  }

  if (!SHA1_RE.test(baseSha) || !SHA1_RE.test(headSha)) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles: [],
      errors: [
        `baseSha (${baseSha}) and headSha (${headSha}) must be full 40-character commit SHAs.`,
      ],
    };
  }

  let diffResult = gitChangedFiles(repositoryRoot, baseSha, headSha, true);
  if (diffResult.error) {
    diffResult = gitChangedFiles(repositoryRoot, baseSha, headSha, false);
  }
  if (diffResult.error) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles: [],
      errors: [diffResult.error],
    };
  }
  const changedInstructionFiles = matchInstructionPaths(
    diffResult.files,
    patterns,
  );

  if (changedInstructionFiles.length === 0) {
    return {
      ok: true,
      skipped: true,
      changedInstructionFiles: [],
      errors: [],
      message: "No agent-facing instruction files changed in this pull request.",
    };
  }

  const extracted = extractEvalRecordBlock(prBody);
  if (!extracted.found) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles,
      errors: [
        `Agent-facing instruction files changed (${changedInstructionFiles.join(", ")}), but the pull request body has no instruction eval record (${EVAL_RECORD_BEGIN} ... ${EVAL_RECORD_END}). Run \`bun run eval:compare\` on subscription usage and paste the generated PR snippet into the pull request body.`,
      ],
    };
  }
  if (extracted.error) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles,
      errors: [extracted.error],
    };
  }

  const record = extracted.record;
  const errors = [];
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return {
      ok: false,
      skipped: false,
      changedInstructionFiles,
      errors: ["Instruction eval record must be a JSON object."],
    };
  }

  if (record.schemaVersion !== 1)
    errors.push(`Unsupported schemaVersion: ${String(record.schemaVersion)} (expected 1).`);
  if (record.kind !== "instruction-eval-compare")
    errors.push(`Unsupported record kind: ${String(record.kind)} (expected "instruction-eval-compare").`);
  if (typeof record.generatedAt !== "string" || Number.isNaN(Date.parse(record.generatedAt)))
    errors.push("generatedAt must be a valid ISO-8601 timestamp.");
  if (typeof record.authentication !== "string" || !ALLOWED_AUTH.has(record.authentication)) {
    errors.push(
      `Invalid authentication "${String(record.authentication)}": evals must run on subscription usage (native-cli-login or provider-proxy), never on AI Gateway or per-token API keys.`,
    );
  }
  if (typeof record.baseSha !== "string" || !SHA1_RE.test(record.baseSha))
    errors.push("record.baseSha must be a 40-character lowercase hex SHA.");
  if (typeof record.headSha !== "string" || !SHA1_RE.test(record.headSha))
    errors.push("record.headSha must be a 40-character lowercase hex SHA.");
  if (typeof record.harnessCommit !== "string" || !SHA1_RE.test(record.harnessCommit))
    errors.push("record.harnessCommit must be a 40-character lowercase hex SHA.");
  if (typeof record.harnessDirty !== "boolean") {
    errors.push("record.harnessDirty must be a boolean.");
  } else if (record.harnessDirty) {
    errors.push(
      "Eval record was produced from a dirty eval harness checkout; commit or clean the harness tree before running.",
    );
  }
  if (typeof record.comparisonMode !== "string" || !VALID_MODES.has(record.comparisonMode)) {
    errors.push(
      `Invalid comparisonMode "${String(record.comparisonMode)}" (expected "skills-tree" or "instruction-overlay").`,
    );
  } else if (expectedComparisonMode && record.comparisonMode !== expectedComparisonMode) {
    errors.push(
      `comparisonMode "${record.comparisonMode}" does not match required comparison-mode "${expectedComparisonMode}".`,
    );
  }
  if (
    !Array.isArray(record.evaluatedPaths) ||
    record.evaluatedPaths.length === 0 ||
    !record.evaluatedPaths.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    errors.push("record.evaluatedPaths must be a non-empty array of evaluated paths.");
  }
  if (typeof record.usedLocalOverrides !== "boolean") {
    errors.push("record.usedLocalOverrides must be a boolean.");
  } else if (record.usedLocalOverrides) {
    errors.push(
      "Eval record used local path overrides (--base-skills-root/--head-skills-root/--skills-root/--base-instructions/--head-instructions); CI requires a comparison run directly from committed git refs and the harness commit.",
    );
  }
  if (typeof record.allowIdentical !== "boolean") {
    errors.push("record.allowIdentical must be a boolean.");
  } else if (record.allowIdentical) {
    errors.push(
      "Eval record was produced with --allow-identical; CI requires a comparison where base and head evaluated inputs differ.",
    );
  }
  if (
    !Array.isArray(record.cases) ||
    record.cases.length === 0 ||
    !record.cases.every((item) => typeof item === "string" && item.trim().length > 0)
  )
    errors.push("record.cases must be a non-empty array of case IDs.");
  if (
    !Array.isArray(record.models) ||
    record.models.length === 0 ||
    !record.models.every((item) => typeof item === "string" && MODEL_RE.test(item))
  )
    errors.push("record.models must be a non-empty array of codex:<model> or claude:<model> targets.");
  if (
    !Array.isArray(record.efforts) ||
    record.efforts.length === 0 ||
    !record.efforts.every((item) => typeof item === "string" && VALID_EFFORT_SET.has(item))
  )
    errors.push(`record.efforts must be a non-empty array of valid effort levels (${VALID_EFFORTS.join(", ")}).`);
  if (!isNonNegativeInt(record.repeat) || record.repeat < 1)
    errors.push("record.repeat must be a positive integer.");
  if (!isNonNegativeInt(record.regressions))
    errors.push("record.regressions must be a non-negative integer.");

  const baseOk = validateCounts(record.base, "base", errors);
  const headOk = validateCounts(record.head, "head", errors);
  if (baseOk && headOk) {
    if (record.base.total !== record.head.total) {
      errors.push(
        `base.total (${record.base.total}) must equal head.total (${record.head.total}).`,
      );
    }
    if (
      Array.isArray(record.cases) &&
      Array.isArray(record.models) &&
      Array.isArray(record.efforts)
    ) {
      const maxTotal =
        record.cases.length * record.models.length * record.efforts.length;
      if (record.base.total > maxTotal) {
        errors.push(
          `base.total (${record.base.total}) exceeds cases x models x efforts (${maxTotal}).`,
        );
      }
    }
    if (
      isNonNegativeInt(record.regressions) &&
      record.base.pass - record.head.pass > record.regressions
    ) {
      errors.push(
        `Contradictory counts: base.pass (${record.base.pass}) minus head.pass (${record.head.pass}) exceeds recorded regressions (${record.regressions}).`,
      );
    }
  }

  if (typeof record.recordDigest !== "string" || !SHA256_RE.test(record.recordDigest)) {
    errors.push("record.recordDigest must be a 64-character lowercase hex SHA-256.");
  } else if (errors.length === 0) {
    const expectedDigest = computeRecordDigest(record);
    if (record.recordDigest !== expectedDigest) {
      errors.push(
        `recordDigest mismatch: expected ${expectedDigest}, found ${record.recordDigest}. Do not hand-edit the generated eval record.`,
      );
    }
  }

  if (
    typeof record.comparisonMode === "string" &&
    VALID_MODES.has(record.comparisonMode) &&
    Array.isArray(record.evaluatedPaths) &&
    record.evaluatedPaths.length > 0
  ) {
    const uncovered = changedInstructionFiles.filter(
      (file) => !coversChangedFile(file, record.comparisonMode, record.evaluatedPaths),
    );
    if (uncovered.length > 0) {
      errors.push(
        `Eval record (${record.comparisonMode}, evaluatedPaths: ${record.evaluatedPaths.join(", ")}) did not cover changed instruction file(s): ${uncovered.join(", ")}.`,
      );
    }
  }

  if (requiredCases.length > 0 && Array.isArray(record.cases)) {
    const present = new Set(record.cases);
    const missing = requiredCases.filter((id) => !present.has(id));
    if (missing.length > 0) {
      errors.push(
        `Eval record is missing required case(s): ${missing.join(", ")}.`,
      );
    }
  }

  if (baseOk && headOk) {
    errors.push(...gateFailures(record, requireAllPass));
  }

  if (typeof record.baseSha === "string" && SHA1_RE.test(record.baseSha)) {
    const mergeBaseResult = runGit(repositoryRoot, ["merge-base", baseSha, headSha]);
    const mergeBaseSha =
      mergeBaseResult.status === 0 && SHA1_RE.test(mergeBaseResult.stdout.trim())
        ? mergeBaseResult.stdout.trim()
        : null;
    const exactMatch =
      record.baseSha === baseSha ||
      (mergeBaseSha !== null && record.baseSha === mergeBaseSha);
    if (!exactMatch) {
      // Allow an earlier ancestor of the current merge-base only if no matched
      // instruction file changed between record.baseSha and mergeBaseSha.
      const referenceBase = mergeBaseSha ?? baseSha;
      const baseAncestor = runGit(repositoryRoot, [
        "merge-base",
        "--is-ancestor",
        record.baseSha,
        referenceBase,
      ]);
      if (baseAncestor.status !== 0) {
        errors.push(
          `record.baseSha (${record.baseSha}) does not match the PR base (${baseSha}) or merge-base (${mergeBaseSha || "unknown"}).`,
        );
      } else {
        const baseChanges = gitChangedFiles(
          repositoryRoot,
          record.baseSha,
          referenceBase,
          false,
        );
        if (baseChanges.error) {
          errors.push(baseChanges.error);
        } else {
          const movedInstructionFiles = matchInstructionPaths(
            baseChanges.files,
            patterns,
          );
          if (movedInstructionFiles.length > 0) {
            errors.push(
              `Eval record base is stale: matched instruction files changed between recorded baseSha ${record.baseSha} and ${referenceBase} (${movedInstructionFiles.join(", ")}). Rerun \`bun run eval:compare\`.`,
            );
          }
        }
      }
    }
  }

  if (typeof record.headSha === "string" && SHA1_RE.test(record.headSha)) {
    if (record.headSha !== headSha) {
      const ancestor = runGit(repositoryRoot, [
        "merge-base",
        "--is-ancestor",
        record.headSha,
        headSha,
      ]);
      if (ancestor.status !== 0) {
        errors.push(
          `record.headSha (${record.headSha}) is not an ancestor of PR head (${headSha}).`,
        );
      } else {
        const laterChanges = gitChangedFiles(
          repositoryRoot,
          record.headSha,
          headSha,
          false,
        );
        if (laterChanges.error) {
          errors.push(laterChanges.error);
        } else {
          const staleFiles = matchInstructionPaths(laterChanges.files, patterns);
          if (staleFiles.length > 0) {
            errors.push(
              `Eval record is stale: agent-facing files changed after recorded headSha ${record.headSha} (${staleFiles.join(", ")}). Rerun \`bun run eval:compare\` on the latest commit.`,
            );
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    skipped: false,
    changedInstructionFiles,
    record,
    errors,
    message:
      errors.length === 0
        ? `Verified base-vs-head eval record (${record.baseSha.slice(0, 7)} -> ${record.headSha.slice(0, 7)}, ${record.head.pass}/${record.head.total} head pass, 0 regressions, auth=${record.authentication}).`
        : undefined,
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
    const patterns = parsePathPatterns(
      args.paths ?? process.env.KGR_INSTRUCTION_PATHS ?? "",
    );
    const requiredCases = parseLineList(
      args["required-cases"] ?? process.env.KGR_REQUIRED_CASES ?? "",
    );
    const expectedComparisonMode = (
      args["comparison-mode"] ?? process.env.KGR_COMPARISON_MODE ?? ""
    ).trim();
    const requireAllPass = parseBooleanInput(
      args["require-all-pass"] ?? process.env.KGR_REQUIRE_ALL_PASS,
      "require-all-pass",
      false,
    );

    const result = checkInstructionEval({
      repositoryRoot,
      baseSha,
      headSha,
      prBody,
      patterns,
      requireAllPass,
      requiredCases,
      expectedComparisonMode,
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
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
