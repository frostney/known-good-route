export const EVAL_RECORD_BEGIN: string;
export const EVAL_RECORD_END: string;
export const DEFAULT_INSTRUCTION_PATHS: string[];

export function compileGlob(pattern: string): RegExp;
export function parsePathPatterns(raw: string | undefined | null): string[];
export function parseLineList(raw: string | undefined | null): string[];
export function matchInstructionPaths(files: string[], patterns: string[]): string[];
export function extractEvalRecordBlock(prBody: string | undefined | null): {
  found: boolean;
  record?: unknown;
  error?: string;
};
export function computeRecordDigest(record: Record<string, unknown>): string;
export function checkInstructionEval(options: {
  repositoryRoot: string;
  baseSha: string;
  headSha: string;
  prBody: string;
  patterns?: string[];
  requireAllPass?: boolean;
  requiredCases?: string[];
}): {
  ok: boolean;
  skipped: boolean;
  changedInstructionFiles: string[];
  record?: Record<string, unknown>;
  errors: string[];
  message?: string;
};
