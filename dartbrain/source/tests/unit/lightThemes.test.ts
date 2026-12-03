import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../src/client/layout/lightThemes.css', import.meta.url), 'utf8');
const lum = (hex: string) => {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);

describe('additional light theme text contrast', () => {
  for (const theme of ['nordlicht', 'lavendel', 'wald']) it(theme, () => {
    const pattern = new RegExp(`:root\\[data-mantine-color-scheme='light'\\]\\[data-light-theme='${theme}'\\],\\s*\\.theme-option\\[data-preview-theme='${theme}'\\] \\{([^}]+)\\}`);
    const block = pattern.exec(css)![1];
    const tokens = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[\da-f]+);/gi)].map(match => [match[1], match[2]]));
    for (const [fg, bg] of [['mantine-color-text', 'dartbrain-surface'], ['dartbrain-tone-muted-fg', 'dartbrain-surface-header'],
      ['dartbrain-tone-accent-fg', 'dartbrain-tone-accent-bg'], ['dartbrain-accent', 'dartbrain-surface-header'], ['dartbrain-link', 'dartbrain-surface']]) {
      expect(contrast(tokens[fg], tokens[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast('#ffffff', tokens['mantine-primary-color-filled'])).toBeGreaterThanOrEqual(4.5);
    for (const border of ['mantine-color-default-border', 'dartbrain-border-strong']) {
      expect(contrast(tokens[border], tokens['dartbrain-surface']), border).toBeGreaterThanOrEqual(3);
    }
  });
});
