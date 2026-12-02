#!/usr/bin/env node
// Reads a project's delivery settings from the frontmatter of ORCHESTRATION.md
// at the tip of the repository's fetched default branch.
// Usage: node delivery-settings.mjs [project-root]
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ORCHESTRATION_FILE = "ORCHESTRATION.md";
export const AGENTS_FILE = "AGENTS.md";
export const ENDPOINTS = ["ready-to-merge", "merged"];
export const ENTRY_POINTS = ["deliver", "stop"];
export const DEFAULT_SETTINGS = { endpoint: "merged", "entry-points": "deliver" };
const ALLOWED = { endpoint: ENDPOINTS, "entry-points": ENTRY_POINTS };
// `deployed` was a separate endpoint until `merged` took over following the
// deployment; a file that still says it means the same delivery.
const OLDER_NAMES = { endpoint: { deployed: "merged" } };
// Files whose working-tree copy is compared with the default branch's: the
// settings themselves and the instructions a harness loads from the checkout.
const COMPARED_FILES = [ORCHESTRATION_FILE, AGENTS_FILE];
const GIT_TIMEOUT_MS = 60_000;

function scalar(raw) {
  const value = raw.trim();
  const quoted = value.match(/^(["'])(.*)\1(\s+#.*)?$/);
  if (quoted) return quoted[2];
  const comment = value.search(/\s#/);
  return (comment === -1 ? value : value.slice(0, comment)).trim();
}

// Missing keys take their defaults; an unknown value or unterminated
// frontmatter is an error, so a typo never silently widens or narrows delivery.
export function parseDeliverySettings(source, label = ORCHESTRATION_FILE) {
  const settings = { ...DEFAULT_SETTINGS };
  const defaulted = new Set(Object.keys(DEFAULT_SETTINGS));
  if (source === null) return { ...settings, file: null, defaulted: [...defaulted] };
  const lines = source.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end === -1) throw new Error(`${label} frontmatter has no closing ---`);
    for (const line of lines.slice(1, end)) {
      const match = line.match(/^([A-Za-z0-9_-]+):(.*)$/);
      if (!match || !(match[1] in ALLOWED)) continue;
      const key = match[1];
      const written = scalar(match[2]);
      const value = OLDER_NAMES[key]?.[written] ?? written;
      if (!ALLOWED[key].includes(value)) {
        throw new Error(`${label} sets ${key} to "${written}"; use ${ALLOWED[key].join(", ")}`);
      }
      settings[key] = value;
      defaulted.delete(key);
    }
  }
  return { ...settings, file: ORCHESTRATION_FILE, defaulted: [...defaulted] };
}

async function readWorkingTreeFile(projectRoot, name) {
  try {
    return await readFile(join(projectRoot, name), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

// The settings as the checkout at projectRoot has them. The skills update
// action generates AGENTS.md from the same tree, so it reads them this way.
export async function readDeliverySettings(projectRoot) {
  return parseDeliverySettings(await readWorkingTreeFile(projectRoot, ORCHESTRATION_FILE));
}

function git(projectRoot, args, input) {
  const run = spawnSync("git", ["-C", projectRoot, ...args], {
    input,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    // Never wait on a credential prompt nobody can answer.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  const stderr = run.stderr?.toString("utf8").trim() ?? "";
  const reason = run.error
    ? run.error.code === "ETIMEDOUT" ? `timed out after ${GIT_TIMEOUT_MS / 1000} s` : run.error.message
    : run.status === 0 ? null : stderr.split("\n").filter(Boolean).at(-1) ?? `exit ${run.status}`;
  return { ok: reason === null, stdout: run.stdout ?? Buffer.alloc(0), reason };
}

class Fallback extends Error {}

// The remote that holds the default branch: the one GitHub CLI records as the
// base repository (in a fork's clone, the parent rather than the fork), else
// `origin`, else the only remote.
function pickRemote(projectRoot) {
  const listed = git(projectRoot, ["remote"]);
  if (!listed.ok) throw new Fallback(`git remote failed: ${listed.reason}`);
  const remotes = listed.stdout.toString("utf8").split("\n").filter(Boolean);
  const resolved = git(projectRoot, ["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"]);
  const base = resolved.ok
    ? resolved.stdout.toString("utf8").split("\n").map((line) => line.match(/^remote\.(.+)\.gh-resolved base$/)?.[1]).find((name) => name && remotes.includes(name))
    : undefined;
  if (base) return base;
  if (remotes.includes("origin")) return "origin";
  if (remotes.length === 1) return remotes[0];
  throw new Fallback(remotes.length === 0 ? "the repository has no remote" : `no origin among the remotes ${remotes.join(", ")}`);
}

// The branch the remote's HEAD names, asked of the remote itself so a renamed
// default branch is followed; a remote that does not say falls back to the
// remote-tracking HEAD a clone recorded.
function defaultBranch(projectRoot, remote) {
  const asked = git(projectRoot, ["ls-remote", "--symref", remote, "HEAD"]);
  if (!asked.ok) throw new Fallback(`could not reach ${remote}: ${asked.reason}`);
  const named = asked.stdout.toString("utf8").match(/^ref: refs\/heads\/(\S+)\tHEAD$/m);
  if (named) return named[1];
  const recorded = git(projectRoot, ["symbolic-ref", "--quiet", `refs/remotes/${remote}/HEAD`]);
  const local = recorded.ok && recorded.stdout.toString("utf8").trim().match(new RegExp(`^refs/remotes/${remote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(.+)$`));
  if (local) return local[1];
  throw new Fallback(`${remote} names no default branch`);
}

// Reads paths at a commit in one call, following symlinks inside the tree as
// reading the working tree would. A path missing at the commit reads as null.
function readAtCommit(projectRoot, commit, paths) {
  const run = git(projectRoot, ["cat-file", "--batch", "--follow-symlinks"], paths.map((path) => `${commit}:${path}\n`).join(""));
  if (!run.ok) throw new Error(`git cat-file failed: ${run.reason}`);
  const output = run.stdout;
  const contents = [];
  let offset = 0;
  for (const path of paths) {
    const newline = output.indexOf(0x0a, offset);
    const header = output.subarray(offset, newline).toString("utf8");
    offset = newline + 1;
    const object = header.match(/^[0-9a-f]+ (\w+) (\d+)$/);
    const other = header.match(/^(\w+) (\d+)$/);
    if (object) {
      if (object[1] !== "blob") throw new Error(`${path} at ${commit} is a ${object[1]}, not a file`);
      const size = Number(object[2]);
      contents.push(output.subarray(offset, offset + size).toString("utf8"));
      offset += size + 1;
    } else if (header.endsWith(" missing")) {
      contents.push(null);
    } else if (other) {
      // dangling, loop, notdir or symlink: the second line names the object.
      offset += Number(other[2]) + 1;
      if (other[1] === "dangling" || other[1] === "notdir") contents.push(null);
      else throw new Error(`${path} at ${commit} is a symlink that ${other[1] === "loop" ? "loops" : "points outside the repository"}`);
    } else {
      throw new Error(`git cat-file answered "${header}" for ${path}`);
    }
  }
  return contents;
}

const sameText = (left, right) => (left === null || right === null ? left === right : left.replace(/\r\n/g, "\n") === right.replace(/\r\n/g, "\n"));

// The settings that govern delivery: ORCHESTRATION.md at the tip of the
// remote default branch, fetched first, because a checkout can be days behind
// it or on a branch that changes the file. Without a git repository, a remote
// or a reachable remote, the working tree's copy is read instead and
// `fallback` says why.
export async function resolveDeliverySettings(projectRoot) {
  let location;
  try {
    const prefix = git(projectRoot, ["rev-parse", "--show-prefix"]);
    if (!prefix.ok) throw new Fallback(`not a git repository (${prefix.reason})`);
    const remote = pickRemote(projectRoot);
    const branch = defaultBranch(projectRoot, remote);
    const tracking = `refs/remotes/${remote}/${branch}`;
    const fetched = git(projectRoot, ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", remote, `+refs/heads/${branch}:${tracking}`]);
    if (!fetched.ok) throw new Fallback(`could not fetch ${remote}/${branch}: ${fetched.reason}`);
    const tip = git(projectRoot, ["rev-parse", "--verify", "--quiet", `${tracking}^{commit}`]);
    if (!tip.ok) throw new Error(`fetched ${remote}/${branch} but cannot resolve it: ${tip.reason}`);
    location = { prefix: prefix.stdout.toString("utf8").trim(), source: `${remote}/${branch}`, commit: tip.stdout.toString("utf8").trim() };
  } catch (error) {
    if (!(error instanceof Fallback)) throw error;
    return { ...(await readDeliverySettings(projectRoot)), source: "working tree", fallback: error.message };
  }

  const { prefix, source, commit } = location;
  const remoteCopies = readAtCommit(projectRoot, commit, COMPARED_FILES.map((name) => `${prefix}${name}`));
  const settings = parseDeliverySettings(remoteCopies[0], `${ORCHESTRATION_FILE} on ${source}`);
  const differs = [];
  for (const [index, name] of COMPARED_FILES.entries()) {
    if (!sameText(await readWorkingTreeFile(projectRoot, name), remoteCopies[index])) differs.push(name);
  }
  return { ...settings, source, commit, differs };
}

// Node loads the main module from its real path, while argv[1] keeps the path
// as given, such as one through a `.claude/skills -> ../.agents/skills`
// symlink. Compare real paths so the script runs whichever path reached it.
// `import.meta.main` would do this, but it needs Node 22.18 or 24.2, and this
// skill supports Node 20.
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  try {
    const settings = await resolveDeliverySettings(resolve(process.argv[2] ?? "."));
    process.stdout.write(`${JSON.stringify(settings)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
