import type { EffectRule } from './dartEffects';
import type { LocalProfile, ProfileMatchResult } from './profiles';
import type { MqttAutomation } from './mqttAutomation';

export interface BackupProfile extends LocalProfile {
  modifiedAt: number | null;
  matches: ProfileMatchResult[];
}
export interface BackupMqtt {
  enabled: boolean;
  tls: boolean;
  host: string;
  port: number;
  username: string;
  topic: string;
  visitTopic: string;
  needsPassword: boolean;
  transport?: 'websocket';
  path?: string;
  automation?: MqttAutomation;
}
export interface BackupSettings {
  mqtt: BackupMqtt;
  effects: { rules: EffectRule[] };
  training: { enabled: boolean };
}
export interface DartBrainBackup {
  format: 'dartbrain-backup';
  version: 1;
  exportedAt: number;
  profiles: BackupProfile[];
  settings: BackupSettings;
  assets: Array<{ url: string; kind: 'visual' | 'sound'; data: string }>;
  /** Added by the exporting browser, never interpreted as server settings. */
  browserSettings?: unknown;
}
export type BackupMedia = { url: string; kind: 'visual' | 'sound' };
export interface BackupManifest extends Omit<DartBrainBackup, 'version' | 'assets'> {
  version: 2;
  includesMedia: boolean;
  assets: BackupMedia[];
}
/** Version 3 marks partial exports explicitly; older apps reject rather than restore omitted sections. */
export interface SelectiveBackupManifest extends Omit<BackupManifest, 'version' | 'settings'> {
  version: 3;
  sections: { effects: boolean; settings: boolean };
  settings: Partial<BackupSettings>;
}
export interface BackupExportSelection { profileIds: string[]; effects: boolean; settings: boolean; includeMedia: boolean }
export interface BackupCatalog {
  profiles: Array<{ id: string; name: string; matches: number }>;
  effectRules: number;
  mediaCount: number;
}
export type ZipBackupManifest = BackupManifest | SelectiveBackupManifest;
export type PortableBackup = DartBrainBackup | ZipBackupManifest;
export type BoardBinding = 'this' | 'other' | 'unassigned';
export type BindingChoice = 'keep' | 'this';
export interface DisplayNames { owner: string | null; current: string | null }
export function boardBinding(owner: string | null, current: string | null): BoardBinding {
  return !owner ? 'unassigned' : owner === current ? 'this' : 'other';
}
// Limit for the manifest or a legacy JSON document. Binary ZIP media are stored separately.
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
export type ProfileChoice = 'keep' | 'import' | 'skip';
export interface BackupPreviewProfile {
  id: string;
  name: string;
  modifiedAt: number | null;
  hasLocalId: boolean;
  localName: string | null;
  conflictingName: string | null;
  localModifiedAt: number | null;
  status: 'new' | 'newer' | 'older' | 'same' | 'different' | 'name_conflict';
  suggested: ProfileChoice;
  matches: number;
  replaceTarget: { id: string; name: string; matches: number } | null;
}
export interface BackupPreview {
  revision: string;
  profiles: BackupPreviewProfile[];
  settings: { mqtt: boolean; effects: boolean; training: boolean };
  mediaCount: number;
  missingMedia: number;
  effectRules: number;
  bindings: { mqtt: BoardBinding; training: BoardBinding };
  names: { mqtt: DisplayNames; training: DisplayNames };
}
export interface BackupApplied {
  importedProfiles: number;
  importedMatches: number;
  settingsApplied: boolean;
  effectsApplied: boolean;
  replacedProfiles: number;
}
