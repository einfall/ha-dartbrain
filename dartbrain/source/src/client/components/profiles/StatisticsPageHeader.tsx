import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function StatisticsPageHeader({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const header = ref.current;
    const page = header?.closest<HTMLElement>('.profile-page');
    if (!header || !page) return;

    // The tabs belong to the selected profile's tab panel, so dock them below the separate title and profile strip.
    const heightProperty = '--profile-statistics-page-header-height';
    const measure = () => page.style.setProperty(heightProperty, `${header.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => {
      observer.disconnect();
      page.style.removeProperty(heightProperty);
    };
  }, []);

  return <div ref={ref} className="profile-statistics__page-header">{children}</div>;
}
