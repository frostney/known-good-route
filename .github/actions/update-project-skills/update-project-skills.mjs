#!/usr/bin/env node

import { createHash, randomBytes } from "node:crypto";
import {
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

import {
  AGENTS_FILE,
  collectSkillRoles,
  spliceRegion,
  verifyAgentsBlock,
  writeAgentsBlock,
} from "./agents-block.mjs";
import { readDeliverySettings } from "../../../deliver/scripts/delivery-settings.mjs";

const LOCK_FILE = "skills-lock.json";
const SKILLS_DIRECTORY = ".agents/skills";
const FIND_SKILLS_SOURCE = "vercel-labs/skills";
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLI_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const REMOTE_SOURCE_TYPES = new Set(["git", "github", "gitlab", "well-known"]);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: options.encoding === undefined ? "utf8" : options.encoding,
    env: options.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
    stdio: options.stdio ?? "pipe",
  });
  if (result.error) {
    throw new Error(
      `Could not run ${command}: ${result.error.message}`,
    );
  }
  if (result.status !== 0 && !options.allowFailure) {
    const detail = [result.stdout, result.stderr]
      .filter(Boolean)
      .join("\n")
      .trim();
    throw new Error(
      `${command} ${args.join(" ")} failed with status ${result.status}${detail ? `:\n${detail}` : ""}`,
    );
  }
  return result;
}

function git(repositoryRoot, args, options = {}) {
  return run("git", args, { ...options, cwd: repositoryRoot });
}

function toGitPath(path) {
  return path.split(sep).join("/");
}

function isPathInside(path, parent) {
  const child = relative(parent, path);
  return child === "" || (!child.startsWith(`..${sep}`) && child !== "..");
}

async function requireCanonicalDirectory(path, label) {
  let metadata;
  try {
    metadata = await lstat(path);
  } catch {
    throw new Error(`${label} is missing: ${path}`);
  }
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a real directory: ${path}`);
  }
  if ((await realpath(path)) !== path) {
    throw new Error(`${label} is not a canonical path: ${path}`);
  }
}

async function collectSkillFiles(baseDirectory, currentDirectory, files) {
  const entries = await readdir(currentDirectory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const path = join(currentDirectory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Skill payload contains a symlink: ${path}`);
    }
    if (entry.isDirectory()) {
      await collectSkillFiles(baseDirectory, path, files);
      continue;
    }
    if (!entry.isFile()) {
      throw new Error(`Skill payload contains a non-file entry: ${path}`);
    }
    files.push({
      path,
      relativePath: toGitPath(relative(baseDirectory, path)),
    });
  }
}

export async function computeCliCompatibleSkillHash(skillDirectory) {
  const root = resolve(skillDirectory);
  await requireCanonicalDirectory(root, "Skill directory");
  const files = [];
  await collectSkillFiles(root, root, files);
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  const hash = createHash("sha256");
  // Match the pinned CLI's computedHash; artifact integrity uses Git's tree ID.
  for (const file of files) {
    hash.update(file.relativePath);
    hash.update(await readFile(file.path));
  }
  return hash.digest("hex");
}

async function loadLock(root) {
  const lockPath = join(root, LOCK_FILE);
  let raw;
  try {
    raw = await readFile(lockPath, "utf8");
  } catch {
    throw new Error(`Project inventory is missing: ${lockPath}`);
  }
  let lock;
  try {
    lock = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Project inventory is not valid JSON: ${error.message}`,
    );
  }
  if (
    !lock ||
    lock.version !== 1 ||
    !lock.skills ||
    typeof lock.skills !== "object" ||
    Array.isArray(lock.skills)
  ) {
    throw new Error(
      "Project inventory must be a version 1 skills-lock.json object",
    );
  }
  return { lock, lockPath, raw };
}

function validateLockEntry(name, entry, normalizeHashes) {
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(`Inventory contains a non-canonical skill name: ${name}`);
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`Inventory entry ${name} must be an object`);
  }
  if (typeof entry.source !== "string" || entry.source.length === 0) {
    throw new Error(`Inventory entry ${name} is missing source`);
  }
  if (!REMOTE_SOURCE_TYPES.has(entry.sourceType)) {
    throw new Error(
      `Inventory entry ${name} is blocked: sourceType ${String(entry.sourceType)} cannot be refreshed remotely`,
    );
  }
  if (
    typeof entry.skillPath !== "string" ||
    entry.skillPath.length === 0 ||
    entry.skillPath.startsWith("/") ||
    entry.skillPath.split("/").includes("..") ||
    !entry.skillPath.endsWith("SKILL.md")
  ) {
    throw new Error(
      `Inventory entry ${name} is blocked: skillPath is missing or unsafe`,
    );
  }
  if (!normalizeHashes &&
      (typeof entry.computedHash !== "string" || !HASH_PATTERN.test(entry.computedHash))) {
    throw new Error(
      `Inventory entry ${name} has a missing or invalid computedHash`,
    );
  }
}

export async function inspectInventory(skillsRoot, { normalizeHashes = false } = {}) {
  const root = resolve(skillsRoot);
  await requireCanonicalDirectory(root, "Skills root");
  const canonicalDirectory = join(root, SKILLS_DIRECTORY);
  await requireCanonicalDirectory(canonicalDirectory, "Canonical skills inventory");
  const { lock, lockPath, raw } = await loadLock(root);
  const names = Object.keys(lock.skills);
  if (names.length === 0) {
    throw new Error("Project inventory contains no skills");
  }
  const sortedNames = [...names].sort((left, right) => left.localeCompare(right));
  if (!normalizeHashes && names.some((name, index) => name !== sortedNames[index])) {
    throw new Error("Project inventory keys are not in canonical order");
  }

  const diskEntries = await readdir(canonicalDirectory, { withFileTypes: true });
  const diskNames = diskEntries.map((entry) => entry.name).sort();
  if (
    diskEntries.some(
      (entry) => !entry.isDirectory() || entry.isSymbolicLink(),
    )
  ) {
    throw new Error(
      `Canonical skills inventory contains a non-directory entry: ${canonicalDirectory}`,
    );
  }
  const missing = sortedNames.filter((name) => !diskNames.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `Canonical skills inventory is missing locked skills: ${missing.join(", ")}`,
    );
  }
  const projectAuthored = projectAuthoredNames(lock, diskNames);

  const identities = {};
  for (const name of sortedNames) {
    const entry = lock.skills[name];
    validateLockEntry(name, entry, normalizeHashes);
    const directory = join(canonicalDirectory, name);
    await requireCanonicalDirectory(directory, `Canonical skill ${name}`);
    const skillEntrypoint = join(directory, "SKILL.md");
    let entrypointMetadata;
    try {
      entrypointMetadata = await stat(skillEntrypoint);
    } catch {
      throw new Error(`Canonical skill ${name} is missing SKILL.md`);
    }
    if (!entrypointMetadata.isFile()) {
      throw new Error(`Canonical skill ${name} has an invalid SKILL.md`);
    }
    const cliCompatibleHash = await computeCliCompatibleSkillHash(directory);
    identities[name] = Object.fromEntries(
      Object.entries(entry)
        .filter(([key]) => key !== "computedHash")
        .sort(([left], [right]) => left.localeCompare(right)),
    );
    if (normalizeHashes) entry.computedHash = cliCompatibleHash;
    if (entry.computedHash !== cliCompatibleHash) {
      throw new Error(
        `Canonical content hash mismatch for ${name}: lock=${entry.computedHash} disk=${cliCompatibleHash}`,
      );
    }
  }

  if (normalizeHashes) {
    lock.skills = Object.fromEntries(sortedNames.map((name) => [name, lock.skills[name]]));
    const normalized = `${JSON.stringify(lock, null, 2)}\n`;
    if (normalized !== raw) await writeFile(lockPath, normalized, "utf8");
  }
  return { identities, names: sortedNames, projectAuthored };
}

// Directories absent from the lock are project-authored: kept, never refreshed.
function projectAuthoredNames(lock, diskNames) {
  return diskNames.filter((name) => !Object.hasOwn(lock.skills, name)).sort();
}

async function listProjectAuthoredSkills(skillsRoot) {
  const { lock } = await loadLock(skillsRoot);
  const diskNames = await readdir(join(skillsRoot, SKILLS_DIRECTORY));
  return projectAuthoredNames(lock, diskNames);
}

function projectAuthoredPathsFor(repositoryRoot, skillsRoot, names) {
  const [skillsDirectory] = scopedPathsFor(repositoryRoot, skillsRoot);
  return names.map((name) => `${skillsDirectory}/${name}`);
}

function parseChangedPaths(repositoryRoot) {
  const tracked = git(repositoryRoot, ["diff", "--name-only", "-z", "HEAD", "--"]).stdout
    .split("\0")
    .filter(Boolean);
  const untracked = git(repositoryRoot, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
    "--",
  ]).stdout
    .split("\0")
    .filter(Boolean);
  return [...new Set([...tracked, ...untracked])].sort();
}

function isScopedPath(path, scopedPaths) {
  return scopedPaths.some((scope) => path === scope || path.startsWith(`${scope}/`));
}

function requireCleanRepository(repositoryRoot) {
  const changedPaths = parseChangedPaths(repositoryRoot);
  if (changedPaths.length > 0) {
    throw new Error(
      `Caller checkout must be clean before refresh: ${changedPaths.join(", ")}`,
    );
  }
}

function stripAnsi(value) {
  return value.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
}

export function parseDeletedSkillWarnings(output) {
  const names = new Set();
  let inWarning = false;
  for (const line of stripAnsi(output).split("\n")) {
    if (line.includes("appear to have been deleted upstream")) {
      inWarning = true;
      continue;
    }
    if (!inWarning) continue;
    const match = line.match(/^\s*[•*-]\s+([a-z0-9][a-z0-9-]*)\s*$/i);
    if (match) {
      names.add(match[1]);
      continue;
    }
    if (line.includes("Skipping deletion") || (line.trim() && !/^\s/.test(line))) {
      inWarning = false;
    }
  }
  return [...names].sort();
}

export function parseDeletionCheckFailures(output) {
  const sources = new Set();
  for (const line of stripAnsi(output).split(/\r?\n/)) {
    const match = line.match(
      /(?:(?:failed|unable)\s+to|could\s+not)\s+(?:check\s+for|verify)\s+deleted\s+skills\s+(?:from|for)\s+(.+?)\s*$/i,
    );
    if (!match) continue;
    const source = match[1].replace(/[.!]+$/, "").trim();
    if (source) sources.add(source);
  }
  return [...sources].sort();
}

// The CLI refreshes each project skill with `add --skill <name> -y` and no
// agent selection, so `add` targets the agents it detects from their home
// directories. A hosted runner has none, and `-y` with nothing detected
// installs to every agent the CLI knows, including ones whose project
// directories sit outside the canonical inventory (Eve's agent/skills). An
// existing, empty CODEX_HOME makes Codex, whose project directory is
// .agents/skills, a detected agent, so the refresh stays on the inventory.
function defaultSkillsRunner(args, cwd, cliVersion) {
  const codexHome = mkdtempSync(join(tmpdir(), "kgr-skills-codex-home-"));
  try {
    const result = run(
      "npx",
      ["--yes", `skills@${cliVersion}`, ...args],
      {
        cwd,
        env: {
          ...process.env,
          CODEX_HOME: codexHome,
          DISABLE_TELEMETRY: "1",
          DO_NOT_TRACK: "1",
        },
        allowFailure: true,
      },
    );
    const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
    process.stdout.write(output);
    return { status: result.status ?? 1, output };
  } finally {
    rmSync(codexHome, { force: true, recursive: true });
  }
}

async function createPatch(repositoryRoot, scopedPaths, artifactDirectory, metadata) {
  await mkdir(artifactDirectory, { recursive: true });
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "kgr-skills-index-"));
  const temporaryIndex = join(temporaryDirectory, "index");
  try {
    const environment = { ...process.env, GIT_INDEX_FILE: temporaryIndex };
    git(repositoryRoot, ["read-tree", "HEAD"], { env: environment });
    git(repositoryRoot, ["add", "-A", "--", ...scopedPaths], {
      env: environment,
    });
    const patch = git(
      repositoryRoot,
      ["diff", "--cached", "--binary", "--full-index", "HEAD", "--"],
      { encoding: null, env: environment },
    ).stdout;
    await writeFile(join(artifactDirectory, "skills-update.patch"), patch);
    const tree = git(repositoryRoot, ["write-tree"], { env: environment }).stdout.trim();
    await writeFile(
      join(artifactDirectory, "metadata.json"),
      `${JSON.stringify({ ...metadata, tree }, null, 2)}\n`,
      "utf8",
    );
  } finally {
    await rm(temporaryDirectory, { force: true, recursive: true });
  }
}

function resolveSkillsRoot(repositoryRoot, skillsRootInput) {
  if (
    !skillsRootInput ||
    isAbsolute(skillsRootInput) ||
    (skillsRootInput !== "." &&
      skillsRootInput.split(/[\\/]/).some((part) => !part || part === "." || part === ".."))
  ) {
    throw new Error("skills-root must be a relative project path");
  }
  const skillsRoot = resolve(repositoryRoot, skillsRootInput);
  if (!isPathInside(skillsRoot, repositoryRoot)) {
    throw new Error("skills-root must stay inside the caller repository");
  }
  return skillsRoot;
}

function scopedPathsFor(repositoryRoot, skillsRoot) {
  const prefix = toGitPath(relative(repositoryRoot, skillsRoot));
  return [
    prefix ? `${prefix}/${SKILLS_DIRECTORY}` : SKILLS_DIRECTORY,
    prefix ? `${prefix}/${LOCK_FILE}` : LOCK_FILE,
  ];
}

function agentsPathFor(repositoryRoot, skillsRoot) {
  const prefix = toGitPath(relative(repositoryRoot, skillsRoot));
  return prefix ? `${prefix}/${AGENTS_FILE}` : AGENTS_FILE;
}

// The artifact may change AGENTS.md only by regenerating the block from the
// skills it installs; any other edit fails, including one outside the markers.
async function requireGeneratedAgentsFile(repositoryRoot, skillsRoot, label) {
  const agentsPath = agentsPathFor(repositoryRoot, skillsRoot);
  const base = git(repositoryRoot, ["show", `HEAD:${agentsPath}`], { allowFailure: true });
  let expected;
  try {
    expected = spliceRegion(
      base.status === 0 ? base.stdout : null,
      await collectSkillRoles(skillsRoot),
      await readDeliverySettings(skillsRoot),
    );
  } catch (error) {
    throw new Error(`${label} AGENTS.md block cannot be generated: ${error.message}`);
  }
  let actual = null;
  try {
    actual = await readFile(join(repositoryRoot, agentsPath), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (actual !== expected) {
    throw new Error(`${label} changed ${agentsPath} beyond the generated skills block`);
  }
}

export async function refreshProjectSkills(options, dependencies = {}) {
  const repositoryRoot = resolve(options.repositoryRoot);
  await requireCanonicalDirectory(repositoryRoot, "Repository root");
  const actualRepositoryRoot = resolve(
    git(repositoryRoot, ["rev-parse", "--show-toplevel"]).stdout.trim(),
  );
  if (actualRepositoryRoot !== repositoryRoot) {
    throw new Error(
      `Repository root must be the Git top level: ${repositoryRoot}`,
    );
  }
  if (!CLI_VERSION_PATTERN.test(options.cliVersion)) {
    throw new Error(
      `skills-cli-version must be an exact semver, received ${options.cliVersion}`,
    );
  }
  requireCleanRepository(repositoryRoot);
  const skillsRoot = resolveSkillsRoot(repositoryRoot, options.skillsRoot);
  const before = await inspectInventory(skillsRoot, {
    normalizeHashes: options.normalizeLockHashes,
  });
  const scopedPaths = scopedPathsFor(repositoryRoot, skillsRoot);
  const runSkills =
    dependencies.runSkills ??
    ((args, cwd) => defaultSkillsRunner(args, cwd, options.cliVersion));
  const update = await runSkills(
    ["update", "--project", "--yes"],
    skillsRoot,
    options.cliVersion,
  );
  if (update.status !== 0) {
    throw new Error(
      `Project Agent Skills update failed with status ${update.status}`,
    );
  }
  const deletionCheckFailures = parseDeletionCheckFailures(
    update.output ?? "",
  );
  if (deletionCheckFailures.length > 0) {
    throw new Error(
      `Project Agent Skills update could not verify upstream deletions for: ${deletionCheckFailures.join(", ")}`,
    );
  }
  const deletedSkills = parseDeletedSkillWarnings(update.output ?? "");
  if (deletedSkills.length > 0) {
    const repairable =
      options.repairFindSkills &&
      deletedSkills.length === 1 &&
      deletedSkills[0] === "find-skills" &&
      before.names.includes("find-skills");
    if (!repairable) {
      throw new Error(
        `Project inventory is blocked by deleted or renamed upstream skills: ${deletedSkills.join(", ")}`,
      );
    }
    const repair = await runSkills(
      [
        "add",
        FIND_SKILLS_SOURCE,
        "--skill",
        "find-skills",
        "--full-depth",
        "--yes",
      ],
      skillsRoot,
      options.cliVersion,
    );
    if (repair.status !== 0) {
      throw new Error(
        `find-skills full-depth repair failed with status ${repair.status}`,
      );
    }
  }
  const after = await inspectInventory(skillsRoot, {
    normalizeHashes: options.normalizeLockHashes,
  });
  if (
    JSON.stringify(before.names) !== JSON.stringify(after.names) ||
    JSON.stringify(before.projectAuthored) !== JSON.stringify(after.projectAuthored)
  ) {
    throw new Error(
      "Automated refresh changed the project skill inventory; migrate additions, deletions, or renames manually from source evidence",
    );
  }
  const changedIdentities = before.names.filter(
    (name) =>
      JSON.stringify(before.identities[name]) !==
      JSON.stringify(after.identities[name]),
  );
  if (changedIdentities.length > 0) {
    throw new Error(
      `Automated refresh changed source identity for existing skills: ${changedIdentities.join(", ")}`,
    );
  }

  const changedPaths = parseChangedPaths(repositoryRoot);
  const outsideScope = changedPaths.filter(
    (path) => !isScopedPath(path, scopedPaths),
  );
  if (outsideScope.length > 0) {
    throw new Error(
      `Skills refresh changed files outside its generated scope: ${outsideScope.join(", ")}`,
    );
  }
  const projectAuthoredPaths = projectAuthoredPathsFor(
    repositoryRoot, skillsRoot, before.projectAuthored,
  );
  const projectAuthoredChanges = changedPaths.filter((path) =>
    isScopedPath(path, projectAuthoredPaths),
  );
  if (projectAuthoredChanges.length > 0) {
    throw new Error(
      `Skills refresh changed project-authored skills: ${projectAuthoredChanges.join(", ")}`,
    );
  }
  await writeAgentsBlock(skillsRoot);
  const agentsPath = agentsPathFor(repositoryRoot, skillsRoot);
  const generatedPaths = parseChangedPaths(repositoryRoot);
  const patchPaths = generatedPaths.includes(agentsPath)
    ? [...scopedPaths, agentsPath]
    : scopedPaths;
  const changed = generatedPaths.length > 0;
  const baseSha = git(repositoryRoot, ["rev-parse", "HEAD"]).stdout.trim();
  await createPatch(repositoryRoot, patchPaths, resolve(options.artifactDirectory), {
    version: 1,
    baseSha,
    changed,
    skillsRoot: toGitPath(relative(repositoryRoot, skillsRoot)) || ".",
  });
  return { baseSha, changed, changedPaths: generatedPaths, scopedPaths };
}

function parseJsonOutput(value, label) {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${error.message}`);
  }
}

export async function publishProjectSkills(options) {
  const repositoryRoot = resolve(options.repositoryRoot);
  await requireCanonicalDirectory(repositoryRoot, "Repository root");
  requireCleanRepository(repositoryRoot);
  git(repositoryRoot, ["check-ref-format", "--branch", options.branch]);
  if (!options.title.trim() || !options.body.trim()) {
    throw new Error("PR title and body must not be empty");
  }
  const artifactDirectory = resolve(options.artifactDirectory);
  const metadata = parseJsonOutput(
    await readFile(join(artifactDirectory, "metadata.json"), "utf8"),
    "Artifact metadata",
  );
  if (
    metadata?.version !== 1 || metadata.changed !== true ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(metadata.baseSha) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(metadata.tree) ||
    metadata.skillsRoot !== (options.skillsRoot ?? ".")
  ) {
    throw new Error("Skills update artifact metadata is invalid");
  }
  const skillsRoot = resolveSkillsRoot(repositoryRoot, options.skillsRoot ?? ".");
  const scopedPaths = scopedPathsFor(repositoryRoot, skillsRoot);
  const agentsPath = agentsPathFor(repositoryRoot, skillsRoot);
  const publishablePaths = [...scopedPaths, agentsPath];
  const currentSha = git(repositoryRoot, ["rev-parse", "HEAD"]).stdout.trim();
  if (currentSha !== metadata.baseSha) {
    throw new Error(
      `Publish checkout does not match refresh base: expected ${metadata.baseSha}, received ${currentSha}`,
    );
  }
  const projectAuthored = await listProjectAuthoredSkills(skillsRoot);
  const projectAuthoredPaths = projectAuthoredPathsFor(
    repositoryRoot, skillsRoot, projectAuthored,
  );
  git(repositoryRoot, [
    "apply", "--index", "--binary", join(artifactDirectory, "skills-update.patch"),
  ]);
  const appliedPaths = parseChangedPaths(repositoryRoot);
  const outsideScope = appliedPaths.filter(
    (path) => !isScopedPath(path, publishablePaths),
  );
  if (outsideScope.length > 0) {
    throw new Error(`Artifact changed files outside its generated scope: ${outsideScope.join(", ")}`);
  }
  const projectAuthoredChanges = appliedPaths.filter((path) =>
    isScopedPath(path, projectAuthoredPaths),
  );
  if (projectAuthoredChanges.length > 0) {
    throw new Error(`Artifact changed project-authored skills: ${projectAuthoredChanges.join(", ")}`);
  }
  if (git(repositoryRoot, ["write-tree"]).stdout.trim() !== metadata.tree) {
    throw new Error("Published tree does not match the snapshot produced by refresh");
  }
  const published = await inspectInventory(skillsRoot);
  if (JSON.stringify(published.projectAuthored) !== JSON.stringify(projectAuthored)) {
    throw new Error("Artifact changed the project-authored skill inventory");
  }
  await requireGeneratedAgentsFile(repositoryRoot, skillsRoot, "Artifact");
  // The verified tree is now a local Git object. Restore the base before switching branches.
  git(repositoryRoot, [
    "restore", "--source=HEAD", "--staged", "--worktree", "--", ...scopedPaths,
    ...(appliedPaths.includes(agentsPath) ? [agentsPath] : []),
  ]);
  const remoteBranchRef = `refs/remotes/origin/${options.branch}`;
  const branchExists =
    git(
      repositoryRoot,
      ["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${options.branch}`],
      { allowFailure: true },
    ).status === 0;
  if (branchExists) {
    git(repositoryRoot, [
      "fetch",
      "--no-tags",
      "origin",
      `refs/heads/${options.branch}:${remoteBranchRef}`,
    ]);
    const ownedPaths = git(repositoryRoot, [
      "diff",
      "--name-only", "-z",
      `${metadata.baseSha}...${remoteBranchRef}`,
      "--",
    ]).stdout
      .split("\0")
      .filter(Boolean);
    const foreignPaths = ownedPaths.filter(
      (path) =>
        !isScopedPath(path, publishablePaths) ||
        isScopedPath(path, projectAuthoredPaths),
    );
    if (foreignPaths.length > 0) {
      throw new Error(
        `Existing PR branch contains files outside the generated scope: ${foreignPaths.join(", ")}`,
      );
    }
    git(repositoryRoot, ["switch", "--create", options.branch, "--track", remoteBranchRef]);
  } else {
    git(repositoryRoot, ["switch", "--create", options.branch, metadata.baseSha]);
  }
  // The branch keeps its own project-authored content, so main's edits never enter the PR.
  git(repositoryRoot, [
    "restore", `--source=${metadata.tree}`, "--staged", "--worktree", "--", ...scopedPaths,
    ...projectAuthoredPaths.map((path) => `:(exclude,literal)${path}`),
  ]);
  // Regenerating on the branch keeps its own text around the block, so main's
  // hand-written AGENTS.md edits never enter the PR.
  if ((await writeAgentsBlock(skillsRoot)).changed) {
    git(repositoryRoot, ["add", "--", agentsPath]);
  }

  const hasCommit =
    git(repositoryRoot, ["diff", "--cached", "--quiet", "--"], {
      allowFailure: true,
    }).status !== 0;
  const existingPullRequests = parseJsonOutput(
    run(
      "gh",
      [
        "pr",
        "list",
        "--state",
        "open",
        "--head",
        options.branch,
        "--json",
        "number,url,isDraft",
        "--limit",
        "2",
      ],
      { cwd: repositoryRoot },
    ).stdout,
    "gh pr list",
  );
  if (!Array.isArray(existingPullRequests) || existingPullRequests.length > 1) {
    throw new Error(
      `Expected at most one open PR for ${options.branch}`,
    );
  }
  // New generated content has not been reviewed, so a pull request someone
  // marked ready goes back to draft, before the push: a failure here leaves the
  // branch as it was, so a rerun still sees new content and tries again. An
  // unchanged rerun adds no commit and leaves a ready pull request alone.
  let returnedToDraft = false;
  if (hasCommit && existingPullRequests.length === 1 && existingPullRequests[0].isDraft === false) {
    run("gh", ["pr", "ready", "--undo", existingPullRequests[0].url], { cwd: repositoryRoot });
    returnedToDraft = true;
  }
  if (hasCommit) {
    git(repositoryRoot, ["config", "user.name", "github-actions[bot]"]);
    git(repositoryRoot, [
      "config",
      "user.email",
      "41898282+github-actions[bot]@users.noreply.github.com",
    ]);
    git(repositoryRoot, ["commit", "--message", options.title]);
    const pushArguments = branchExists
      ? ["push", "origin", `HEAD:refs/heads/${options.branch}`]
      : ["push", "--set-upstream", "origin", options.branch];
    git(repositoryRoot, pushArguments);
  }

  let pullRequestUrl;
  if (existingPullRequests.length === 1) {
    pullRequestUrl = existingPullRequests[0].url;
    run(
      "gh",
      ["pr", "edit", pullRequestUrl, "--title", options.title, "--body", options.body],
      { cwd: repositoryRoot },
    );
  } else {
    pullRequestUrl = run(
      "gh",
      [
        "pr",
        "create",
        "--draft",
        "--head",
        options.branch,
        "--title",
        options.title,
        "--body",
        options.body,
      ],
      { cwd: repositoryRoot },
    ).stdout.trim();
  }
  return {
    headSha: git(repositoryRoot, ["rev-parse", "HEAD"]).stdout.trim(),
    pullRequestUrl,
    pushed: hasCommit,
    returnedToDraft,
  };
}

/**
 * Starts the caller's CI workflow on the refresh branch, for an early signal on
 * the head. A pull request opened with the workflow's own token gets its
 * pull_request runs held for approval, and GitHub allows that token to start a
 * workflow_dispatch run. The dispatched run's checks show on the head commit
 * but are not evaluated for the pull request, so they do not satisfy a required
 * status check; approving the held run does. A head that already has a dispatched run gets no
 * second one, so a rerun is harmless.
 */
export async function dispatchCi(options) {
  const repositoryRoot = resolve(options.repositoryRoot ?? process.cwd());
  const workflow = (options.workflow ?? "").trim();
  if (!workflow) return { dispatched: false, reason: "no ci-workflow input" };
  if (!/^[A-Za-z0-9._-]+\.ya?ml$/.test(workflow)) {
    throw new Error(`ci-workflow must be a workflow file name such as ci.yml, received ${workflow}`);
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(options.headSha ?? "")) {
    throw new Error("dispatch-ci needs the exact head SHA of the refresh branch");
  }
  const existing = parseJsonOutput(
    run(
      "gh",
      [
        "run", "list", "--workflow", workflow, "--branch", options.branch,
        "--event", "workflow_dispatch", "--commit", options.headSha,
        "--json", "databaseId", "--limit", "1",
      ],
      { cwd: repositoryRoot },
    ).stdout,
    "gh run list",
  );
  if (!Array.isArray(existing)) throw new Error("gh run list returned no list");
  if (existing.length > 0) return { dispatched: false, reason: "head already has a dispatched run" };
  // GitHub's run listing filtered by a commit can leave out finished runs for an
  // hour while the commit's check suites still name them, so ask the suites too.
  if (hasDispatchedRunInSuites(options, workflow, repositoryRoot)) {
    return { dispatched: false, reason: "head already has a dispatched run" };
  }
  run("gh", ["workflow", "run", workflow, "--ref", options.branch], { cwd: repositoryRoot });
  return { dispatched: true };
}

function hasDispatchedRunInSuites(options, workflow, repositoryRoot) {
  const repository = options.repository ?? process.env.GH_REPO;
  if (!repository) throw new Error("dispatch-ci needs the repository, as GH_REPO");
  const suites = parseJsonOutput(
    run(
      "gh",
      ["api", `repos/${repository}/commits/${options.headSha}/check-suites?per_page=100`],
      { cwd: repositoryRoot },
    ).stdout,
    "gh api check-suites",
  );
  for (const suite of suites.check_suites ?? []) {
    if (suite.app?.slug !== "github-actions") continue;
    const runs = parseJsonOutput(
      run(
        "gh",
        ["api", `repos/${repository}/actions/runs?check_suite_id=${suite.id}`],
        { cwd: repositoryRoot },
      ).stdout,
      "gh api runs",
    );
    for (const entry of runs.workflow_runs ?? []) {
      const path = String(entry.path ?? "").split("@")[0];
      if (entry.event === "workflow_dispatch" && path.endsWith(`/${workflow}`)) return true;
    }
  }
  return false;
}

const BLOCKED_TITLE_PREFIX = "Project Agent Skills refresh is blocked";
const RUNBOOK_URL =
  "https://github.com/frostney/known-good-route/blob/main/maintain-project-skills/references/project-skills-runbook.md";

export function blockedIssueTitle(branch) {
  return `${BLOCKED_TITLE_PREFIX} (${branch})`;
}

/** The fix to offer for a failure, from the message the failing step wrote. */
export function blockedFix(failure) {
  const reason = failure.reason ?? "";
  if (/could not verify upstream deletions/.test(reason)) {
    return [
      "The skills CLI could not check one of the locked sources for upstream deletions, so the refresh stopped rather than guess. No skill is known to be deleted.",
      "Read the message above for the named skills, check that their source repositories are reachable and still exist, then run the workflow again from the Actions tab. If it keeps failing, follow the runbook's diagnosis for an incomplete upstream check, and migrate a skill only once its source history shows it was deleted or renamed.",
      `See [Diagnose a failed run](${RUNBOOK_URL}#diagnose-a-failed-run).`,
    ].join("\n\n");
  }
  if (/deleted or renamed upstream|changed the project skill inventory/.test(reason)) {
    return [
      "Upstream deleted, renamed or folded a skill this project locks, so the scheduled refresh stops instead of discarding it.",
      "Migrate it with `/known-good-route:maintain-project-skills`: it reads the lock entry, checks the source repository's history for what replaced the skill, and removes the old copy and adds the replacement with the pinned skills CLI. Do not edit the copies or the lock by hand.",
      `The steps are in the runbook under [Migrate a deleted or renamed skill](${RUNBOOK_URL}#migrate-a-deleted-or-renamed-skill).`,
    ].join("\n\n");
  }
  if (failure.job === "checks") {
    return [
      "The draft pull request is up to date, but its CI could not be started on the refresh branch.",
      "Check that the workflow named by `ci-workflow` exists on the default branch, declares `workflow_dispatch`, and that the caller grants `actions: write`. Run it by hand from the Actions tab on the refresh branch meanwhile.",
    ].join("\n\n");
  }
  return [
    "Read the failing step's log in the run linked above, then follow the matching branch of the runbook under "
      + `[Diagnose a failed run](${RUNBOOK_URL}#diagnose-a-failed-run).`,
  ].join("");
}

/**
 * Opens, updates or closes the one issue that says the refresh is blocked.
 * failures is the list of {job, reason} for the jobs that failed; an empty
 * list means every job passed or was skipped.
 */
export async function reportRun(options) {
  const repositoryRoot = resolve(options.repositoryRoot ?? process.cwd());
  const title = blockedIssueTitle(options.branch);
  const open = parseJsonOutput(
    run(
      "gh",
      [
        "issue", "list", "--state", "open", "--author", "app/github-actions",
        "--search", `${title} in:title`, "--json", "number,title", "--limit", "1000",
      ],
      { cwd: repositoryRoot },
    ).stdout,
    "gh issue list",
  );
  if (!Array.isArray(open)) throw new Error("gh issue list returned no list");
  const existing = open.filter((issue) => issue.title === title);
  if (options.failures.length === 0) {
    for (const issue of existing) {
      run(
        "gh",
        [
          "issue", "close", String(issue.number), "--reason", "completed",
          "--comment", `The refresh ran to the end on ${options.runUrl}, so it is no longer blocked.`,
        ],
        { cwd: repositoryRoot },
      );
    }
    return { action: existing.length > 0 ? "closed" : "none" };
  }
  const body = [
    `The scheduled project Agent Skills refresh for \`${options.branch}\` did not finish, so this project's skill copies stop getting updates until it is fixed.`,
    "",
    `Run: ${options.runUrl}`,
    "",
    ...options.failures.flatMap((failure) => [
      `### Failed: ${failure.job}`,
      "",
      "```text",
      String(failure.reason || "The step wrote no message; open the run log.")
        .replaceAll("`".repeat(3), "'".repeat(3)).slice(0, 1500),
      "```",
      "",
      blockedFix(failure),
      "",
    ]),
    "This issue closes itself when the refresh next runs to the end.",
  ].join("\n");
  if (existing.length > 0) {
    run("gh", ["issue", "edit", String(existing[0].number), "--body", body], { cwd: repositoryRoot });
    return { action: "updated", number: existing[0].number };
  }
  run("gh", ["issue", "create", "--title", title, "--body", body], { cwd: repositoryRoot });
  return { action: "opened" };
}

function parseArguments(argv) {
  const command = argv[0];
  const values = {};
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    values[key] = value;
    index += 1;
  }
  return { command, values };
}

function booleanInput(value, label) {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${label} must be true or false`);
}

// A failing composite action exposes no outputs, but the job environment
// outlives it, so the workflow's next step reads the message from here.
async function appendFailureReason(message) {
  if (!process.env.GITHUB_ENV) return;
  const delimiter = `KGR_EOF_${randomBytes(8).toString("hex")}`;
  await writeFile(
    process.env.GITHUB_ENV,
    `KGR_FAILURE_REASON<<${delimiter}\n${message.slice(0, 1500)}\n${delimiter}\n`,
    { flag: "a" },
  );
}

function appendOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) return;
  const safeValue = String(value).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return writeFile(process.env.GITHUB_OUTPUT, `${name}=${safeValue}\n`, { flag: "a" });
}

export async function main(argv = process.argv.slice(2)) {
  const { command, values } = parseArguments(argv);
  const repositoryRoot = values["repository-root"] ?? process.cwd();
  if (command === "refresh") {
    const result = await refreshProjectSkills({
      artifactDirectory: values["artifact-directory"],
      cliVersion: values["cli-version"],
      normalizeLockHashes: booleanInput(
        values["normalize-lock-hashes"],
        "normalize-lock-hashes",
      ),
      repairFindSkills: booleanInput(
        values["repair-find-skills"],
        "repair-find-skills",
      ),
      repositoryRoot,
      skillsRoot: values["skills-root"],
    });
    await appendOutput("changed", result.changed);
    await appendOutput("source_sha", result.baseSha);
    return;
  }
  if (command === "publish") {
    const result = await publishProjectSkills({
      artifactDirectory: values["artifact-directory"],
      body: process.env.KGR_PR_BODY ?? "",
      branch: values.branch,
      repositoryRoot,
      skillsRoot: values["skills-root"] ?? ".",
      title: process.env.KGR_PR_TITLE ?? "",
    });
    await appendOutput("head_sha", result.headSha);
    await appendOutput("pr_url", result.pullRequestUrl);
    return;
  }
  if (command === "dispatch-ci") {
    const result = await dispatchCi({
      branch: values.branch,
      headSha: values["head-sha"],
      repositoryRoot,
      workflow: process.env.KGR_CI_WORKFLOW ?? "",
    });
    process.stdout.write(
      result.dispatched
        ? `Started ${process.env.KGR_CI_WORKFLOW} on ${values.branch}\n`
        : `No CI dispatched: ${result.reason}\n`,
    );
    return;
  }
  if (command === "report") {
    const jobs = ["refresh", "publish", "checks"].map((job) => ({
      job,
      result: process.env[`KGR_${job.toUpperCase()}_RESULT`] ?? "skipped",
      reason: process.env[`KGR_${job.toUpperCase()}_REASON`] ?? "",
    }));
    if (jobs.some((entry) => entry.result === "cancelled")) {
      process.stdout.write("The run was cancelled; the blocked-refresh issue is left as it is.\n");
      return;
    }
    const result = await reportRun({
      branch: values.branch,
      failures: jobs.filter((entry) => entry.result === "failure"),
      repositoryRoot,
      runUrl: process.env.KGR_RUN_URL ?? "",
    });
    process.stdout.write(`Blocked-refresh issue: ${result.action}\n`);
    return;
  }
  if (command === "write-agents-block" || command === "verify-agents-block") {
    const root = resolveSkillsRoot(resolve(repositoryRoot), values["skills-root"] ?? ".");
    if (command === "write-agents-block") {
      const { changed, path } = await writeAgentsBlock(root);
      process.stdout.write(`${path} skills block ${changed ? "written" : "is up to date"}\n`);
      return;
    }
    const { inSync, path } = await verifyAgentsBlock(root);
    if (!inSync) {
      throw new Error(`${path} skills block is stale; run update-project-skills.mjs write-agents-block`);
    }
    process.stdout.write(`${path} skills block is up to date\n`);
    return;
  }
  if (command === "validate") {
    const root = resolveSkillsRoot(resolve(repositoryRoot), values["skills-root"]);
    await inspectInventory(root, {
      normalizeHashes: booleanInput(
        values["normalize-lock-hashes"] ?? "false", "normalize-lock-hashes",
      ),
    });
    return;
  }
  throw new Error(`Unknown command: ${String(command)}`);
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`project-skills-update: ${message}\n`);
    await appendFailureReason(message);
    process.exitCode = 1;
  }
}
