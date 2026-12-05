import type { ReactNode } from 'react';
import { DartboardIcon, ExitIcon, SettingsIcon, StatisticsIcon } from './AppIcons';

function RuleIcon({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

const icons: Record<string, ReactNode> = {
  mode: <DartboardIcon />,
  startScore: <RuleIcon><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></RuleIcon>,
  doubleIn: <RuleIcon><path d="M13 5h6v14h-6M3 12h12m-4-4 4 4-4 4" /></RuleIcon>,
  doubleOut: <ExitIcon />,
  legsToWinSet: <RuleIcon><path d="M6 21V4m0 1c5-5 8 4 13 0v9c-5 4-8-5-13 0M3 21h7" /></RuleIcon>,
  setsToWinMatch: <RuleIcon><path d="M8 4h8v6a4 4 0 0 1-8 0V4Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 2v5m-4 1h8" /></RuleIcon>,
  checkoutHelp: <RuleIcon><path d="M5 6h6v5h5v7m-3-3 3 3 3-3" /><circle cx="5" cy="6" r="1.5" fill="var(--dartbrain-surface)" /></RuleIcon>,
  bull: <RuleIcon><circle cx="12" cy="12" r="7" /><path d="M12 2v6m0 8v6M2 12h6m8 0h6" /></RuleIcon>,
  stats: <StatisticsIcon />,
};

const labels: Record<string, string> = {
  startScore: 'Startpunktzahl',
  doubleIn: 'Startregel',
  doubleOut: 'Abschlussregel',
};

export function localSettingTitle(setting: string, label: string) {
  return labels[setting] ?? label;
}

export function LocalSettingLabel({ setting, label, hint }: { setting: string; label: string; hint?: string }) {
  return <span className="local-match-settings__label">
    <span className="local-match-settings__icon" aria-hidden="true">{icons[setting] ?? <SettingsIcon />}</span>
    <span className="local-match-settings__text">
      {localSettingTitle(setting, label)}
      {hint && <span className="local-match-settings__hint" aria-hidden="true">{hint}</span>}
    </span>
  </span>;
}
