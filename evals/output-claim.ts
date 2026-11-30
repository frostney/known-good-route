import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { observeProcess, processIdentity, type ProcessIdentity } from "./process-identity.ts";

export const ownerFile = "owner.json";
type Owner = ProcessIdentity & { host: string };

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

async function recordedOwner(directory: string): Promise<Owner | undefined> {
  try {
    const owner = JSON.parse(await readFile(join(directory, ownerFile), "utf8"));
    if (Number.isSafeInteger(owner?.pid) && typeof owner.birth === "string" && typeof owner.host === "string") return owner;
  } catch (error) {
    if (errorCode(error) !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  return undefined;
}

// Whether the run that owns a transcripts directory may still be writing it. A
// directory with no readable owner comes from a runner that predates this
// record or from an interrupted claim, and nothing is writing it.
async function ownerMayBeLive(owner: Owner | undefined) {
  if (!owner) return false;
  // A process on another machine cannot be observed from here.
  if (owner.host !== hostname()) return true;
  const observed = await observeProcess(owner.pid);
  return !!observed && !observed.terminal && observed.birth === owner.birth;
}

/**
 * Claims `<output>.transcripts` for this process. The directory appears with
 * its owner record already inside it, so another run never sees it unowned.
 * One left by a run that stopped before its first checkpoint is moved aside,
 * with its contents, to `<output>.transcripts.interrupted-<time>`; one whose
 * owner is still running is refused.
 */
export async function claimTranscripts(output: string, now: () => Date = () => new Date()) {
  const transcripts = `${output}.transcripts`;
  const owner: Owner = { ...(await processIdentity(process.pid)), host: hostname() };
  const staging = `${transcripts}.claim-${randomUUID()}`;
  await mkdir(staging);
  await writeFile(join(staging, ownerFile), JSON.stringify(owner) + "\n", { flag: "wx" });
  const taken = (error: unknown) => ["EEXIST", "ENOTEMPTY"].includes(errorCode(error) ?? "");
  try {
    try {
      await rename(staging, transcripts);
      return { transcripts };
    } catch (error) {
      if (!taken(error)) throw error;
    }
    const existing = await recordedOwner(transcripts);
    if (await ownerMayBeLive(existing))
      throw new Error(
        `${transcripts} belongs to a run that is still going (process ${existing!.pid} on ${existing!.host === owner.host ? "this machine" : "another machine"}); wait for it to finish or choose a new --output path.`,
      );
    const aside = `${transcripts}.interrupted-${now().toISOString().replace(/[:.]/g, "-")}`;
    let setAside: string | undefined = aside;
    try {
      await rename(transcripts, aside);
    } catch (error) {
      // Another run moved it first; the rename below decides which run owns the path.
      if (errorCode(error) !== "ENOENT") throw error;
      setAside = undefined;
    }
    try {
      await rename(staging, transcripts);
    } catch (error) {
      if (taken(error)) throw new Error(`Another run claimed ${transcripts} at the same time; choose a new --output path.`);
      throw error;
    }
    return { transcripts, setAside };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
