import { Text } from '@mantine/core';

const date = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function LastPlayed({ lastPlayedAt }: { lastPlayedAt: number | null | undefined }) {
  const valid = typeof lastPlayedAt === 'number' && Number.isFinite(lastPlayedAt) && lastPlayedAt >= 0 &&
    !Number.isNaN(new Date(lastPlayedAt).getTime());
  return <Text size="xs" c="dimmed" data-testid="profile-last-played" title="Letztes abgeschlossenes Spiel in der gespeicherten Historie">
    {valid ? <>Zuletzt gespielt: <time dateTime={new Date(lastPlayedAt).toISOString()}>{date.format(lastPlayedAt)}</time></>
      : lastPlayedAt === null ? 'Noch kein abgeschlossenes Spiel' : 'Spieldatum nicht verfügbar'}
  </Text>;
}
