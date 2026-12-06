import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const SHA1_RE = /^[0-9a-f]{40}$/;

const GIT_MAX_BUFFER = 50 * 1024 * 1024;

export function normalizePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function runGit(repo, args) {
  const proc = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
  });
  return {
    status: proc.status ?? 1,
    stdout: proc.stdout ?? "",
    stderr: (proc.stderr ?? "").trim(),
  };
}

export function requireFullShas(baseSha, headSha) {
  if (!SHA1_RE.test(baseSha) || !SHA1_RE.test(headSha)) {
    return `baseSha (${baseSha}) and headSha (${headSha}) must be full 40-character commit SHAs.`;
  }
  return null;
}

// Replace characters inside Markdown fenced code blocks with spaces (preserving indices)
// so quoted examples of HTML comment markers do not match or trigger duplicate-marker errors.
function maskFencedCode(text) {
  const lines = text.split(/(\r?\n)/);
  let fenceChar = "";
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    if (!fenceChar) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        lines[i] = " ".repeat(line.length);
      }
    } else {
      lines[i] = " ".repeat(line.length);
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }
  return lines.join("");
}

export function extractMarkedBlock(body, beginMarker, endMarker) {
  const text = body ?? "";
  const searchable = maskFencedCode(text);
  const beginIndex = searchable.indexOf(beginMarker);
  if (beginIndex < 0) return { found: false };
  if (searchable.indexOf(beginMarker, beginIndex + beginMarker.length) >= 0) {
    return {
      found: true,
      error: `Pull request body contains more than one ${beginMarker} marker.`,
    };
  }
  const endIndex = searchable.indexOf(endMarker, beginIndex + beginMarker.length);
  if (endIndex < 0) {
    return {
      found: true,
      error: `Pull request body has ${beginMarker} without a closing ${endMarker}.`,
    };
  }
  return {
    found: true,
    text: text.slice(beginIndex + beginMarker.length, endIndex).trim(),
  };
}

export function parseArgs(argv, allowedFlags) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      options.help = "true";
      continue;
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    if (allowedFlags && !allowedFlags.has(key)) {
      throw new Error(`Unknown option: --${key}`);
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--") || next === "-h") {
      options[key] = "true";
    } else {
      options[key] = next;
      i++;
    }
  }
  return options;
}

export function readPrInputs(args) {
  return {
    repositoryRoot: args["repository-root"] || process.cwd(),
    baseSha: args["base-sha"] || process.env.KGR_PR_BASE_SHA || "",
    headSha: args["head-sha"] || process.env.KGR_PR_HEAD_SHA || "",
    prBody: args["pr-body-file"]
      ? readFileSync(args["pr-body-file"], "utf8")
      : (process.env.KGR_PR_BODY ?? ""),
  };
}

export function reportResult(result) {
  if (result.ok) {
    console.log(result.message);
    process.exit(0);
  }
  for (const error of result.errors) {
    console.error(`::error::${error}`);
  }
  process.exit(1);
}
