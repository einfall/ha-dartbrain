import type { RefObject } from 'react';

export function PageDots({ count, active, viewport, label, unit = 'Seite' }: {
  count: number;
  active: number;
  viewport: RefObject<HTMLDivElement | null>;
  label: string;
  unit?: string;
}) {
  if (count < 2) return null;
  return (
    <div className="page-dots" role="group" aria-label={label}>
      {Array.from({ length: count }, (_, page) => (
        <button type="button" className="page-dot" key={page} aria-current={page === active ? 'page' : undefined}
          aria-label={`${unit} ${page + 1} von ${count}`} onClick={() => {
            const strip = viewport.current;
            if (!strip) return;
            strip.scrollTo({
              left: page * strip.clientWidth,
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            });
          }} />
      ))}
    </div>
  );
}
