import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findNode, requiredNodeMajor } from "./node-runtime.ts";

// A fake node that prints a version, at `path`.
const fakeNode = async (path: string, version: string) => {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, `#!/bin/sh\necho ${version}\n`);
  await chmod(path, 0o755);
  return path;
};
const withHome = async (body: (home: string, pathDir: string) => Promise<void>) => {
  const home = await mkdtemp(join(tmpdir(), "kgr-node-runtime-"));
  try {
    await body(home, join(home, "path-bin"));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
};
const where = (home: string, pathDir: string, env: Record<string, string> = {}) => ({
  home,
  brewPrefixes: [join(home, "brew")],
  env: { PATH: `${pathDir}:/usr/bin:/bin`, ...env },
});

test("a newer default node is passed over for the newest Node 24 a version manager installed", async () => {
  await withHome(async (home, pathDir) => {
    await fakeNode(join(pathDir, "node"), "v26.8.1");
    await fakeNode(join(home, ".nvm/versions/node/v22.12.0/bin/node"), "v22.12.0");
    // A plain string sort would pick v24.9.1; the newest is v24.19.0.
    for (const version of ["v24.2.0", "v24.9.1", "v24.10.0"])
      await fakeNode(join(home, `.nvm/versions/node/${version}/bin/node`), version);
    const newest = await fakeNode(join(home, ".nvm/versions/node/v24.19.0/bin/node"), "v24.19.0");
    // A name that is not a version is passed over.
    await fakeNode(join(home, ".nvm/versions/node/v24.99.0-rc.1/bin/node"), "v24.99.0-rc.1");
    expect(await findNode(where(home, pathDir))).toBe(newest);
  });
});

test("each version manager's and Homebrew's Node 24 is found", async () => {
  const layouts: Array<[string, Record<string, string>?]> = [
    [".local/share/fnm/node-versions/v24.1.0/installation/bin/node"],
    ["Library/Application Support/fnm/node-versions/v24.1.0/installation/bin/node"],
    [".local/share/mise/installs/node/24.1.0/bin/node"],
    [".asdf/installs/nodejs/24.1.0/bin/node"],
    [".volta/tools/image/node/24.1.0/bin/node"],
    ["brew/opt/node@24/bin/node"],
    ["custom-nvm/versions/node/v24.1.0/bin/node", { NVM_DIR: "custom-nvm" }],
    ["data/fnm/node-versions/v24.1.0/installation/bin/node", { XDG_DATA_HOME: "data" }],
    ["custom-fnm/node-versions/v24.1.0/installation/bin/node", { FNM_DIR: "custom-fnm" }],
    ["data/mise/installs/node/24.1.0/bin/node", { XDG_DATA_HOME: "data" }],
    ["custom-mise/installs/node/24.1.0/bin/node", { MISE_DATA_DIR: "custom-mise" }],
    ["custom-asdf/installs/nodejs/24.1.0/bin/node", { ASDF_DATA_DIR: "custom-asdf" }],
    ["custom-volta/tools/image/node/24.1.0/bin/node", { VOLTA_HOME: "custom-volta" }],
  ];
  for (const [layout, env = {}] of layouts)
    await withHome(async (home, pathDir) => {
      await fakeNode(join(pathDir, "node"), "v26.8.1");
      const node = await fakeNode(join(home, layout), "v24.1.0");
      const absolute = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, join(home, v)]));
      expect(await findNode(where(home, pathDir, absolute)), layout).toBe(node);
    });
});

test("the first version manager with a runnable Node 24 wins over a newer one under a later manager", async () => {
  await withHome(async (home, pathDir) => {
    await fakeNode(join(pathDir, "node"), "v26.8.1");
    const nvm = await fakeNode(join(home, ".nvm/versions/node/v24.1.0/bin/node"), "v24.1.0");
    await fakeNode(join(home, ".volta/tools/image/node/24.19.0/bin/node"), "v24.19.0");
    expect(await findNode(where(home, pathDir))).toBe(nvm);
    // An nvm Node 24 that cannot run is passed over for the next runnable one.
    await writeFile(nvm, "not a program\n");
    expect(await findNode(where(home, pathDir))).toBe(join(home, ".volta/tools/image/node/24.19.0/bin/node"));
  });
});

test("a Node 24 on PATH is used as it is, and KGR_NODE_BIN wins when it is a Node 24", async () => {
  await withHome(async (home, pathDir) => {
    const onPath = await fakeNode(join(pathDir, "node"), "v24.18.0");
    await fakeNode(join(home, ".nvm/versions/node/v24.19.0/bin/node"), "v24.19.0");
    expect(await findNode(where(home, pathDir))).toBe(onPath);
    const chosen = await fakeNode(join(home, "chosen/node"), "v24.2.0");
    expect(await findNode(where(home, pathDir, { KGR_NODE_BIN: chosen }))).toBe(chosen);
  });
});

test("a version manager's shim stands for the Node it runs", async () => {
  await withHome(async (home, pathDir) => {
    const shim = await fakeNode(join(pathDir, "node"), "v24.18.0");
    await writeFile(shim, `#!/bin/sh\n[ "$1" = --version ] && echo v24.18.0 || echo /managed/node\n`);
    expect(await findNode(where(home, pathDir))).toBe("/managed/node");
  });
});

test("without a Node 24 the gate stops with one message naming what it found", async () => {
  await withHome(async (home, pathDir) => {
    const onPath = await fakeNode(join(pathDir, "node"), "v26.8.1");
    await fakeNode(join(home, ".nvm/versions/node/v22.12.0/bin/node"), "v22.12.0");
    await expect(findNode(where(home, pathDir))).rejects.toThrow(
      `These checks need Node 24, the version CI uses. The node on PATH is ${onPath} (v26.8.1), and no Node 24 was found under nvm, fnm, mise, asdf, Volta or Homebrew. Install Node 24 with one of them, or set KGR_NODE_BIN to its node binary.`,
    );
    await expect(findNode({ ...where(home, pathDir), env: { PATH: join(home, "empty") } })).rejects.toThrow(
      "The node on PATH is missing, and no Node 24 was found",
    );
    await writeFile(join(pathDir, "node"), "not a program\n");
    await expect(findNode(where(home, pathDir))).rejects.toThrow(`The node on PATH is ${onPath} (not runnable)`);
    await expect(findNode(where(home, pathDir, { KGR_NODE_BIN: join(home, "absent") }))).rejects.toThrow(
      `KGR_NODE_BIN is ${join(home, "absent")} (not a runnable node)`,
    );
    const wrong = await fakeNode(join(home, "wrong/node"), "v26.8.1");
    await expect(findNode(where(home, pathDir, { KGR_NODE_BIN: wrong }))).rejects.toThrow(
      `KGR_NODE_BIN is ${wrong} (v26.8.1); point it at a Node 24, the version CI uses.`,
    );
  });
});

test("the Node major the checks require is the one every workflow installs", async () => {
  const workflows = resolve(import.meta.dir, "../.github/workflows");
  let pinned = 0;
  for (const name of await readdir(workflows))
    for (const [, version] of (await Bun.file(join(workflows, name)).text()).matchAll(/node-version:\s*["']?([^"'\s]+)/g)) {
      expect(`${name} ${version}`).toBe(`${name} ${requiredNodeMajor}`);
      pinned++;
    }
  expect(pinned).toBeGreaterThan(0);
});
