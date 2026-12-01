import { ActionIcon } from '@mantine/core';
import { HomeIcon } from './AppIcons';

export function HomeButton({ onHome = () => window.location.assign('/') }: { onHome?: () => void }) {
  return <ActionIcon type="button" size="lg" variant="default" aria-label="Startseite" title="Startseite" onClick={onHome}>
    <HomeIcon />
  </ActionIcon>;
}
