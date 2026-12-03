import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

export interface CameraZoomRange { min: number; max: number; step: number; }
interface PinchZoomOptions {
  cameraKey: string;
  enabled: boolean;
  busy: boolean;
  value: number;
  range: CameraZoomRange | null;
  onChange: (value: number) => void;
}

/** Track zoom uses the camera's advertised steps; it never substitutes CSS/digital enlargement. */
export function boundedCameraZoom(value: number, range: CameraZoomRange): number {
  const stepped = range.min + Math.round((value - range.min) / range.step) * range.step;
  return Number(Math.min(range.max, Math.max(range.min, stepped)).toFixed(6));
}

/** Two touch contacts control only the camera preview. A single contact can still scroll it.
 * Keep at most one outstanding setting and one newest pending value, even on a slow phone. */
export function useCameraPinchZoom(options: PinchZoomOptions) {
  const latest = useRef(options); latest.current = options;
  const contacts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ distance: number; zoom: number } | null>(null);
  const pending = useRef<number | undefined>(undefined);
  const sent = useRef<number | undefined>(undefined);
  const waiting = useRef(false);
  const previousBusy = useRef(options.busy);
  const current = useRef(options.value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [value, setValue] = useState(options.value);
  const display = (next: number) => { current.current = next; setValue(next); };
  const stop = useCallback(() => {
    clearTimeout(timer.current); timer.current = undefined;
    contacts.current.clear(); gesture.current = null; pending.current = undefined;
  }, []);
  const flush = useCallback(() => {
    clearTimeout(timer.current); timer.current = undefined;
    const config = latest.current;
    if (!config.enabled || !config.range || config.busy || waiting.current || pending.current === undefined) return;
    const next = pending.current; pending.current = undefined;
    if (Math.abs(next - config.value) < 0.000001) return;
    waiting.current = true; sent.current = next;
    config.onChange(next);
  }, []);
  const schedule = () => {
    if (timer.current === undefined && !latest.current.busy && !waiting.current) timer.current = setTimeout(flush, 100);
  };
  useEffect(() => {
    // The target or frozen calibration frame changed: never send its old pending gesture later.
    stop(); waiting.current = false; sent.current = undefined;
    display(latest.current.value);
    return stop;
  }, [options.cameraKey, options.enabled, stop]);
  useEffect(() => {
    if (previousBusy.current && !options.busy || sent.current !== undefined && Math.abs(options.value - sent.current) < 0.000001) waiting.current = false;
    previousBusy.current = options.busy;
    if (!gesture.current && pending.current === undefined && !waiting.current) display(options.value);
    if (!options.busy && !waiting.current && pending.current !== undefined) flush();
  }, [options.busy, options.value, flush]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!latest.current.enabled || !latest.current.range || event.pointerType !== 'touch') return;
    contacts.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // Capture keeps both contacts usable when fingers move beyond the picture edges.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (contacts.current.size === 2) {
      const [a, b] = [...contacts.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > 0) gesture.current = { distance, zoom: current.current };
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!latest.current.enabled || !latest.current.range || !contacts.current.has(event.pointerId)) return;
    contacts.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = gesture.current;
    if (!start || contacts.current.size !== 2) return;
    event.preventDefault();
    const [a, b] = [...contacts.current.values()];
    const next = boundedCameraZoom(start.zoom * Math.hypot(a.x - b.x, a.y - b.y) / start.distance, latest.current.range);
    if (next === current.current) return;
    display(next); pending.current = next; schedule();
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!contacts.current.has(event.pointerId)) return;
    contacts.current.clear(); gesture.current = null;
    flush();
  };
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (!contacts.current.has(event.pointerId)) return;
    stop(); display(latest.current.value);
  };
  return { value, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: onPointerCancel } };
}
