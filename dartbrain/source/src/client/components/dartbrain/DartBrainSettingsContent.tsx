import { useEffect, useState, type ReactNode } from 'react';
import { deferredComponent } from '../DeferredComponent';
import { startVisiblePolling } from '../../lib/visiblePolling';
import {
  Alert, Button, Group, NativeSelect, NumberInput, PasswordInput, Stack, Switch, Tabs, Text, TextInput,
} from '@mantine/core';
import type { BindingChoice, BoardBinding, DisplayNames } from '../../../shared/backup';
import { BindingSelector } from './BoardBinding';
import { AppearanceControl } from '../AppearanceControl';
import { PageHeader } from '../PageHeader';
import type { IpadCameraAction } from '../IpadCameraPanel';
import { loadSettings, saveSettings } from '../../lib/scorerStorage';
import { advanceSeconds, MAX_ADVANCE_SECONDS, saveAdvanceSeconds, savePlayPreference, usePlayPreference } from '../../lib/playPreferences';
import { mqttEventTypes, type MqttAutomation, type MqttEventType } from '../../../shared/mqttAutomation';
import { errorText, jsonOptions, SettingsError, settingsRequest } from './settingsApi';
import { LocalAlternativeModelFiles } from './LocalAlternativeModelFiles';

const TrainingEditor = deferredComponent(async () => ({ default: (await import('./TrainingEditor')).TrainingEditor }));
const EffectsEditor = deferredComponent(async () => ({ default: (await import('./EffectsEditor')).EffectsEditor }));
const CallerSettings = deferredComponent(async () => ({ default: (await import('./CallerSettings')).CallerSettings }));
const BackupEditor = deferredComponent(async () => ({ default: (await import('./BackupEditor')).BackupEditor }));
const SessionLogEditor = deferredComponent(async () => ({ default: (await import('./SessionLogEditor')).SessionLogEditor }));

const tabs = [
  ['play', 'Spiel'], ['camera', 'Kamera'], ['model', 'Modell'], ['training', 'Training'],
  ['effects', 'Treffer-Effekte'], ['caller', 'Caller'], ['mqtt', 'Home Assistant'], ['appearance', 'Darstellung'], ['logging', 'Log'], ['backup', 'Sicherung'],
] as const;
export type SettingsSection = (typeof tabs)[number][0];

interface BrokerSettings {
  enabled: boolean;
  host: string;
  port: number;
  tls: boolean;
  username: string;
  hasPassword: boolean;
  topic: string;
  visitTopic: string;
  transport?: 'websocket';
  path?: string;
  automation: MqttAutomation;
  activity: { sent: number; skipped: number };
  binding: BoardBinding;
  names: DisplayNames;
  status: 'disabled' | 'connecting' | 'connected' | 'disconnected';
}

const statusLabels = {
  disabled: 'Ausgeschaltet', connecting: 'Verbindet …', connected: 'Verbunden',
  disconnected: 'Getrennt', unavailable: 'Status nicht verfügbar',
} as const;

const eventLabels: Record<MqttEventType, [string, string]> = {
  dart_hit: ['Einzelner Dart', 'Feld, Punkte, Wurfnummer und Spieler'],
  visit_finalized: ['Aufnahme abgeschlossen', 'Gewertete Summe und korrigierte Würfe'],
  bust: ['Bust', 'Eine Aufnahme überwirft oder endet mit ungültigem Checkout'],
  leg_won: ['Leg gewonnen', 'Sieger und Nummer des Legs'],
  set_won: ['Satz gewonnen', 'Sieger und Nummer des Satzes'],
  match_won: ['Match gewonnen', 'Sieger der Partie'],
  player_changed: ['Spielerwechsel', 'Wer jetzt an der Reihe ist'],
  visit_corrected: ['Korrektur & Rückgängig', 'Änderungen an einer offenen Aufnahme'],
  new_match: ['Neues Match', 'Spieler und Regeln der Partie'],
};

function brokerUrl(settings: BrokerSettings): string {
  if (!settings.host) return '';
  const scheme = settings.transport === 'websocket' ? (settings.tls ? 'wss' : 'ws') : (settings.tls ? 'mqtts' : 'mqtt');
  const host = settings.host.includes(':') ? `[${settings.host}]` : settings.host;
  return `${scheme}://${host}:${settings.port}${settings.path ?? ''}`;
}

function brokerAddress(text: string) {
  if (!text.trim()) return { host: '', port: 1883, tls: false, transport: 'tcp' as const };
  const parsed = new URL(text.trim());
  const ports: Record<string, number> = { 'mqtt:': 1883, 'mqtts:': 8883, 'ws:': 80, 'wss:': 443 };
  if (!Object.hasOwn(ports, parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Bitte eine MQTT- oder WebSocket-Adresse ohne Zugangsdaten eingeben.');
  }
  const websocket = parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
  return { host: parsed.hostname, port: parsed.port ? Number(parsed.port) : ports[parsed.protocol],
    tls: parsed.protocol === 'mqtts:' || parsed.protocol === 'wss:', transport: websocket ? 'websocket' : 'tcp',
    ...(websocket && { path: parsed.pathname }) };
}

export interface DartBrainSettingsProps {
  section?: SettingsSection;
  onClose: () => void;
  ipadCamera?: IpadCameraAction;
  layoutControls?: ReactNode;
  onOpenCameras?: () => void;
}

export function DartBrainSettings({ section = 'play', onClose, ipadCamera, layoutControls, onOpenCameras }: DartBrainSettingsProps) {
  const [active, setActive] = useState<SettingsSection>(section);
  const [opened, setOpened] = useState(() => new Set([section]));
  const [model, setModel] = useState(() => loadSettings().model);
  const autoAdvance = usePlayPreference('advance');
  const confirmCameraCheckout = usePlayPreference('confirmCameraCheckout');
  const [delay, setDelay] = useState<number | string>(advanceSeconds);
  const autoCamera = usePlayPreference('autoCamera');
  const cameraButton = ipadCamera && <Button variant="default" disabled={ipadCamera.disabled} onClick={() => { onClose(); ipadCamera.onClick(); }}>
    {ipadCamera.label}
  </Button>;
  const cameraMenuButton = onOpenCameras
    ? <Button variant="default" onClick={() => { onClose(); onOpenCameras(); }}>Kameramenü öffnen</Button>
    : cameraButton;

  return <Stack className="app-page dartbrain-settings__page" gap="md" data-testid="dartbrain-settings-page">
    <PageHeader title="Einstellungen" onBack={onClose} backLabel="Zurück" />
    <Tabs className="dartbrain-settings__layout" classNames={{ panel: 'dartbrain-settings__panel' }} value={active} onChange={value => {
      const selected = tabs.find(([key]) => key === value)?.[0];
      if (!selected) return;
      setActive(selected);
      setOpened(previous => new Set([...previous, selected]));
    }}>
      <Tabs.List className="dartbrain-settings__tabs" aria-label="Einstellungsbereiche">
        {tabs.map(([value, label]) => <Tabs.Tab key={value} value={value}>{label}</Tabs.Tab>)}
      </Tabs.List>
      <Tabs.Panel value="play"><section className="dartbrain-settings__section">
        <Switch label="Kamera-Checkout zuerst prüfen"
          description="Bei lokalen X01-Partien Kamera-Finishes vor dem Siegereffekt bestätigen. Ist die Option aus, folgt direkt die Rundenübersicht nach dem Effekt."
          checked={confirmCameraCheckout}
          onChange={event => savePlayPreference('confirmCameraCheckout', event.currentTarget.checked)} />
        <Switch label="Nach drei Darts automatisch weiter"
          checked={autoAdvance} onChange={event => savePlayPreference('advance', event.currentTarget.checked)} />
        <NumberInput label="Wartezeit (Sekunden)" description="Zeit zum Prüfen und Korrigieren."
          disabled={!autoAdvance} value={delay} min={1} max={MAX_ADVANCE_SECONDS} allowDecimal={false} w={220}
          onChange={value => {
            setDelay(value);
            if (typeof value === 'number') saveAdvanceSeconds(value);
          }} onBlur={() => setDelay(advanceSeconds())} />
      </section></Tabs.Panel>
      <Tabs.Panel value="camera"><section className="dartbrain-settings__section">
        <Switch label="Letzte Kamera beim Spielstart verbinden" description={loadSettings().camera || 'Wähle die Kamera einmal am Board aus.'}
          checked={autoCamera} onChange={event => savePlayPreference('autoCamera', event.currentTarget.checked)} />
        {cameraMenuButton}
      </section></Tabs.Panel>
      <Tabs.Panel value="model"><Stack>
        <section className="dartbrain-settings__section">
          <NativeSelect label="Erkennungsmodell" description="DartBrain-Modell für Kalibrierung und automatische Erkennung."
            value={model} data={[{ value: 's_960', label: '960 px' }, { value: 's_1280', label: '1280 px' }]}
            onChange={event => { const selected = event.currentTarget.value; setModel(saveSettings({ model: selected }).model);
              window.dispatchEvent(new CustomEvent('dartbrain-camera-model', { detail: selected })); }} />
        </section>
        <section className="dartbrain-settings__section">
          <Stack gap="xs">
            <Text component="h2" fw={700} m={0}>Spitzendetektoren</Text>
            <Text size="sm">Wähle im Kameramenü unter „Spitzendetektor dieser Kamera“ dartscribe oder ein hier importiertes Modell. DartBrain wertet die Würfe. Das Zusatzmodell liefert eine zweite Schätzung der Trefferposition.</Text>
          </Stack>
          {active === 'model' && <LocalAlternativeModelFiles expanded />}
          <Group>{cameraMenuButton}</Group>
        </section>
      </Stack></Tabs.Panel>
      <Tabs.Panel value="training">{opened.has('training') && <TrainingEditor />}</Tabs.Panel>
      <Tabs.Panel value="effects">{opened.has('effects') && <EffectsEditor active={active === 'effects'} />}</Tabs.Panel>
      <Tabs.Panel value="caller">{opened.has('caller') && <section className="dartbrain-settings__section"><CallerSettings /></section>}</Tabs.Panel>
      <Tabs.Panel value="mqtt">{opened.has('mqtt') && <MqttSettings />}</Tabs.Panel>
      <Tabs.Panel value="appearance"><Stack><section className="dartbrain-settings__section"><AppearanceControl gallery /></section>{layoutControls}</Stack></Tabs.Panel>
      <Tabs.Panel value="logging">{opened.has('logging') && <SessionLogEditor active={active === 'logging'} />}</Tabs.Panel>
      <Tabs.Panel value="backup">{opened.has('backup') && <BackupEditor />}</Tabs.Panel>
    </Tabs>
  </Stack>;
}

function MqttSettings() {
  const [broker, setBroker] = useState<BrokerSettings | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void settingsRequest<BrokerSettings>('/mqtt', { signal: controller.signal }).then(({ data, etag }) => {
      if (controller.signal.aborted) return;
      setBroker(data);
      setEtag(etag);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason : new Error(errorText(reason)));
    });
    return () => controller.abort();
  }, [retry]);

  if (error instanceof SettingsError && error.status === 401) {
    return <Alert color="yellow" role="alert" title="Gerätefreigabe für MQTT erforderlich">
      <Stack gap="xs">
        <Text size="sm">Trage die IP-Adresse dieses Geräts in Home Assistant unter Einstellungen → Apps → DartBrain → Konfiguration bei <code>settings_clients</code> ein.</Text>
        <Text size="sm">Starte die DartBrain-App neu. Öffne DartBrain anschließend über die direkte HTTPS-Adresse mit der LAN-IP deines Home-Assistant-Rechners.</Text>
      </Stack>
    </Alert>;
  }
  if (error) return <Stack gap="sm">
    <Alert color="red" role="alert">{error.message}</Alert>
    <Button onClick={() => setRetry(value => value + 1)}>Erneut versuchen</Button>
  </Stack>;
  if (!broker) return <Text role="status">Einstellungen werden geladen …</Text>;
  return <BrokerEditor initial={broker} initialEtag={etag} />;
}

function BrokerEditor({ initial, initialEtag }: {
  initial: BrokerSettings; initialEtag: string | null;
}) {
  const [broker, setBroker] = useState(initial);
  const [binding, setBinding] = useState<BindingChoice>('keep');
  const [etag, setEtag] = useState(initialEtag);
  const [status, setStatus] = useState<keyof typeof statusLabels>(initial.status);
  const [url, setUrl] = useState(() => brokerUrl(initial));
  const [activity, setActivity] = useState(initial.activity);
  const [password, setPassword] = useState('');
  const [removePassword, setRemovePassword] = useState(false);
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Poll the live connection without replacing an operator's unsaved edits.
  useEffect(() => {
    const poll = startVisiblePolling(async signal => {
      try {
        const result = await settingsRequest<BrokerSettings>('/mqtt', { signal });
        if (!signal.aborted) { setStatus(result.data.status); setActivity(result.data.activity); }
      } catch (reason) {
        if (!signal.aborted) setStatus('unavailable');
        throw reason;
      }
    }, 5000);
    return poll.stop;
  }, []);

  async function submit(action: 'save' | 'test') {
    setError('');
    setFeedback('');
    setBusy(action);
    try {
      let address;
      try { address = brokerAddress(url); } catch { throw new Error('Bitte eine gültige Broker-URL mit mqtt://, mqtts://, ws:// oder wss:// eingeben.'); }
      if ((broker.enabled || action === 'test') && !address.host) throw new Error('Bitte die Broker-URL eingeben.');
      const body = {
        ...address, bindThisBoard: binding === 'this', enabled: broker.enabled, automation: broker.automation,
        username: broker.username, topic: broker.topic.trim(), visitTopic: broker.visitTopic.trim(),
        ...(removePassword || password ? { password: removePassword ? '' : password } : {}),
      };
      if (action === 'test') {
        await settingsRequest('/mqtt/test', jsonOptions('POST', body));
        setFeedback('Verbindung zum Broker erfolgreich.');
      } else {
        const result = await settingsRequest<BrokerSettings>('/mqtt', jsonOptions('PUT', body, etag));
        setBroker(result.data);
        setBinding('keep');
        setStatus(result.data.status);
        setUrl(brokerUrl(result.data));
        setEtag(result.etag);
        setPassword('');
        setRemovePassword(false);
        setFeedback('MQTT-Einstellungen gespeichert.');
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void submit('save'); }}>
      <fieldset disabled={busy !== null} style={{ border: 0, margin: 0, padding: 0 }}>
        <Stack>
          <section className="dartbrain-settings__section">
          <Text component="h3" fw={700} m={0}>MQTT-Verbindung</Text>
          <Switch label="MQTT aktivieren" checked={broker.enabled}
            onChange={(e) => setBroker({ ...broker, enabled: e.currentTarget.checked })} />
          <BindingSelector feature="MQTT" binding={broker.binding} names={broker.names} choice={binding} onChange={setBinding}
            onRename={names => setBroker(previous => ({ ...previous, names }))} />
          <Text size="sm" role="status">{statusLabels[status]} · {activity.sent} gesendet · {activity.skipped} übersprungen</Text>
          <TextInput label="MQTT-Broker-URL" placeholder="mqtt://192.168.1.10:1883"
            value={url} onChange={event => setUrl(event.currentTarget.value)} />
          <TextInput label="Benutzername" autoComplete="off" value={broker.username}
            onChange={(e) => setBroker({ ...broker, username: e.currentTarget.value })} />
          <PasswordInput label="Passwort" autoComplete="new-password" disabled={removePassword}
            description={broker.hasPassword ? 'Gespeichert. Für eine Änderung ein neues Passwort eingeben.' : undefined}
            value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
          {broker.hasPassword && <Switch label="Gespeichertes Passwort entfernen" checked={removePassword}
            onChange={(e) => setRemovePassword(e.currentTarget.checked)} />}
          <TextInput label="Basis-Topic" required value={broker.automation.baseTopic}
            onChange={event => setBroker({ ...broker, automation: { ...broker.automation, baseTopic: event.currentTarget.value } })} />
          <details><summary>Bisherige MQTT-Topics</summary><Stack mt="xs">
            <TextInput label="Treffer-Topic" required value={broker.topic} onChange={event => setBroker({ ...broker, topic: event.currentTarget.value })} />
            <TextInput label="Aufnahme-Topic" value={broker.visitTopic} onChange={event => setBroker({ ...broker, visitTopic: event.currentTarget.value })} />
          </Stack></details>
            <Button type="button" variant="default" loading={busy === 'test'} onClick={() => void submit('test')}>
              Verbindung testen
            </Button>
          </section>
          <section className="dartbrain-settings__section">
            <Text component="h3" fw={700} m={0}>Ereignisse senden</Text>
            {mqttEventTypes.map(type => <Switch key={type} className="dartbrain-settings__switch" labelPosition="left"
              label={eventLabels[type][0]} description={eventLabels[type][1]} checked={broker.automation.events[type]}
              onChange={event => setBroker({ ...broker, automation: { ...broker.automation,
                events: { ...broker.automation.events, [type]: event.currentTarget.checked } } })} />)}
          </section>
          <section className="dartbrain-settings__section">
            <Text component="h3" fw={700} m={0}>Spielstand & Einrichtung</Text>
            <Switch label="Laufender Spielstand" labelPosition="left" className="dartbrain-settings__switch" checked={broker.automation.state}
              description="Aktive Spieler, Restpunkte, Darts, Legs und Sätze als JSON."
              onChange={event => setBroker({ ...broker, automation: { ...broker.automation, state: event.currentTarget.checked } })} />
            <Switch label="Home Assistant Discovery" labelPosition="left" className="dartbrain-settings__switch" checked={broker.automation.discovery}
              description="DartBrain als MQTT-Ereignisentität anmelden."
              onChange={event => setBroker({ ...broker, automation: { ...broker.automation, discovery: event.currentTarget.checked } })} />
            <Group>
              <Text size="sm" ff="monospace">{broker.automation.baseTopic}/events · {broker.automation.baseTopic}/state</Text>
              <Button variant="subtle" type="button" onClick={() => {
                void navigator.clipboard.writeText(broker.automation.baseTopic + '/events')
                  .then(() => setFeedback('Ereignis-Topic kopiert.'), () => setError('Das Topic konnte nicht kopiert werden.'));
              }}>Ereignis-Topic kopieren</Button>
            </Group>
          </section>
          <Button type="submit" loading={busy === 'save'}>Speichern &amp; anwenden</Button>
          {feedback && <Text role="status" size="sm">{feedback}</Text>}
          {error && <Alert role="alert" color="red">{error}</Alert>}
        </Stack>
      </fieldset>
    </form>
  );
}
