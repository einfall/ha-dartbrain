import type { ReactNode } from 'react';
import { ActionIcon, Group, Paper, Title } from '@mantine/core';

/** Shared heading for ordinary pages. Back follows the page's own navigation contract. */
export function PageHeader({ title, onBack, backLabel = 'Zurück zur Startseite', children }: {
  title: string;
  onBack: () => void;
  backLabel?: string;
  children?: ReactNode;
}) {
  return <Paper component="header" withBorder radius="lg" className="page-header" data-testid="page-header">
    <Group gap="sm" wrap="nowrap" className="page-header__title">
      <ActionIcon size={44} variant="subtle" aria-label={backLabel} title={backLabel} onClick={onBack}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m11 5-7 7 7 7M4 12h16" />
        </svg>
      </ActionIcon>
      <Title order={1} size="h2" c="var(--dartbrain-accent)">{title}</Title>
    </Group>
    {children && <Group gap="xs" className="page-header__actions">{children}</Group>}
  </Paper>;
}
