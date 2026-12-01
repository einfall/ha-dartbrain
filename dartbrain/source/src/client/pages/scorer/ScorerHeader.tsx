import { AppShell, Group } from '@mantine/core';
import type { PropsWithChildren } from 'react';
import { HomeButton } from '../../components/HomeButton';
import { Wordmark } from '../../components/Wordmark';

export function ScorerHeader({ children }: PropsWithChildren) {
  return <AppShell.Header bg="var(--dartbrain-header-bg)" withBorder>
    <Group h="100%" px="md" justify="space-between" gap="sm" wrap="nowrap">
      <Wordmark />
      <Group gap="xs" wrap="nowrap" miw={0}>
        {children}
        <HomeButton />
      </Group>
    </Group>
  </AppShell.Header>;
}
