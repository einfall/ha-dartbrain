import { tipDetectorLabels, validTipDetector } from '../../../shared/vision/detectorSettings';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Group, NativeSelect, Paper, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import type { SessionLogEvent, SessionLogSession, SessionLogStatus } from '../../../shared/sessionLog';
import { CollectionModal as Modal } from './CollectionModal';
import { collectionImageUrl } from './collectionApi';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';

const PAGE_SIZE = 200;
const DISPLAY_LIMIT = 1000;
const EXPORT_PATH = '/api/dartbrain/logging/export';
const date = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  fractionalSecondDigits: 3,
});
const sourceLabels: Record<SessionLogEvent['source'], string> = {
  game: 'Spiel und Punkte', camera: 'Kamera und Erkennung', images: 'Bilder', system: 'System',
};
const eventLabels: Record<string, string> = {
  'match.started': 'Partie gestartet', 'match.finished': 'Partie beendet', 'match.closed': 'Spielsession geschlossen',
  'match.changed': 'Spielstand aktualisiert', 'match.transition': 'Punkte und Spielverlauf',
  'match.restored': 'Spielsession wiederhergestellt', 'match.logging-started': 'Logging für laufende Partie gestartet',
  'dart.accepted': 'Wurf gewertet', 'dart.corrected': 'Wurf korrigiert', 'dart.slot-edited': 'Wurfplatz korrigiert',
  'dart.undone': 'Wurf rückgängig', 'dart.rejected': 'Wurf abgelehnt', 'visit.submitted': 'Aufnahme abgeschlossen',
  'score.report': 'Kameraerkennung eingetroffen', 'score.report-rejected': 'Kameraerkennung verworfen',
  'camera.state': 'Kamerazustand', 'camera.connected': 'Kamera verbunden', 'camera.disconnected': 'Kameraverbindung getrennt',
  'camera.unpaired': 'Kamerakopplung aufgehoben', 'camera.roster': 'Zugeordnete Kameras',
  'image.capture-requested': 'Kamerabild angefordert', 'image.saved': 'Kamerabild gespeichert',
  'image.upload-expired': 'Verspätete Bildübertragung verworfen', 'image.upload-not-saved': 'Bild nicht gespeichert',
  'image.requested': 'Bild angefordert', 'image.received': 'Bild gespeichert',
  'image.failed': 'Bildübertragung fehlgeschlagen', 'image.uploaded': 'Bild übernommen',
  'logging.enabled': 'Logging eingeschaltet', 'logging.disabled': 'Logging ausgeschaltet', 'logging.changed': 'Logging-Einstellung geändert',
  'vision.scan-start': 'Erkennung gestartet', 'vision.scan-result': 'Erkennung abgeschlossen',
  'vision.scan-decision': 'Erkennungsentscheidung', 'vision.scan-error': 'Fehler beim Erkennen',
  'vision.scan-skipped': 'Erkennung übersprungen', 'vision.error': 'Fehler bei der Erkennung',
  'vision.model-status': 'Erkennungsmodell', 'vision.motion-settled': 'Kamerabild ist ruhig',
  'vision.tip-report': 'Erkannte Dartspitzen gemeldet', 'camera.track': 'Kamerabild-Spur', 'camera.stop': 'Kamera beendet',
  'score.first-dart-views-reconciled': 'Abweichende Kamerapositionen als ein Wurf gewertet',
  'score.extra-tip-deferred': 'Zusätzliche Spitze wird nachgeprüft',
  'score.extra-tip-confirmed': 'Zusätzliche Spitze von der zweiten Kamera bestätigt',
  'frame.dart-still': 'Trefferbild vorbereitet', 'frame.dart-still.error': 'Trefferbild fehlgeschlagen',
  'camera.model-selected': 'Kameramodell ausgewählt', 'camera.calibration-confirmed': 'Kalibrierung bestätigt',
  'capture.telemetry-dropped': 'Diagnoseereignisse ausgelassen',
  'logging.events-dropped': 'Protokolleinträge wegen voller Warteschlange ausgelassen',
};
interface EventPage { events: SessionLogEvent[]; nextCursor: number; truncated: boolean }
interface SessionPage { sessions: SessionLogSession[]; truncated?: boolean }

const byteLabel = (bytes: number) => bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1024 / 1024).toFixed(1) + ' MiB';
const sessionStates: Record<string, string> = { in_progress: 'läuft', finished: 'beendet', closed: 'geschlossen', paused: 'pausiert', waiting: 'wartet' };
const sessionState = (state: string) => sessionStates[state] ?? state;
const validTime = (at: number) => Number.isFinite(at) && !Number.isNaN(new Date(at).getTime());
const timeLabel = (at: number) => validTime(at) ? date.format(at) : 'Zeit unbekannt';

function summaryOf(details: Record<string, unknown>) {
  const fields: Array<[string, string]> = [
    ['playerName', 'Spieler'], ['cameraName', 'Kamera'], ['label', 'Feld'], ['points', 'Punkte'],
    ['decision', 'Entscheidung'], ['ms', 'Erkennung ms'], ['confidence', 'Sicherheit'],
    ['reason', 'Grund'], ['status', 'Status'], ['throwId', 'Wurf'], ['dartId', 'Dart'], ['captureId', 'Aufnahme'],
  ];
  const lines = fields.flatMap(([key, label]) => {
    const value = details[key];
    if (typeof value !== 'string' && typeof value !== 'number') return [];
    if (key === 'ms' && typeof value === 'number') return ['Erkennung: ' + value.toFixed(1) + ' ms'];
    if (key === 'confidence' && typeof value === 'number') return ['Sicherheit: ' + (value * 100).toFixed(1) + ' %'];
    return [label + ': ' + String(value).slice(0, 180)];
  });
  const record = (input: unknown) => input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
  const score = record(details.score);
  if (score && typeof score.label === 'string') lines.unshift(score.label + (typeof score.points === 'number' ? ' · ' + score.points + ' Punkte' : ''));
  const detection = record(details.detection);
  if (detection && typeof detection.confidence === 'number') lines.push('Sicherheit: ' + (detection.confidence * 100).toFixed(1) + ' %');
  const before = record(details.before), after = record(details.after);
  if (before && after && typeof before.label === 'string' && typeof after.label === 'string') {
    lines.unshift(before.label + ' → ' + after.label + (typeof after.points === 'number' ? ' · ' + after.points + ' Punkte' : ''));
  }
  return lines.slice(0, 4).join(' · ');
}

function recognitionOf(details: Record<string, unknown>) {
  const detection = details.detection as { recognition?: Record<string, unknown> } | undefined;
  const reported = details.recognition;
  const hit = detection?.recognition ?? (Array.isArray(reported) ? reported.length === 1 ? reported[0] : undefined : reported as Record<string, unknown> | undefined);
  const model = hit?.model ?? details.model;
  const active = hit?.tipDetector ?? details.tipDetector;
  const selected = details.selectedTipDetector;
  const queried = hit?.tipDetectorQueried ?? details.tipDetectorQueried;
  const percent = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
    ? ' · ' + new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 }).format(value) : '';
  const main = model === 's_960' || model === 's_1280' ? 'Hauptmodell DartBrain ' + model.slice(2) + percent(hit?.confidence) : '';
  const supplemental = validTipDetector(active) && active !== 'dartbrain' ? active
    : validTipDetector(selected) && selected !== 'dartbrain' ? selected : undefined;
  const secondary = supplemental ? 'Zusatzmodell ' + tipDetectorLabels[supplemental]
    + (percent(hit?.tipConfidence) || (queried === false ? ' · nicht ausgewertet' : '')) : '';
  return [main, secondary].filter(Boolean).join(' / ');
}

function imageRefs(details: Record<string, unknown>) {
  return [...new Set([details.imageId, ...(Array.isArray(details.imageIds) ? details.imageIds : [])]
    .filter((id): id is string => typeof id === 'string' && /^[a-z0-9_-]{1,120}$/i.test(id)))].slice(0, 8);
}

function mergedEvents(current: SessionLogEvent[], incoming: SessionLogEvent[]) {
  return [...new Map([...current, ...incoming].map(event => [event.id, event])).values()].sort((a, b) => a.id - b.id);
}

function LogEvent({ event, onImage }: { event: SessionLogEvent; onImage: (id: string) => void }) {
  const summary = summaryOf(event.details);
  const recognition = recognitionOf(event.details);
  return <Paper component="li" className="session-log__event" withBorder p="sm" radius="md" data-event-type={event.type}>
    <details>
      <summary>
        <Group justify="space-between" gap="xs">
          <Text component="time" dateTime={validTime(event.at) ? new Date(event.at).toISOString() : undefined} size="xs" c="dimmed">{timeLabel(event.at)}</Text>
          <Badge variant="light" size="sm">{sourceLabels[event.source] ?? event.source}</Badge>
        </Group>
        <Text fw={650} size="sm">{eventLabels[event.type] ?? event.type.replace(/[._-]/g, ' ')}</Text>
        {summary && <Text size="xs" className="session-log__summary">{summary}</Text>}
        {recognition && <Text size="xs" className="session-log__summary">{recognition}</Text>}
      </summary>
      <Stack gap="xs" mt="sm">
        <Text size="xs" c="dimmed">Ereignis #{event.id} · {event.type}{event.matchId ? ' · Spiel ' + event.matchId : ''}</Text>
        <pre className="session-log__details">{JSON.stringify(event.details, null, 2)}</pre>
        {imageRefs(event.details).map(id => <Button key={id} className="session-log__image-link" size="xs" variant="default" onClick={() => onImage(id)}>
          Originalbild öffnen · {id}
        </Button>)}
      </Stack>
    </details>
  </Paper>;
}

/** A bounded live window; pausing this view never changes server recording. */
export function SessionLogEditor({ active }: { active: boolean }) {
  const [status, setStatus] = useState<SessionLogStatus>();
  const [sessions, setSessions] = useState<SessionLogSession[]>([]);
  const [sessionListLimited, setSessionListLimited] = useState(false);
  const [selected, setSelected] = useState('all');
  const [events, setEvents] = useState<SessionLogEvent[]>([]);
  const [live, setLive] = useState(true);
  const [follow, setFollow] = useState(true);
  const viewport = useRef<HTMLDivElement>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [limited, setLimited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [metadataError, setMetadataError] = useState('');
  const [eventsError, setEventsError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [source, setSource] = useState('all');
  const [query, setQuery] = useState('');
  const [image, setImage] = useState<string>();
  const [imageError, setImageError] = useState(false);
  const cursor = useRef(0);
  const eventWindow = useRef<SessionLogEvent[]>([]);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const oldest = useRef(0);
  oldest.current = events[0]?.id ?? 0;
  const olderRequest = useRef<AbortController | null>(null);

  function resetWindow() {
    olderRequest.current?.abort();
    cursor.current = 0;
    eventWindow.current = [];
    setEvents([]);
    setOlderBusy(false);
    setHasOlder(false);
    setLimited(false);
    setLoading(true);
    setEventsError('');
    setRefresh(value => value + 1);
  }
  function selectSession(id: string) {
    selectedRef.current = id;
    setSelected(id);
    resetWindow();
  }

  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    let pending = false;
    async function readMetadata() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const [config, list] = await Promise.all([
          settingsRequest<SessionLogStatus>('/logging', { signal: request.signal }),
          settingsRequest<SessionPage>('/logging/sessions', { signal: request.signal }),
        ]);
        if (!request.signal.aborted) {
          setStatus(config.data);
          setSessions(list.data.sessions);
          setSessionListLimited(!!list.data.truncated);
          setMetadataError('');
        }
      } catch (reason) { if (!request.signal.aborted) setMetadataError(errorText(reason)); }
      finally { pending = false; }
    }
    void readMetadata();
    const timer = window.setInterval(() => void readMetadata(), 5000);
    return () => { request.abort(); window.clearInterval(timer); };
  }, [active, refresh]);

  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    let pending = false;
    async function readEvents() {
      if (pending || document.hidden || (!live && cursor.current > 0)) return;
      pending = true;
      try {
        // Catch up a burst without rendering an unbounded page or waiting for one interval per batch.
        for (let batch = 0; batch < 4; batch++) {
          const initial = cursor.current === 0;
          const params = new URLSearchParams({ after: String(cursor.current), limit: String(PAGE_SIZE) });
          if (selected !== 'all') params.set('matchId', selected);
          const reply = await settingsRequest<EventPage>('/logging/events?' + params, { signal: request.signal });
          if (request.signal.aborted || selectedRef.current !== selected) return;
          cursor.current = Math.max(cursor.current, reply.data.nextCursor);
          if (initial) setHasOlder(reply.data.truncated);
          const all = mergedEvents(eventWindow.current, reply.data.events);
          if (all.length > DISPLAY_LIMIT) { setLimited(true); setHasOlder(true); }
          eventWindow.current = all.slice(-DISPLAY_LIMIT);
          setEvents(eventWindow.current);
          setEventsError('');
          if (initial || !reply.data.truncated || !reply.data.events.length) break;
        }
      } catch (reason) { if (!request.signal.aborted) setEventsError(errorText(reason)); }
      finally { if (!request.signal.aborted) setLoading(false); pending = false; }
    }
    void readEvents();
    const timer = live ? window.setInterval(() => void readEvents(), 2000) : undefined;
    return () => { request.abort(); if (timer !== undefined) window.clearInterval(timer); };
  }, [active, selected, live, refresh]);
  useEffect(() => () => olderRequest.current?.abort(), []);
  useEffect(() => {
    if (follow && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [events, follow]);

  async function toggleLogging(enabled: boolean) {
    setBusy(true); setMetadataError(''); setNotice('');
    try {
      const result = await settingsRequest<SessionLogStatus>('/logging', jsonOptions('PUT', { enabled }));
      setStatus(result.data);
      setNotice(enabled ? 'Logging ist für alle Spielsessions eingeschaltet.' : 'Logging ist ausgeschaltet. Vorhandene Protokolle bleiben erhalten.');
      setRefresh(value => value + 1);
    } catch (reason) { setMetadataError(errorText(reason)); }
    finally { setBusy(false); }
  }

  async function loadOlder() {
    if (!oldest.current || olderBusy) return;
    setLive(false);
    setFollow(false);
    setOlderBusy(true); setEventsError('');
    const scope = selected;
    const request = new AbortController();
    olderRequest.current?.abort(); olderRequest.current = request;
    try {
      const params = new URLSearchParams({ before: String(oldest.current), limit: String(PAGE_SIZE) });
      if (scope !== 'all') params.set('matchId', scope);
      const reply = await settingsRequest<EventPage>('/logging/events?' + params, { signal: request.signal });
      if (!request.signal.aborted && selectedRef.current === scope) {
        const all = mergedEvents(reply.data.events, eventWindow.current);
        if (all.length > DISPLAY_LIMIT) setLimited(true);
        eventWindow.current = all.slice(0, DISPLAY_LIMIT);
        setEvents(eventWindow.current);
        setHasOlder(reply.data.truncated);
        window.requestAnimationFrame(() => {
          if (selectedRef.current === scope && viewport.current) viewport.current.scrollTop = 0;
        });
      }
    } catch (reason) { if (!request.signal.aborted) setEventsError(errorText(reason)); }
    finally { if (!request.signal.aborted) setOlderBusy(false); }
  }

  const filtered = useMemo(() => {
    const text = query.trim().toLocaleLowerCase('de-DE');
    return events.filter(event => (source === 'all' || event.source === source) && (!text ||
      (event.type + ' ' + JSON.stringify(event.details) + ' ' + (event.matchId ?? '')).toLocaleLowerCase('de-DE').includes(text)));
  }, [events, source, query]);
  const exportParams = new URLSearchParams();
  if (selected !== 'all') exportParams.set('matchId', selected);
  const selectedSession = sessions.find(session => session.matchId === selected);
  const error = metadataError || eventsError || status?.error;

  return <Stack gap="md" className="session-log">
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {!status && !metadataError && <Text role="status">Logging-Einstellungen werden geladen …</Text>}
    {status && <section className="dartbrain-settings__section">
      <Group justify="space-between" gap="sm">
        <Title order={3} size="h5">Spielsessions protokollieren</Title>
        <Switch label={'Logging: ' + (status.enabled ? 'Ja' : 'Nein')} aria-label="Logging" checked={status.enabled} disabled={busy}
          onChange={event => void toggleLogging(event.currentTarget.checked)} />
      </Group>
      <Text size="xs" c="dimmed">{status.sessionCount} Spielsessions · {status.eventCount} Ereignisse · {byteLabel(status.bytes)}
        {status.enabled && !status.available ? ' · derzeit nicht verfügbar' : ''}</Text>
      <details className="session-log__scope">
        <summary>Umfang und Aufbewahrung</summary>
        <Text size="sm" mt="xs">Logging gilt für alle Partien auf diesem DartBrain-Server und bleibt nach einem Neustart erhalten.
          Würfe, Erkennungen, Bild-Zuordnungen, Korrekturen und Punkte können anschließend gemeinsam geprüft werden.
          Originalfotos sind nur verfügbar, wenn die Bildsammlung sie gespeichert hat. Logging allein startet keine Kamera und keine Bildaufnahme.</Text>
        <Text size="xs" c="dimmed" mt="xs">Aufbewahrung: bis zu {status.retentionDays} Tage. Speicherbudget für Ereignisse: {byteLabel(status.maxBytes)}.
          Älteste Protokolle werden automatisch entfernt.</Text>
      </details>
      {status.droppedEvents > 0 && <Alert color="yellow" role="status">{status.droppedEvents} Ereignisse konnten nicht gespeichert werden.
        Das betroffene Protokoll ist unvollständig.</Alert>}
      {!status.available && <Text size="sm" c="red">Logging ist technisch nicht verfügbar; das Spiel kann weiterlaufen.</Text>}
    </section>}
    {notice && <Text size="sm" role="status">{notice}</Text>}
    <NativeSelect label="Spielsitzung" value={selected} onChange={event => selectSession(event.currentTarget.value)}
      data={[{ value: 'all', label: 'Alle Sitzungen' }, ...sessions.map(session => ({ value: session.matchId,
        label: timeLabel(session.startedAt) + ' · ' + (session.players.join(' / ') || session.mode || 'Partie') + ' · ' + session.eventCount + ' Ereignisse',
      }))]} />
    {sessionListLimited && <Text size="xs" c="dimmed">Die Auswahl zeigt die 500 jüngsten Spielsessions. Der Gesamtexport enthält alle aufbewahrten Einträge.</Text>}
    {selectedSession && <Text size="xs" c="dimmed">Spiel {selectedSession.matchId} · {sessionState(selectedSession.status)} · Letztes Ereignis {timeLabel(selectedSession.lastEventAt)}</Text>}
    <Group justify="space-between" gap="sm">
      <Group gap="xs">
        <Button variant="light" onClick={() => {
          if (!live) { resetWindow(); setFollow(true); }
          setLive(value => !value);
        }}>{live ? 'Live-Ansicht pausieren' : 'Live-Ansicht fortsetzen'}</Button>
        <Button variant="default" onClick={() => { resetWindow(); setLive(true); setFollow(true); }}>Neueste Ereignisse</Button>
      </Group>
      <Button component="a" variant="default" href={EXPORT_PATH + (exportParams.size ? '?' + exportParams : '')}>
        {selected === 'all' ? 'Gesamtes Log exportieren' : 'Sitzungslog exportieren'}
      </Button>
    </Group>
    <Text size="sm" fw={600}>{live ? 'Live-Ansicht aktiv' : 'Live-Ansicht pausiert'}
      {' · '}{filtered.length} von {events.length} angezeigten Ereignissen</Text>
    {!live && <Text size="xs" c="dimmed">Die Live-Ansicht pausiert nur dieses Fenster. {status?.enabled ? 'Logging läuft weiter.' : 'Logging bleibt ausgeschaltet.'}</Text>}
    <div className="session-log__filters">
      <NativeSelect label="Bereich" value={source} onChange={event => setSource(event.currentTarget.value)}
        data={[{ value: 'all', label: 'Alle Bereiche' }, ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))]} />
      <TextInput label="Angezeigte Einträge durchsuchen" value={query} placeholder="Wurf, Kamera, Bild oder Punkte …"
        onChange={event => setQuery(event.currentTarget.value)} />
    </div>
    <Group justify="space-between" gap="xs">
      <Switch size="xs" label="Neue Einträge verfolgen" checked={follow} onChange={event => setFollow(event.currentTarget.checked)} />
      <Button size="xs" variant="subtle" loading={olderBusy} disabled={!hasOlder}
        onClick={() => void loadOlder()}>Ältere Einträge laden</Button>
      {(limited || events.length >= DISPLAY_LIMIT) && <Text size="xs" c="dimmed">Die Anzeige umfasst höchstens {DISPLAY_LIMIT} Einträge. Ältere Einträge lassen sich weiter laden; „Neueste Ereignisse“ führt zum Live-Stand zurück.</Text>}
    </Group>
    <Text size="xs" c="dimmed">Neueste Einträge stehen unten. Die Detailansicht enthält Wurf-, Kamera- und Bild-IDs, soweit verfügbar.
      Der JSONL-Export enthält alle aufbewahrten Ereignisse der Auswahl, unabhängig von Suchfilter und Anzeigegrenze.</Text>
    {loading && <Text role="status">Ereignisse werden geladen …</Text>}
    {!loading && !events.length && <Text c="dimmed">Noch keine protokollierten Ereignisse für diese Auswahl.</Text>}
    {!!events.length && !filtered.length && <Text c="dimmed">Keine angezeigten Ereignisse passen zum Filter.</Text>}
    <div className="session-log__viewport" ref={viewport} role="region" aria-label="Log-Ereignisse">
      <ol className="session-log__events" aria-label="Sitzungsereignisse">
        {filtered.map(event => <LogEvent key={event.id} event={event} onImage={id => { setImageError(false); setImage(id); }} />)}
      </ol>
    </div>
    {image && <Modal stackId="session-log-image" opened centered size="lg" title="Gespeichertes Originalbild" aria-label="Gespeichertes Originalbild"
      onClose={() => setImage(undefined)} closeButtonProps={{ 'aria-label': 'Originalbild schließen' }}>
      <Stack>
        <Text size="xs">Bild-ID: {image}</Text>
        {imageError ? <Alert color="yellow">Dieses Originalbild ist nicht mehr verfügbar oder wurde nicht für diese Spielanzeige gespeichert.</Alert>
          : <img src={collectionImageUrl(image)} alt="Unverändertes gespeichertes Kamerabild" onError={() => setImageError(true)}
              style={{ width: '100%', maxHeight: '65dvh', objectFit: 'contain' }} />}
      </Stack>
    </Modal>}
  </Stack>;
}
