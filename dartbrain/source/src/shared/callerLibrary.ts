export interface CallerSource {
  id: string;
  name: string;
  type: 'url' | 'zip' | 'import';
  baseUrl?: string;
  downloadUrl?: string;
}
export interface CallerFile {
  id: string;
  /** Original basename, for the library and effect picker. */
  name: string;
  url: string;
  bytes: number;
  sha256: string;
  mime: 'audio/mpeg' | 'audio/wav';
}
export interface CallerManifest {
  version: 1;
  id: string;
  name: string;
  revision: string;
  installedAt: number;
  files: CallerFile[];
  /** Normalized triggers: 0..180, s1..t20, bull, outside, busted, gameon, gameshot, etc. Values are file IDs. */
  triggers: Record<string, string[]>;
}
export interface CallerManifestSummary {
  version: 1;
  id: string;
  name: string;
  revision: string;
  installedAt: number;
  fileCount: number;
  totalBytes: number;
}
export interface CallerJob {
  id: string;
  callerId: string;
  status: 'queued' | 'running' | 'completed' | 'error';
  operation: 'download' | 'import';
  total: number;
  completed: number;
  downloaded: number;
  missing: number;
  bytes: number;
  errors: string[];
  startedAt?: number;
  finishedAt?: number;
}
export interface CallerLibraryEntry {
  source: CallerSource;
  manifest: CallerManifestSummary | null;
  job: CallerJob | null;
}
export interface CallerLibraryState { callers: CallerLibraryEntry[] }
export const CALLER_API_PREFIX = '/api/dartbrain/callers';
export const CALLER_MAX_ZIP_BYTES = 64 * 1024 * 1024;
export const CALLER_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const CALLER_MAX_PACKAGE_BYTES = 128 * 1024 * 1024;
export const CALLER_MAX_FILES = 12000;
export const validCallerId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);
