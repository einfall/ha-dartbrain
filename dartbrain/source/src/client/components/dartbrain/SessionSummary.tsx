import { Alert, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import type { CollectionSession } from '../../../shared/collection';
import { byteLabel } from './collectionApi';

export function SessionSummary({session}:{session:CollectionSession}) {
  return <Stack gap="xs">
    <Text fw={700}>{session.name} · {session.state==='recording'?'Aufnahme läuft':session.state==='finishing'?'Letzte Perspektiven werden gesichert':'Aufnahme pausiert'}</Text>
    <SimpleGrid cols={{base:2,sm:3}} spacing="xs">
      {[[session.throws,'Würfe'],[session.images,'Kamerabilder'],[session.beforeImages,'Vorherbilder'],
        [session.automatic,'Vom Modell übernommen'],[session.manual,'Manuell bearbeitet'],[byteLabel(session.bytes),'Originalspeicher']].map(([value,label])=>
        <Paper withBorder p="sm" radius="md" key={label}><Text fw={700}>{value}</Text><Text size="xs" c="dimmed">{label}</Text></Paper>)}
    </SimpleGrid>
    <Text size="sm">Letzte Aufnahme: {session.lastCaptureAt?new Date(session.lastCaptureAt).toLocaleString():'noch keine'}</Text>
    {session.goal&&<Text size="sm" role="status">Bildziel: {session.goal.collected} von {session.goal.additional} weiteren Kamerabildern · {session.goal.remaining} offen
      {session.goal.overshoot>0?` · ${session.goal.overshoot} zusätzliche Perspektiven bereits ausgelöster Aufnahmen`:''}</Text>}
    {session.reason&&<Alert color="yellow" role="status">{session.reason}</Alert>}
  </Stack>;
}
