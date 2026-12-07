import type { DartDetection } from '../../shared/types';
import { tipDetectorLabels } from '../../shared/vision/detectorSettings';
import type { BoardCameraState } from './IpadCameraPanel';
import { formatRecognitionConfidence } from './CameraRecognitionNotifications';

function modelName(key: string) {
  return key === 's_1280' ? 'DartBrain 1280' : 'DartBrain 960';
}

function ModelLine({ label, model, confidence, detail }: { label: string; model?: string; confidence?: number; detail?: string }) {
  const name = model ?? '–';
  return <div className="match-board__model-line" title={[label, name, detail].filter(Boolean).join(' · ')}>
    <span className="match-board__model-name">{label} · {name}</span>
    <strong>{confidence === undefined ? '–' : formatRecognitionConfidence(confidence)}</strong>
  </div>;
}

export function BoardModelStatus({ detection, models, preview }: {
  detection?: DartDetection;
  models?: BoardCameraState['recognitionModels'];
  preview?: string;
}) {
  const recorded = detection?.recognition;
  const baseModel = recorded?.model ?? (detection ? undefined : models?.model);
  const extraModel = recorded ? recorded.tipDetector ?? 'dartbrain' : detection ? undefined : models?.tipDetector?.active;
  const extraLabel = extraModel === 'dartbrain' ? 'Aus' : extraModel ? tipDetectorLabels[extraModel].split(' · ')[0] : undefined;
  const source = detection?.winningScorer;
  const note = source ? 'Letzter Kameratreffer · ' + source : undefined;
  const detail = [preview, note].filter(Boolean).join(' · ');
  return <div className="match-board__model-status" role="group" aria-label="Erkennungsmodelle" data-testid="board-model-status">
    <ModelLine label="Basis" model={baseModel && modelName(baseModel)}
      confidence={recorded?.confidence ?? detection?.winningConfidence} />
    <ModelLine label="Zusatz" model={extraLabel} confidence={recorded?.tipConfidence}
      detail={recorded?.tipDetectorQueried === false ? 'Für diesen Treffer nicht abgefragt'
        : recorded?.tipDetectorQueried && recorded.tipConfidence === undefined ? 'Abgefragt, keine passende Spitze' : undefined} />
    <div className="match-board__model-detail" title={detail}>
      {preview && <span data-testid="board-preview-mode">{preview}</span>}
      {preview && note && ' · '}{note}
    </div>
  </div>;
}
