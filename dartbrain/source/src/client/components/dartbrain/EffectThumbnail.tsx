import { useEffect, useRef, useState, type Ref } from 'react';
import { ActionIcon, Anchor, Button, Stack, Text, UnstyledButton } from '@mantine/core';
import { giphyIds, type EffectVisual } from '../../../shared/dartEffects';
import { readGiphyGif, type GiphyGif } from '../../effects/playback';
import { PageDots } from '../PageDots';

interface PreviewProps {
  active: boolean;
  apiKey: string;
  previewRef: Ref<HTMLDivElement>;
  onRemoveGif?: (id: string) => void;
  onPreviewGif: (id: string) => void;
  onPageChange: () => void;
}

function GiphyThumbnails({ ids, apiKey, active: visible, previewRef, onRemoveGif, onPreviewGif, onPageChange }: PreviewProps & {
  ids: readonly string[];
}) {
  const lookup = ids.join(',');
  const [gif, setGif] = useState<GiphyGif | null>(null);
  const [reload, setReload] = useState(0);
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [lookupError, setLookupError] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const active = Math.min(page, ids.length - 1);

  useEffect(() => {
    setGif(null);
    setFailedImages(new Set());
    setLookupError(false);
    setLoading(visible);
    if (!visible || !ids[active]) return;
    const request = new AbortController();
    void readGiphyGif(ids[active], apiKey, AbortSignal.any([request.signal, AbortSignal.timeout(7000)])).then(result => {
      if (!request.signal.aborted) setGif(result);
    }).catch(() => {
      if (!request.signal.aborted) setLookupError(true);
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [apiKey, lookup, active, visible, reload]);

  return (
    <Stack gap={4}>
      <div className="effect-rule__preview" ref={previewRef}>
        <div className="effect-gif-viewport" ref={viewport} onScroll={event => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (!clientWidth) return;
          const next = Math.max(0, Math.min(ids.length - 1, Math.round(scrollLeft / clientWidth)));
          if (next !== active) {
            setPage(next);
            onPageChange();
          }
        }}>
          {ids.map((id, index) => {
            const item = gif?.id === id ? gif : null;
            const url = item?.images?.fixed_height_small_still?.url || item?.images?.original_still?.url ||
              item?.images?.fixed_width?.url || item?.images?.fixed_height?.url || item?.images?.original?.url;
            const name = item?.title || 'GIPHY-GIF ' + id;
            return (
              <div key={id} className="effect-gif-slide" inert={index !== active}>
                <UnstyledButton type="button" className="effect-thumb"
                  aria-label={name + ' abspielen'} title="GIF abspielen" onClick={() => onPreviewGif(id)}>
                  {url && !failedImages.has(id) && <img src={url} crossOrigin="anonymous" alt="" loading="lazy" draggable={false}
                    onError={() => setFailedImages(current => new Set(current).add(id))} />}
                  {loading && !url && <Text size="xs" c="dimmed">GIF wird geladen …</Text>}
                  <span className="effect-thumb__caption">{name} · GIPHY</span>
                  <span className="effect-thumb__play" aria-hidden="true">▶</span>
                </UnstyledButton>
                {onRemoveGif && <ActionIcon size={34} pos="absolute" top={5} right={5} radius="xl" variant="default"
                  aria-label={name + ' aus der Regel entfernen'} title="GIF entfernen" onClick={() => onRemoveGif(id)}>
                  <Text span size="xl" aria-hidden="true">×</Text>
                </ActionIcon>}
              </div>
            );
          })}
        </div>
      </div>
      {(lookupError || failedImages.has(ids[active])) && <Text size="xs" c="dimmed" role="status">
        Das GIPHY-Vorschaubild ist gerade nicht verfügbar. <Anchor href={'https://giphy.com/gifs/' + ids[active]}
          target="_blank" rel="noopener noreferrer" size="xs">GIF bei GIPHY öffnen</Anchor>
        <Button size="compact-xs" variant="subtle" onClick={() => setReload(value => value + 1)}>Erneut versuchen</Button>
      </Text>}
      <PageDots count={ids.length} active={active} viewport={viewport} label="GIF-Auswahl" unit="GIF" />
      {ids.length > 1 && <Text size="xs" c="dimmed" ta="center">{ids.length} GIFs · Zufallsauswahl</Text>}
    </Stack>
  );
}

export function EffectThumbnail({ visual, ...props }: PreviewProps & { visual: EffectVisual | null }) {
  if (visual?.kind === 'giphy') return <GiphyThumbnails ids={giphyIds(visual)} {...props} />;
  return (
    <div className="effect-rule__preview" ref={props.previewRef} hidden={!visual}>
      {visual && <div className="effect-thumb">{visual.durationMs !== undefined ?
        <img src={visual.url} alt="Hinterlegtes GIF" loading="lazy" /> :
        <video src={visual.url} muted playsInline preload="metadata" aria-label="Hinterlegtes Video" />}
      </div>}
    </div>
  );
}
