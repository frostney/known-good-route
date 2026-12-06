import { spawnSync } from "node:child_process";

export const SHA1_RE = /^[0-9a-f]{40}$/;

export function normalizePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function runGit(repo, args, { maxBuffer = 50 * 1024 * 1024 } = {}) {
  const proc = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer,
  });
  return {
    status: proc.status ?? 1,
    stdout: proc.stdout ?? "",
    stderr: (proc.stderr ?? "").trim(),
  };
}

export function extractMarkedBlock(body, beginMarker, endMarker) {
  const text = body ?? "";
  const beginIndex = text.indexOf(beginMarker);
  if (beginIndex < 0) return { found: false };
  if (text.indexOf(beginMarker, beginIndex + beginMarker.length) >= 0) {
    return {
      found: true,
      error: `Pull request body contains more than one ${beginMarker} marker.`,
    };
  }
  const endIndex = text.indexOf(endMarker, beginIndex + beginMarker.length);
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
