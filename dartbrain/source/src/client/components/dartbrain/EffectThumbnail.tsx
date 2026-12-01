import { useEffect, useRef, useState, type Ref } from 'react';
import { ActionIcon, Stack, Text, UnstyledButton } from '@mantine/core';
import { giphyIds, type EffectVisual } from '../../../shared/dartEffects';
import { readGiphyGifs, type GiphyGif } from '../../effects/playback';
import { PageDots } from '../PageDots';

interface PreviewProps {
  apiKey: string;
  previewRef: Ref<HTMLDivElement>;
  onRemoveGif?: (id: string) => void;
  onPreviewGif: (id: string) => void;
  onPageChange: () => void;
}

function GiphyThumbnails({ ids, apiKey, previewRef, onRemoveGif, onPreviewGif, onPageChange }: PreviewProps & {
  ids: readonly string[];
}) {
  const lookup = ids.join(',');
  const [gifs, setGifs] = useState<GiphyGif[]>([]);
  const viewport = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const active = Math.min(page, ids.length - 1);

  useEffect(() => {
    if (!apiKey || !lookup) return;
    const request = new AbortController();
    void readGiphyGifs(lookup.split(','), apiKey, request.signal).then(result => {
      if (!request.signal.aborted && Array.isArray(result)) setGifs(result);
    }).catch(() => {});
    return () => request.abort();
  }, [apiKey, lookup]);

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
            const gif = gifs.find(item => item?.id === id);
            const url = gif?.images?.fixed_height_small_still?.url ?? gif?.images?.original_still?.url;
            const name = gif?.title || 'GIPHY-GIF ' + id;
            return (
              <div key={id} className="effect-gif-slide" inert={index !== active}>
                <UnstyledButton type="button" className="effect-thumb"
                  aria-label={name + ' abspielen'} title="GIF abspielen" onClick={() => onPreviewGif(id)}>
                  {url && <img src={url} crossOrigin="anonymous" alt="" loading="lazy" draggable={false} />}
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
