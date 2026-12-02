import { Button } from '@mantine/core';
import { Link } from 'react-router';

/** A separate noopener tab cannot take over the playing display's socket or sessionStorage. */
export function ObserveGameButton({ id, available, label = 'Spiel beobachten' }: {
  id: string; available: boolean; label?: string;
}) {
  if (!available) return <Button variant="default" size="md" disabled title="Wartet auf eine verbundene Spielanzeige">{label}</Button>;
  return <Button component={Link} to={`/spectate/${id}`} target="_blank" rel="noopener noreferrer"
    variant="default" size="md" title="Live-Spiel in einem eigenen Zuschauertab öffnen">{label}</Button>;
}
