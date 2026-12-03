import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { APP_COLOR_SCHEME_STORAGE_KEYS, DEFAULT_APP_COLOR_SCHEME, DEFAULT_LIGHT_THEME, LIGHT_THEMES } from '../../src/client/layout/appColorScheme';

const html = readFileSync(new URL('../../src/client/index.html', import.meta.url), 'utf8');
const bootstrap = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
function storage(values: Record<string, string>) {
  return Object.assign({}, values, {
    getItem(key: string) { return (this as unknown as Record<string, string>)[key] ?? null; },
    setItem(key: string, value: string) { (this as unknown as Record<string, string>)[key] = value; },
    removeItem(key: string) { delete (this as unknown as Record<string, string>)[key]; },
  });
}
function paint(pathname: string, values: Record<string, string> = {}, blocked = false) {
  const localStorage = storage(values), dataset: Record<string, string> = {};
  const context = {
    document: { documentElement: { dataset } },
    window: { get localStorage() { if (blocked) throw Error('blocked'); return localStorage; }, sessionStorage: storage({}), location: { pathname } },
    get localStorage() { if (blocked) throw Error('blocked'); return localStorage; },
  };
  runInNewContext(bootstrap, context);
  return dataset;
}

describe('appearance before the first paint', () => {
  it('matches the application default for frontend, camera and blocked storage', () => {
    for (const path of ['/', '/scorer']) for (const blocked of [false, true]) {
      expect(paint(path, {}, blocked)).toMatchObject({ mantineColorScheme: DEFAULT_APP_COLOR_SCHEME, lightTheme: DEFAULT_LIGHT_THEME });
    }
  });
  it('preserves explicit dark and classic preferences and isolates both applications', () => {
    const values = { [APP_COLOR_SCHEME_STORAGE_KEYS.frontend]: 'dark', [APP_COLOR_SCHEME_STORAGE_KEYS.frontend + '_theme']: 'classic',
      [APP_COLOR_SCHEME_STORAGE_KEYS.scorer]: 'light', [APP_COLOR_SCHEME_STORAGE_KEYS.scorer + '_theme']: 'wald' };
    expect(paint('/', values)).toMatchObject({ mantineColorScheme: 'dark', lightTheme: 'classic' });
    expect(paint('/scorer', values)).toMatchObject({ mantineColorScheme: 'light', lightTheme: 'wald' });
  });
  it('accepts every offered light theme and falls back on invalid values', () => {
    for (const theme of LIGHT_THEMES) expect(paint('/', {
      [APP_COLOR_SCHEME_STORAGE_KEYS.frontend]: 'light', [APP_COLOR_SCHEME_STORAGE_KEYS.frontend + '_theme']: theme,
    })).toMatchObject({ mantineColorScheme: 'light', lightTheme: theme });
    expect(paint('/', { [APP_COLOR_SCHEME_STORAGE_KEYS.frontend]: 'invalid', [APP_COLOR_SCHEME_STORAGE_KEYS.frontend + '_theme']: 'invalid' }))
      .toMatchObject({ mantineColorScheme: 'light', lightTheme: 'studio' });
  });
});
