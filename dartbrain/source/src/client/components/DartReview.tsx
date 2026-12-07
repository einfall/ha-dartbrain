import { Button, Group, Select, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { BOARD_MAX, scoreFromBoardCoords } from '../../shared/scoring';
import { trainingImageToBoard, type TrainingFrame } from '../../shared/trainingFrame';
import type { DartDetection, DartThrow } from '../../shared/types';
import type { CaptureLabel,CapturePrediction } from '../../shared/collection';
import type { Point2D } from '../../shared/vision/types';
import { isRecognitionConfidence, tipDetectorLabels, type TipDetectorKey } from '../../shared/vision/detectorSettings';
import { DartIcon } from './AppIcons';
import { formatRecognitionConfidence } from './CameraRecognitionNotifications';
import './dartReview.css';

type ReviewMetadata = TrainingFrame & { tipDetector?: TipDetectorKey };

interface Sample {
  dartId?:string;
  imageId?:string;
  views?:Array<{id:string;cameraName:string;metadata:ReviewMetadata;predictions:CapturePrediction[];labels:CaptureLabel[]}>;
  metadata: ReviewMetadata;
  annotatedTip: Point2D | null;
}

function useSample(dartId: string) {
  const url = '/api/dartbrain/training/samples/' + encodeURIComponent(dartId);
  const [sample, setSample] = useState<Sample | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 15_000;
    const read = async () => {
      try {
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 202 && Date.now() < deadline) {
          setPending(true);
          timer = setTimeout(() => void read(), 450);
          return;
        }
        if (response.status === 200) {
          const result: Sample = await response.json();
          if (!controller.signal.aborted) setSample(result);
        }
      } catch { /* Offline or unavailable: the match's evidence and manual board still work. */ }
      if (!controller.signal.aborted) setPending(false);
    };
    void read();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url]);
  return { sample, pending, imageUrl: url + '/image' };
}

function Marker({ point, label, selected = false }: { point: Point2D; label: string; selected?: boolean }) {
  return <span className={'dart-review__marker' + (selected ? ' dart-review__marker--selected' : '')}
    role="img" aria-label={label} style={{ left: point[0] * 100 + '%', top: point[1] * 100 + '%' }} />;
}

function asDart(point: Point2D, frame: TrainingFrame): DartThrow | undefined {
  const board = trainingImageToBoard(point, frame);
  if (!board || board.some(v => !Number.isFinite(v) || v < 0 || v > BOARD_MAX)) return;
  const x = Math.round(board[0]);
  const y = Math.round(board[1]);
  return { x, y, score: scoreFromBoardCoords(x, y) };
}

const displayConfidence = (confidence: number | undefined) =>
  isRecognitionConfidence(confidence) ? formatRecognitionConfidence(confidence) : undefined;

export function DartRecognitionDetails({ recognition, metadata, confidence }: {
  recognition?: DartDetection['recognition']; metadata?: ReviewMetadata; confidence?: number;
}) {
  const model = recognition?.model ?? metadata?.modelKey;
  const mainLabel = model === 's_960' ? 'DartBrain 960' : model === 's_1280' ? 'DartBrain 1280' : undefined;
  const mainConfidence = displayConfidence(recognition?.confidence ?? confidence);
  const tipDetector = recognition ? recognition.tipDetector : metadata?.tipDetector;
  const additionalLabel = tipDetector && tipDetector !== 'dartbrain' && Object.hasOwn(tipDetectorLabels, tipDetector)
    ? tipDetectorLabels[tipDetector] : undefined;
  const tipConfidence = displayConfidence(recognition?.tipConfidence);
  const additionalStatus = recognition?.tipDetectorQueried === false ? 'nicht ausgewertet'
    : recognition?.tipDetectorQueried === true ? 'kein passender Treffer' : 'Konfidenz nicht protokolliert';
  return <dl className="dart-review__models">
    <div>
      <dt>Hauptmodell</dt>
      <dd>{mainLabel ?? 'Modellname nicht protokolliert'}{mainConfidence && <> · <strong>{mainConfidence}</strong></>}</dd>
    </div>
    <div>
      <dt>Zusatzmodell</dt>
      <dd>{additionalLabel ? <>{additionalLabel} · {tipConfidence
        ? <strong>{tipConfidence}</strong> : additionalStatus}</>
        : recognition || tipDetector === 'dartbrain' ? 'Keines aktiv' : 'Nicht protokolliert'}</dd>
    </div>
  </dl>;
}

function ExactReview({ sample, imageUrl, onError, onAccept, preview }: {
  sample: Sample; imageUrl: string; onError: () => void; onAccept: (dart: DartThrow, tip: Point2D) => void; preview: boolean;
}) {
  const [marked, setMarked] = useState<Point2D | null>(null);
  const [whole, setWhole] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [aim, setAim] = useState<{ x: number; y: number; score: string } | null>(null);
  const hold = useRef<{ id: number; timer: number; show: boolean } | null>(null);
  function endHold() {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
    setAim(null);
  }
  useEffect(() => () => { if (hold.current) window.clearTimeout(hold.current.timer); }, []);
  const previous = sample.annotatedTip ?? sample.metadata.tip;
  const side = whole ? 1 : 0.30;
  const x0 = Math.max(0, Math.min(1 - side, previous[0] - side / 2));
  const y0 = Math.max(0, Math.min(1 - side, previous[1] - side / 2));
  const view = ([x, y]: Point2D): Point2D => [(x - x0) / side, (y - y0) / side];
  const toBoard = (point: Point2D) => asDart(point, sample.metadata);
  const chosen = marked ?? previous;
  const replacement = toBoard(chosen);
  const setTip = (tip: Point2D) => {
    const valid = tip.every(v => v >= 0 && v <= 1) && Boolean(toBoard(tip));
    setInvalid(!valid);
    if (valid) setMarked(tip);
  };
  const adjust = (event: KeyboardEvent<HTMLDivElement>) => {
    const movement: Record<string, Point2D> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const move = movement[event.key];
    if (!loaded || !move) return;
    event.preventDefault();
    const step = (event.shiftKey ? 10 : 1) / sample.metadata.modelSize;
    setTip([chosen[0] + move[0] * step, chosen[1] + move[1] * step]);
  };
  const pointAt = (x: number, y: number, rect: DOMRect): Point2D => [x0 + side * x / rect.width, y0 + side * y / rect.height];
  const showAim = (x: number, y: number, rect: DOMRect) => setAim({ x: Math.max(35, Math.min(rect.width - 35, x - 62)),
    y: Math.max(20, Math.min(rect.height - 20, y)), score: toBoard(pointAt(x, y, rect))?.score.label ?? '—' });
  return <>
    {!preview && <Text size="sm">Der gelbe Ring zeigt die erkannte Spitze im Modellbild. Tippe auf die tatsächliche Eintrittsstelle.</Text>}
    <div className={preview ? 'dart-review__photo' : 'dart-review__photo dart-review__photo--exact'} data-testid="dart-review-exact"
      role={preview ? undefined : 'group'} tabIndex={preview ? undefined : 0}
      aria-label={preview ? undefined : 'Eintrittsstelle markieren. Mit den Pfeiltasten um einen Bildpunkt verschieben.'}
      onPointerDown={event => {
        if (preview || !loaded || event.button !== 0 || !event.isPrimary) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        event.currentTarget.setPointerCapture(event.pointerId);
        hold.current = { id: event.pointerId, show: false, timer: window.setTimeout(() => {
          if (!hold.current) return;
          hold.current.show = true;
          showAim(x, y, rect);
        }, 330) };
      }} onPointerMove={event => {
        if (hold.current?.id !== event.pointerId || !hold.current.show) return;
        const rect = event.currentTarget.getBoundingClientRect();
        showAim(event.clientX - rect.left, event.clientY - rect.top, rect);
      }} onPointerUp={event => {
        if (hold.current?.id !== event.pointerId) return;
        const rect = event.currentTarget.getBoundingClientRect();
        setTip(pointAt(event.clientX - rect.left, event.clientY - rect.top, rect));
        endHold();
      }} onPointerCancel={endHold} onLostPointerCapture={endHold} onKeyDown={preview ? undefined : adjust}>
      <img src={imageUrl} alt="Originalbild der Erkennung" data-testid="dart-review-image" draggable={false}
        style={{ left: -x0 / side * 100 + '%', top: -y0 / side * 100 + '%', width: 100 / side + '%' }}
        onLoad={() => setLoaded(true)} onError={onError} />
      {loaded && <Marker point={view(sample.metadata.tip)} label="Erkannte Spitze" />}
      {loaded && (marked || sample.annotatedTip) && <Marker point={view(chosen)} label="Markierte Spitze" selected />}
      {aim && <span className="dart-review__aim" style={{ left: aim.x, top: aim.y }} aria-hidden="true">
        <DartIcon /> {aim.score}
      </span>}
    </div>
    <Group justify="space-between" gap="xs">
      {!preview && <Text size="sm" role="status">{invalid ? 'Diese Stelle liegt außerhalb des erfassten Spielbereichs.' :
        replacement ? 'Treffer an der Spitze: ' + replacement.score.label : ''}</Text>}
      <Button variant="subtle" size="compact-sm" onClick={() => setWhole(!whole)}>
        {whole ? 'Ausschnitt zeigen' : 'Ganzes Bild zeigen'}
      </Button>
    </Group>
    {!preview && <Button disabled={!loaded || !replacement || invalid} onClick={() => replacement && onAccept(replacement, chosen)}>
      {marked ? 'Markierung übernehmen' : 'Spitze bestätigen'}
    </Button>}
  </>;
}

export function DartReview({ dartId, dart, evidence, evidenceTip, onAccept, onBoard, preview = false }: {
  dartId: string; dart: DartThrow; evidence?: string; evidenceTip?: Point2D; preview?: boolean;
  onAccept: (replacement: DartThrow, tip: Point2D, imageId?:string) => void; onBoard: () => void;
}) {
  const { sample, pending, imageUrl } = useSample(dartId);
  const [failed, setFailed] = useState(false);
  const [viewId,setViewId]=useState<string>();
  const view=sample?.views?.find(v=>v.id===viewId);
  const target=view?.labels.find(l=>l.dartId===dartId);
  const prediction=view?.predictions.find(p=>p.id===target?.id);
  const alternateView = Boolean(view && view.id !== sample?.imageId);
  const displayed:Sample|undefined=view?{...sample,metadata:{...view.metadata,tip:prediction?.image??target?.image??[0.5,0.5]},
    annotatedTip:target?.origin==='manual'?target.image:null}:sample??undefined;
  return <Stack gap="sm">
    <Text size={preview ? 'lg' : 'sm'}>{preview && !dart.corrected ? 'Erkannt als' : 'Gewertet als'} <strong>{dart.score.label}</strong>
      {preview && <> · {dart.score.points} Punkte</>}</Text>
    {(dart.detection || displayed) && <DartRecognitionDetails recognition={alternateView ? prediction?.recognition : dart.detection?.recognition}
      metadata={displayed?.metadata} confidence={alternateView ? prediction?.confidence : dart.detection?.winningConfidence} />}
    {sample?.views&&sample.views.length>1&&<Select label="Kameraperspektive" value={viewId??sample.imageId}
      data={sample.views.map(v=>({value:v.id,label:v.cameraName}))} allowDeselect={false}
      onChange={value=>{setViewId(value??undefined);setFailed(false);}}/>}
    {view&&target?.visibility!=='visible'&&<Text size="sm">Die Spitze ist in dieser Ansicht nicht zugeordnet.{!preview && ' Nur eine tatsächlich sichtbare Eintrittsstelle markieren; verdeckte Spitzen lassen sich in „Bilder prüfen“ kennzeichnen.'}</Text>}
    {displayed && !failed ? <ExactReview key={viewId??sample?.imageId} sample={displayed} preview={preview}
      imageUrl={view?'/api/dartbrain/training/images/'+view.id+'/image':imageUrl} onError={() => setFailed(true)}
      onAccept={(replacement,tip)=>onAccept(replacement,tip,view?.id??sample?.imageId)} /> :
      <>
        {evidence && <div className="dart-review__photo">
          <img src={evidence} alt="Kameraausschnitt des Treffers" draggable={false} />
          {evidenceTip && <Marker point={evidenceTip} label="Projizierte Trefferposition im Kameraausschnitt" />}
        </div>}
        <Text size="sm" c="dimmed" role="status">{pending ? 'Das Modellbild wird geladen …' :
          evidence ? (preview ? 'Kamerabild nach dem Wurf.' : 'Kamerabild nach dem Wurf. Den Wert kannst du auf der Scheibe korrigieren.') :
            (preview ? 'Kein Trefferbild verfügbar.' : 'Kein Trefferbild verfügbar. Du kannst den Wurf auf der Scheibe korrigieren.')}</Text>
      </>}
    {!preview && <Button variant="default" onClick={onBoard}>Auf der Scheibe korrigieren</Button>}
  </Stack>;
}
