import { subscribeSessionCameraDiagnostics } from './cameraDiagnostics';
import { sanitizeSessionDiagnostic, type SessionDiagnosticEvent } from '../../shared/sessionDiagnostics';

let sequence = 0;
/** Bounded asynchronous queue: diagnosis cannot stall a camera or retain data across games. */
export function streamSessionDiagnostics(send: (message: object) => boolean | void, scoringContextId: string): () => void {
  const pending: SessionDiagnosticEvent[] = [];
  let dropped = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  function flush() {
    timer = undefined;
    if (closed) return;
    if (dropped && pending.length) {
      pending.unshift({ event: 'capture.telemetry-dropped', details: { dropped } });
      dropped = 0;
    }
    const batch = pending.splice(0, 4);
    if (batch.length) {
      try {
        if (send({ type: 'scorer_diagnostic', scoringContextId, events: batch }) === false) throw new Error('Diagnostic send dropped');
      } catch {
        dropped += batch.reduce((count, event) => count + (event.event === 'capture.telemetry-dropped' ? Number(event.details?.dropped) || 0 : 1), 0);
      }
    }
    if (pending.length) timer = setTimeout(flush, 250);
  }
  const unsubscribe = subscribeSessionCameraDiagnostics((event, details) => {
    const name = event === 'scorer.tip-report' ? 'vision.tip-report'
      : event === 'ipad.camera-stop' ? 'camera.stop'
      : event === 'ipad.model-selected' ? 'camera.model-selected'
      : event === 'ipad.calibration-confirmed' ? 'camera.calibration-confirmed'
      : event.startsWith('ipad.dart-still') ? event.replace('ipad.', 'frame.') : event;
    const entry = sanitizeSessionDiagnostic({ event: name, details, sequence: ++sequence,
      elapsedMs: Math.round(performance.now()) });
    if (!entry || closed) return;
    if (pending.length >= 64) { pending.shift(); dropped++; }
    pending.push(entry);
    timer ??= setTimeout(flush, 250);
  });
  return () => { closed = true; unsubscribe(); clearTimeout(timer); pending.length = 0; };
}
