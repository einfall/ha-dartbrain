import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inspectGif, singlePlayGif } from '../../src/shared/gif';
import { existingEffectAsset, storeEffectAsset } from '../../src/server/effectAssets';
import { giphyLink, importEffectAsset, mediaAddressAllowed, publicAddress } from '../../src/server/effectImport';
import { readEffects, saveEffects } from '../../src/server/effectSettings';
import { initializeOperatorKey, validOperatorKey } from '../../src/server/dartbrainStorage';
import { searchVoicy, voicyAudioUrl } from '../../src/server/voicy';

const header = '47494638396101000100800000000000ffffff';
const loop = '21ff0b4e45545343415045322e300301000000';
const frame = '2c0000000001000100000202440100';
const gif = Buffer.from(header + loop + '21f904000a000000' + frame + '21f9040014000000' + frame + '3b', 'hex');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dartbrain-media-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

describe('operator media and rule storage', () => {
  it('uses zero-based Voicy pages and resolves public MP3s from source or sourceReference', async () => {
    const id = '47f0311a-7b87-4b6c-a416-6d6af5967817';
    const path = '/Content/Clips/Sound/' + id + '.mp3';
    const sound = 'https://files.voicy.network/public' + path;
    const fetch = vi.fn(async (_url: URL) => Response.json({
      error: false,
      data: [
        { name: 'Doorbell double ding', reference: 'first', source: path },
        { name: 'Another clip', reference: 'second', sourceReference: id },
        { name: 'Other host', reference: 'third', source: 'https://example.com' + path },
      ],
    }));
    vi.stubGlobal('fetch', fetch);
    try {
      expect(await searchVoicy('double & bull', 2)).toEqual({ hasMore: false, results: [
        { name: 'Doorbell double ding', slug: 'first', sound },
        { name: 'Another clip', slug: 'second', sound },
      ] });
      expect(Object.fromEntries(fetch.mock.calls[0][0].searchParams)).toEqual({
        Type: '0', Search: 'double & bull', Quantity: '100', Index: '1', NSFW: 'true',
      });
      expect(voicyAudioUrl('https://example.com/public' + path)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('creates a reusable operator key before the first authenticated settings request', () => {
    vi.stubEnv('DARTBRAIN_ADMIN_KEY', undefined);
    initializeOperatorKey();
    const keyPath = join(dir, 'admin.key');
    const key = readFileSync(keyPath, 'utf8').trim();
    expect(key.length).toBeGreaterThanOrEqual(16);
    expect(validOperatorKey('Bearer ' + key)).toBe(true);
    expect(validOperatorKey('Bearer invalid')).toBe(false);
    if (process.platform !== 'win32') expect(statSync(keyPath).mode & 0o777).toBe(0o600);
  });

  it('removes the GIF loop instruction and retains the entire animation with its actual frame delays', () => {
    const asset = storeEffectAsset(gif, 'visual');
    expect(asset.durationMs).toBe(300);
    const stored = readFileSync(join(dir, 'assets', basename(asset.url)));
    expect(inspectGif(stored)).toEqual({ durationMs: 300, loopBlocks: [] });
    expect(stored.toString('hex')).toEqual(gif.toString('hex').replace(loop, ''));
    expect(existingEffectAsset(asset.url, 'visual')).toEqual(asset);
    expect(() => storeEffectAsset(gif.subarray(0, -1), 'visual')).toThrow();
    expect(() => storeEffectAsset(Buffer.from('<html>Should not be served</html>'), 'visual')).toThrow();
    expect(() => existingEffectAsset(asset.url, 'sound')).toThrow();
  });

  it('saves only validated assets and retains earlier rules on invalid or conflicting input', () => {
    const asset = storeEffectAsset(gif, 'visual');
    const rule = { id: 'one', match: { kind: 'field', value: 'T20' }, sound: null, visual: asset };
    const settings = { rules: [rule], giphyApiKey: '' };
    expect(saveEffects(settings)).toEqual(settings);
    expect(() => saveEffects({ ...settings, rules: [rule, { ...rule, id: 'two' }] })).toThrow();
    expect(() => saveEffects({ ...settings, rules: [{ ...rule, visual: { kind: 'asset', url: '../admin.key' } }] })).toThrow();
    expect(readEffects()).toEqual(settings);
  });

  it('resolves GIPHY URLs to a reference without a download and refuses local-network import URLs', async () => {
    expect(giphyLink(new URL('https://giphy.com/gifs/darts-jubel-xY123'))).toEqual({ kind: 'giphy', id: 'xY123' });
    expect(await importEffectAsset('https://media4.giphy.com/media/v1.foo/xY123/giphy.gif', 'visual')).toEqual({ kind: 'giphy', id: 'xY123' });
    for (const address of ['127.0.0.1', '169.254.169.254', '192.168.1.10', '::1', '::ffff:10.0.0.1', 'fc00::1', '2002:7f00:1::'])
      expect(publicAddress(address)).toBe(false);
    vi.stubEnv('DARTBRAIN_MEDIA_ORIGINS', 'http://ha.local:8123');
    expect(mediaAddressAllowed('192.168.1.11', 'http://ha.local:8123')).toBe(true);
    expect(mediaAddressAllowed('192.168.1.11', 'http://ha.local:8124')).toBe(false);
    expect(mediaAddressAllowed('169.254.169.254', 'http://ha.local:8123')).toBe(false);
    expect(mediaAddressAllowed('127.0.0.1', 'http://ha.local:8123')).toBe(false);
    expect(publicAddress('1.1.1.1')).toBe(true);
    expect(publicAddress('2606:4700:4700::1111')).toBe(true);
    await expect(importEffectAsset('http://127.1/clip.gif', 'visual')).rejects.toThrow(/Heimnetz/);
    await expect(importEffectAsset('file:///video', 'visual')).rejects.toThrow(/Medienlink/);
    await expect(importEffectAsset('https://giphy.com/gifs/xY123', 'sound')).rejects.toThrow(/Bildquellen/);
  });
});

it('removes GIF repetition without changing the frames or playback duration',()=>{
 const once=singlePlayGif(gif);expect(inspectGif(once)).toEqual({durationMs:300,loopBlocks:[]});
 expect(once.length).toBe(gif.length-19);expect(inspectGif(gif).loopBlocks).toHaveLength(1);
});
