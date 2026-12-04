// Browser-only component fixture, imported through Vite by visit-layout.spec.ts.
import { MantineProvider } from '@mantine/core';
import { createRoot } from 'react-dom/client';
import { VisitInput } from '../../src/client/components/VisitInput';
import { CameraIcon } from '../../src/client/components/AppIcons';
import { appCssVariables, appTheme } from '../../src/client/layout/appTheme';
import type { DartDetection, ViewText } from '../../src/shared/types';

export interface VisitFixtureOptions {
  width?: number;
  height?: number;
  count?: number;
  reviewable?: boolean;
  confirmed?: boolean;
  thrown?: number;
  /** Per thrown dart; a dart without one is a manually added dart. */
  detections?: (DartDetection | undefined)[];
  evidence?: (string | undefined)[] | null;
  evidenceTips?: ([number, number] | undefined)[];
  slots?: ViewText[];
  footer?: boolean;
  scheme?: 'dark' | 'light';
}

declare global {
  interface Window {
    reviewResult?: { label: string; tip?: [number, number] };
    deletedDart?: { visitId: string; dartId: string; expected: string };
    renderVisitFixture: (options: VisitFixtureOptions) => void;
  }
}

const host = document.createElement('div');
host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--dartbrain-app-bg);overflow:auto';
document.body.append(host);
const root = createRoot(host);
window.renderVisitFixture = ({ width = 600, height = 300, count = 3, thrown = 0, detections, reviewable, confirmed, evidenceTips, evidence = null, slots, footer = true, scheme = 'dark' }) => {
  root.render(
    <MantineProvider theme={appTheme} cssVariablesResolver={appCssVariables} forceColorScheme={scheme}>
      <div data-testid="visit-fixture" style={{ width, height, overflow: 'auto', background: 'var(--dartbrain-surface)' }}>
        <VisitInput
          darts={Array.from({ length: thrown }, (_, index) => ({ id: 'dart-' + index, tipConfirmed: confirmed || undefined, x: reviewable ? 500000 : 0, y: reviewable ? 736000 : 0, score: { label: 'T20', points: 60, mult: 3, base: 20 }, detection: detections?.[index] }))}
          visitId={reviewable ? 'test-visit' : undefined}
          onCorrectDart={reviewable ? (_visit, _dart, replacement, tip) => {
            window.reviewResult = { label: replacement.score.label, tip };
          } : undefined}
          onDeleteDart={reviewable ? (visitId, dartId, expected) => {
            window.deletedDart = { visitId, dartId, expected };
          } : undefined}
          dartsPerVisit={count}
          slots={slots}
          visitTotal={footer ? '180' : ''}
          hideActions={!footer}
          evidence={evidence}
          evidenceTips={evidenceTips}
          onUndoDart={() => window.renderVisitFixture({ width, height, count, thrown: Math.max(0, thrown - 1), detections, evidence: evidence?.slice(0, -1), slots, footer, scheme })}
          onSubmit={() => {}}
        />
      </div>
      <span data-testid="top-camera"><CameraIcon /></span>
    </MantineProvider>,
  );
};
