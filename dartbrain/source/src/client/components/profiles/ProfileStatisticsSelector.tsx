import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Text, UnstyledButton } from '@mantine/core';
import type { LocalProfile } from '../../../shared/profiles';
import { PageDots } from '../PageDots';
import { ProfileAvatar } from './AvatarPicker';
import { LastPlayed } from './LastPlayed';
import { StatisticsPageHeader } from './StatisticsPageHeader';

/** Profile tabs page within the available width; browsing pages never changes the chosen statistics. */
export function ProfileStatisticsSelector({ profiles, selected, onSelect, heading, children }: {
  profiles: LocalProfile[];
  selected: LocalProfile;
  onSelect: (id: string) => void;
  heading: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [perPage, setPerPage] = useState(1);
  const [activePage, setActivePage] = useState(0);
  const selectedIndex = Math.max(0, profiles.findIndex(profile => profile.id === selected.id));
  const count = Math.ceil(profiles.length / perPage);
  const panelId = id + '-panel';
  const tabId = (profileId: string) => id + '-tab-' + profileId;

  useLayoutEffect(() => {
    const strip = viewport.current;
    if (!strip) return;
    const measure = () => setPerPage(Math.max(1, Math.min(4, Math.floor((strip.clientWidth - 4 + 12) / 292))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const page = Math.floor(selectedIndex / perPage);
    const strip = viewport.current;
    if (strip) strip.scrollTo({ left: page * strip.clientWidth, behavior: 'instant' });
    setActivePage(page);
  }, [selectedIndex, perPage, count]);

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index - 1 + profiles.length) % profiles.length; break;
      case 'ArrowRight': next = (index + 1) % profiles.length; break;
      case 'Home': next = 0; break;
      case 'End': next = profiles.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const profile = profiles[next];
    if (!profile) return;
    onSelect(profile.id);
    buttons.current.get(profile.id)?.focus({ preventScroll: true });
  }

  return <>
    <StatisticsPageHeader>
      {heading}
      <div ref={viewport} className="profile-statistics-selector__viewport" role="tablist"
        aria-label="Spielerstatistiken" aria-orientation="horizontal" data-testid="statistics-profile-viewport"
        onScroll={event => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth) setActivePage(Math.max(0, Math.min(count - 1, Math.round(scrollLeft / clientWidth))));
        }}>
        {Array.from({ length: count }, (_, page) => <div key={page} className="profile-statistics-selector__page"
          role="presentation" style={{ gridTemplateColumns: `repeat(${perPage}, minmax(0, 1fr))` }}>
          {profiles.slice(page * perPage, (page + 1) * perPage).map((profile, offset) => <UnstyledButton
            key={profile.id} ref={node => { if (node) buttons.current.set(profile.id, node); else buttons.current.delete(profile.id); }}
            className="profile-statistics-selector__card" role="tab" type="button"
            id={tabId(profile.id)} aria-label={profile.name} aria-controls={panelId}
            aria-selected={profile.id === selected.id} tabIndex={profile.id === selected.id ? 0 : -1}
            onClick={() => onSelect(profile.id)} onKeyDown={event => keyboard(event, page * perPage + offset)}
            onFocus={() => {
              // Returning from outside the strip must reveal the active tab after browsing other pages.
              if (profile.id === selected.id) viewport.current?.scrollTo({ left: page * viewport.current.clientWidth, behavior: 'instant' });
            }}>
            <ProfileAvatar avatarId={profile.avatarId} name={profile.name} size="var(--profile-player-avatar, 44px)" />
            <div className="profile-statistics-selector__identity">
              <Text fw={700} className="profile-statistics-selector__name">{profile.name}</Text>
              <Text size="xs" c="dimmed">Spielerstatistik</Text>
              <LastPlayed lastPlayedAt={profile.lastPlayedAt} />
            </div>
          </UnstyledButton>)}
        </div>)}
      </div>
      <PageDots count={count} active={Math.min(activePage, count - 1)} viewport={viewport} label="Profilseiten" unit="Profilseite" />
    </StatisticsPageHeader>
    <section id={panelId} role="tabpanel" aria-labelledby={tabId(selected.id)} tabIndex={0}
      className="profile-statistics-selector__panel">{children}</section>
  </>;
}
