import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

// The Node major that CI installs (`node-version` in the workflows) and that
// the probes and fixtures check for. A test keeps the two the same. The
// stack-program fixture's own environment test (stack-program.ts) pins it too,
// in case content that calibration hashes, so change both together.
export const requiredNodeMajor = 24;

// Whether `node --version` output is the required major.
export const isRequiredNode = (version: string) => new RegExp(`^v${requiredNodeMajor}\\.`).test(version.trim());

type Where = { env?: Record<string, string | undefined>; home?: string; brewPrefixes?: string[] };

async function versionOf(node: string) {
  try {
    const p = Bun.spawn([node, "--version"], { stdout: "pipe", stderr: "ignore" });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    const version = out.trim();
    return code === 0 && /^v\d+\./.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

// The binary a version manager's shim runs. A shim finds its tool by the name it
// is called by, which the sandbox's resolved path does not keep.
async function behindShim(node: string) {
  const p = Bun.spawn([node, "-p", "process.execPath"], { stdout: "pipe", stderr: "ignore" });
  const path = (await new Response(p.stdout).text()).trim();
  return isAbsolute(path) ? path : node;
}

// Installs under a version manager's directory whose name starts with the
// major, newest first: v24.19.0 before v24.9.1.
async function installs(directory: string, binary: (name: string) => string) {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return [];
  }
  const parts = (name: string) => name.replace(/^v/, "").split(".").map(Number);
  return names
    .filter((name) => new RegExp(`^v?${requiredNodeMajor}(\\.\\d+)*$`).test(name))
    .sort((a, b) => {
      const [x, y] = [parts(a), parts(b)];
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      return 0;
    })
    .map((name) => binary(join(directory, name)));
}

// Where nvm, fnm, mise, asdf, Volta and Homebrew keep a Node of the required
// major: the first runnable one, newest first within each, in that order.
async function managedNodes({ env = process.env, home = homedir(), brewPrefixes = ["/opt/homebrew", "/usr/local"] }: Where) {
  const nvm = env.NVM_DIR ?? join(home, ".nvm");
  const xdg = env.XDG_DATA_HOME ?? join(home, ".local", "share");
  const lists = await Promise.all([
    installs(join(nvm, "versions", "node"), (d) => join(d, "bin", "node")),
    installs(join(env.FNM_DIR ?? join(xdg, "fnm"), "node-versions"), (d) => join(d, "installation", "bin", "node")),
    installs(join(home, "Library", "Application Support", "fnm", "node-versions"), (d) => join(d, "installation", "bin", "node")),
    installs(join(env.MISE_DATA_DIR ?? join(xdg, "mise"), "installs", "node"), (d) => join(d, "bin", "node")),
    installs(join(env.ASDF_DATA_DIR ?? join(home, ".asdf"), "installs", "nodejs"), (d) => join(d, "bin", "node")),
    installs(join(env.VOLTA_HOME ?? join(home, ".volta"), "tools", "image", "node"), (d) => join(d, "bin", "node")),
  ]);
  return [
    ...lists.flat(),
    ...brewPrefixes.map((prefix) => join(prefix, "opt", `node@${requiredNodeMajor}`, "bin", "node")),
  ];
}

/**
 * The Node the probes and fixtures run: `KGR_NODE_BIN` when set, else the
 * `node` on PATH when it is the required major, else one a version manager or
 * Homebrew installed. Fails with one message naming what it found otherwise,
 * so a machine whose default Node is newer runs the gate without a PATH change.
 */
export async function findNode(where: Where = {}): Promise<string> {
  const env = where.env ?? process.env;
  if (env.KGR_NODE_BIN) {
    const found = await versionOf(env.KGR_NODE_BIN);
    if (found && isRequiredNode(found)) return behindShim(env.KGR_NODE_BIN);
    throw new Error(
      `KGR_NODE_BIN is ${env.KGR_NODE_BIN} (${found ?? "not a runnable node"}); point it at a Node ${requiredNodeMajor}, the version CI uses.`,
    );
  }
  const onPath = Bun.which("node", env.PATH === undefined ? {} : { PATH: env.PATH });
  const pathNode = onPath ? await versionOf(onPath) : undefined;
  if (onPath && pathNode && isRequiredNode(pathNode)) return behindShim(onPath);
  for (const candidate of await managedNodes(where)) {
    const version = await versionOf(candidate);
    if (version && isRequiredNode(version)) return candidate;
  }
  throw new Error(
    `These checks need Node ${requiredNodeMajor}, the version CI uses. The node on PATH is ${onPath ? `${onPath} (${pathNode ?? "not runnable"})` : "missing"}, and no Node ${requiredNodeMajor} was found under nvm, fnm, mise, asdf, Volta or Homebrew. Install Node ${requiredNodeMajor} with one of them, or set KGR_NODE_BIN to its node binary.`,
  );
}

let cached: Promise<string> | undefined;
/** `findNode` for this process's environment, looked up once. */
export const node24 = () => (cached ??= findNode());
