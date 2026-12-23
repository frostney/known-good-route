export const EVAL_RECORD_BEGIN: string;
export const EVAL_RECORD_END: string;
export const DEFAULT_INSTRUCTION_PATHS: string[];
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const VALID_EFFORTS: readonly Effort[];
export const MODEL_RE: RegExp;

export function compileGlob(pattern: string): RegExp;
export function parseLineList(raw: string | undefined | null): string[];
export function parsePathPatterns(raw: string | undefined | null): string[];
export function parseBooleanInput(
  raw: string | undefined | null,
  name: string,
  fallback?: boolean,
): boolean;
export function matchInstructionPaths(files: string[], patterns: string[]): string[];
export function coversChangedFile(
  changedFile: string,
  mode: string,
  evaluatedPaths: string[],
): boolean;
export function extractEvalRecordBlock(prBody: string | undefined | null): {
  found: boolean;
  record?: unknown;
  error?: string;
};
export function gateFailures(
  record: Record<string, unknown>,
  requireAllPass?: boolean,
): string[];
export function computeRecordDigest(record: Record<string, unknown>): string;
export function checkInstructionEval(options: {
  repositoryRoot: string;
  baseSha: string;
  headSha: string;
  prBody: string;
  patterns?: string[];
  requireAllPass?: boolean;
  requiredCases?: string[];
  expectedComparisonMode?: string;
}): {
  ok: boolean;
  skipped: boolean;
  changedInstructionFiles: string[];
  record?: Record<string, unknown>;
  errors: string[];
  message?: string;
};
