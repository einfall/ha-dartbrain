import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Group, NativeSelect, NumberInput, Paper, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import type { CollectionImage, CollectionSession } from '../../../shared/collection';
import { comparisonArchiveImage, comparisonModelName, comparisonModels, comparisonReferences, compareModels, type ComparisonImage, type ComparisonModelKey, type ComparisonModelResult } from '../../vision/modelComparison';
import { comparisonPercentile } from '../../vision/modelComparisonMetrics';
import { getAvailableAlternativeModels, type LocalAlternativeModelKey } from '../../vision/localAlternativeModels';
import { collectionImageUrl } from './collectionApi';
import { LocalAlternativeModelFiles } from './LocalAlternativeModelFiles';
import { errorText, settingsRequest } from './settingsApi';
import './modelComparison.css';

const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const display = (value: number | null) => value === null ? '–' : decimal.format(value);

async function archivedImages(sessionId: string, signal: AbortSignal) {
  const selected: ComparisonImage[] = [];
  const ids = new Set<string>();
  let offset = 0;
  for (;;) {
    const { data } = await settingsRequest<{ images: CollectionImage[]; total: number }>(
      '/training/sessions/' + encodeURIComponent(sessionId) + '/images?offset=' + offset + '&limit=100', { signal });
    for (const image of data.images) {
      if (ids.has(image.id)) continue;
      ids.add(image.id);
      const verified = comparisonArchiveImage(image, collectionImageUrl(image.id));
      if (verified) selected.push(verified);
    }
    offset += data.images.length;
    if (!data.images.length || offset >= data.total) return { selected, total: ids.size };
  }
}

export function ModelComparison({ sessions }: { sessions: CollectionSession[] }) {
  const [source, setSource] = useState('reference');
  const [models, setModels] = useState<ComparisonModelKey[]>(['s_1280', 'dartscribe']);
  const [localModels, setLocalModels] = useState<LocalAlternativeModelKey[]>([]);
  const [localRevision, setLocalRevision] = useState(0);
  const [threshold, setThreshold] = useState<number | string>(80);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [report, setReport] = useState<{ images: ComparisonImage[]; total: number; models: ComparisonModelResult[]; threshold: number }>();
  const [imageId, setImageId] = useState('');
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);
  useEffect(() => {
    let active = true;
    void getAvailableAlternativeModels().then(keys => {
      if (active) setLocalModels(keys);
    }).catch(() => { if (active) setLocalModels([]); });
    return () => { active = false; };
  }, [localRevision]);

  const availableSessions = sessions.filter(session => session.images > 0);
  const selectedSource = availableSessions.some(session => session.id === source) ? source : 'reference';
  const selectedImage = report?.images.find(image => image.id === imageId);
  const modelOptions: ComparisonModelKey[] = [...comparisonModels.map(model => model.key), ...localModels];
  const availableSelection = models.filter(model => modelOptions.includes(model));
  const ready = availableSelection.length >= 2 && typeof threshold === 'number' && threshold >= 10 && threshold <= 100;

  async function evaluate() {
    if (!ready || run.current) return;
    const controller = new AbortController();
    run.current = controller;
    const confidence = Number(threshold);
    setError(''); setReport(undefined); setProgress('Bilder werden gelesen …');
    try {
      const { selected, total } = selectedSource === 'reference'
        ? { selected: comparisonReferences, total: comparisonReferences.length }
        : await archivedImages(selectedSource, controller.signal);
      if (!selected.length) throw new Error('Diese Sammlung enthält keine vollständig geprüften Bilder. Markiere in der Bildprüfung die tatsächlichen Spitzen oder bestätige ein Leerbild.');
      const modelResults = await compareModels(selected, availableSelection, confidence / 100, controller.signal, setProgress);
      controller.signal.throwIfAborted();
      setReport({ images: selected, total, models: modelResults, threshold: confidence });
      setImageId(selected[0].id);
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorText(reason));
    } finally {
      if (run.current === controller) {
        run.current = null;
        setProgress('');
      }
    }
  }

  return <Paper p="md" withBorder component="section" aria-label="Erkennungsmodelle vergleichen">
    <Stack gap="sm">
      <NativeSelect label="Bilder für den Modellvergleich" disabled={!!progress} value={selectedSource}
        onChange={event => setSource(event.currentTarget.value)} data={[
          { value: 'reference', label: 'DartBrain-Referenzbilder' },
          ...availableSessions.map(session => ({ value: session.id, label: session.name + ' · ' + session.images + ' Bilder' })),
        ]} />
      <Text size="sm">Für Sammlungen zählen nur vollständig geprüfte Bilder. Alle Modelle nutzen pro Bild dieselbe Kalibrierung. Die Auswertung läuft in diesem Browser.</Text>
      <Group role="group" aria-label="Modelle für den Vergleich">
        {modelOptions.map(key => <Checkbox key={key} label={comparisonModelName(key)} disabled={!!progress}
          checked={models.includes(key)} onChange={event => {
            const checked = event.currentTarget.checked;
            setModels(previous => checked ? [...previous, key] : previous.filter(item => item !== key));
          }} />)}
      </Group>
      {!progress && <LocalAlternativeModelFiles onChange={() => setLocalRevision(revision => revision + 1)} />}
      <NumberInput label="Gemeinsame Spitzenkonfidenz (%)" value={threshold} onChange={setThreshold}
        min={10} max={100} allowDecimal={false} disabled={!!progress} />
      <Group>
        <Button onClick={() => void evaluate()} disabled={!ready || !!progress}>Vergleich starten</Button>
        {progress && <Button variant="default" onClick={() => run.current?.abort()}>Abbrechen</Button>}
      </Group>
      {progress && <Text size="sm" role="status">{progress}</Text>}
      {error && <Alert color="red" role="alert">{error}</Alert>}
      {report && <>
        <Text size="sm">{report.images.length} von {report.total} Bildern ausgewählt · {report.threshold} % Spitzenkonfidenz</Text>
        <Table.ScrollContainer minWidth={720}>
          <Table aria-label="Messwerte je Modell">
            <Table.Thead><Table.Tr>
              <Table.Th>Modell</Table.Th><Table.Th>Bilder</Table.Th><Table.Th>Richtige Felder</Table.Th>
              <Table.Th>Fehlende Spitzen</Table.Th><Table.Th>Zusatzspitzen</Table.Th><Table.Th>Positionsfehler</Table.Th>
              <Table.Th>Median</Table.Th><Table.Th>P95</Table.Th>
            </Table.Tr></Table.Thead>
            <Table.Tbody>{report.models.map(model => <Table.Tr key={model.model}>
              <Table.Th scope="row">{comparisonModelName(model.model)}</Table.Th>
              <Table.Td>{model.images.length} / {report.images.length}</Table.Td><Table.Td>{model.correctFields} / {model.expected}</Table.Td>
              <Table.Td>{model.missed}</Table.Td><Table.Td>{model.extra}</Table.Td>
              <Table.Td>{model.distances.length ? display(comparisonPercentile(model.distances, 0.5)) + ' mm (' + model.distances.length + ')' : '–'}</Table.Td>
              <Table.Td>{model.latency.length ? display(comparisonPercentile(model.latency, 0.5)) + ' ms' : '–'}</Table.Td>
              <Table.Td>{model.latency.length ? display(comparisonPercentile(model.latency, 0.95)) + ' ms' : '–'}</Table.Td>
            </Table.Tr>)}</Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed">Median und P95 nach zwei Aufwärmläufen. Die Zeitwerte enthalten Aufbereitung, WASM-Inferenz und Projektion auf diesem Gerät. Der Positionsfehler ist der Median der zugeordneten, markierten Spitzen. Der Zuordnungsradius beträgt 5,6 mm. Ohne Markierung werden nur Feld und Anzahl verglichen.</Text>
        {report.models.filter(model => model.error).map(model => <Alert key={model.model} color="red" title={comparisonModelName(model.model)}>{model.error}</Alert>)}
        <NativeSelect label="Originalbild mit Spitzenmarkierungen" value={imageId}
          onChange={event => setImageId(event.currentTarget.value)} data={report.images.map(image => ({ value: image.id, label: image.name }))} />
        {selectedImage && <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {report.models.map(model => {
            const predictions = model.images.find(image => image.imageId === selectedImage.id)?.predictions;
            return <Paper component="figure" m={0} p="xs" withBorder key={model.model}>
              <Text component="figcaption" fw={650} size="sm">{comparisonModelName(model.model)}</Text>
              <div className="model-comparison__photo">
                <img src={selectedImage.url} alt={selectedImage.name} />
                {selectedImage.truth.filter(tip => tip.image).map((tip, index) => <span key={index} className="model-comparison__marker model-comparison__marker--actual"
                  style={{ left: tip.image![0] * 100 + '%', top: tip.image![1] * 100 + '%' }} title={'Markierung: ' + tip.field} />)}
                {predictions?.map((tip, index) => <span key={index} className="model-comparison__marker"
                  style={{ left: tip.image[0] * 100 + '%', top: tip.image[1] * 100 + '%' }} title={tip.field + ' · ' + decimal.format(tip.confidence * 100) + ' %'} />)}
              </div>
              <Text size="xs" c="dimmed">{predictions ? predictions.length ? predictions.map(tip => tip.field).join(' · ') : 'Keine Spitzen erkannt' : 'Bild nicht ausgewertet'}</Text>
            </Paper>;
          })}
        </SimpleGrid>}
        <Text size="xs" c="dimmed">Runde Markierungen zeigen die Modellspitzen. Eckige Markierungen zeigen die geprüften Positionen.</Text>
      </>}
    </Stack>
  </Paper>;
}
