import { deferredComponent } from '../DeferredComponent';
export type { SettingsSection, DartBrainSettingsProps } from './DartBrainSettingsContent';

/** Opening the settings dialog is the first point that needs any of its editors. */
export const DartBrainSettings = deferredComponent(async () => ({ default: (await import('./DartBrainSettingsContent')).DartBrainSettings }));
