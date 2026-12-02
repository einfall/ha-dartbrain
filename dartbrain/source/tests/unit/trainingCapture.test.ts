import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScoringSession } from '../../src/server/scoring/session';
import { TrainingFrames } from '../../src/client/vision/trainingFrames';
import { trainingImageToBoard, trainingBoardToImage } from '../../src/shared/trainingFrame';
import { makeMatch } from '../helpers';

const metadata = {
  homography: [850_000, 25_000, 30_000, 59_000, -890_000, 910_000, 0.03, 0.2, 1],
  lensCalibration: 47, modelKey: 's_960', modelSize: 960,
};

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('training frame association', () => {
  it('projects reviewed image pixels with lens and perspective and can map them back', () => {
    const board = trainingImageToBoard([.72, .31], metadata)!;
    const image = trainingBoardToImage(board, metadata)!;
    expect(image[0]).toBeCloseTo(.72, 7);
    expect(image[1]).toBeCloseTo(.31, 7);
    expect(trainingImageToBoard([.3, .4], { ...metadata, homography: [] })).toBeNull();
  });

  it('requests the exact winning observation for each accepted dart after fusion reordered the tips', () => {
    let match = makeMatch();
    const acceptedFrame = vi.fn();
    const session = new ScoringSession({
      getMatch: () => match, ownerPlayerIds: ['p1'], commit: next => { match = next; },
      scorerLabel: id => id, scorerId: id => id, acceptedFrame,
    });
    session.setCameras(['left', 'right']);
    const a = { x: 520_000, y: 660_000, confidence: .91 };
    const b = { x: 680_000, y: 500_000, confidence: .85 };
    session.addTips('left', [b, a], '42');
    session.addTips('right', [a, { ...b, confidence: .96 }], '7');
    expect(acceptedFrame).toHaveBeenCalledTimes(2);
    for (const [i, [state, dart, device, ref]] of acceptedFrame.mock.calls.entries()) {
      expect(state).toBe(match);
      expect(dart.id).toEqual(match.currentVisit!.darts[i].id);
      if (i === 0) expect([dart.x, device, ref]).toEqual([b.x, 'right', { id: '7', tipIndex: 1 }]);
      else expect([dart.x, device, ref]).toEqual([a.x, 'left', { id: '42', tipIndex: 1 }]);
    }
    session.addTips('left', [b, a], '43');
    session.addTips('right', [a, b], '8');
    expect(acceptedFrame).toHaveBeenCalledTimes(2);
    session.stop();
  });

  it('freezes input, preserves triggered frames through pause and rejects late inference from an old context', async () => {
    vi.useFakeTimers();
    const png = new Blob(['example'], { type: 'image/png' });
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: vi.fn(fn => fn(png)) };
    vi.stubGlobal('document', { createElement: () => canvas });
    const post = vi.fn().mockResolvedValue({ok:true,status:204});
    vi.stubGlobal('fetch', post);
    const video = { videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;
    const cache = new TrainingFrames();
    expect(cache.freeze(video, 960)).toBeNull();
    cache.setContext('board');
    const input = cache.freeze(video, 960)!;
    expect(canvas.width).toBe(960);
    expect(drawImage).toHaveBeenCalledWith(video, 420, 0, 1080, 1080, 0, 0, 960, 960);
    const id = cache.remember(input, metadata, [[.2, .3], [.8, .7]])!;
    expect(canvas.toBlob).not.toHaveBeenCalled();
    await Promise.all([cache.upload(id, 1, 'token2'), cache.upload(id, 0, 'token1')]);
    expect(canvas.toBlob).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(2);
    expect(JSON.parse(post.mock.calls[0][1].headers['X-DartBrain-Frame'])).toMatchObject({ ...metadata, tip: [.8, .7],predictions:[{image:[.2,.3]},{image:[.8,.7]}] });
    expect(post.mock.calls[0][1].body).toBe(png);
    cache.setContext(null);
    cache.setContext('board');
    expect(cache.remember(input, metadata, [[.3, .3]])).toBeUndefined();
    await cache.upload(id, 0, 'already-triggered');
    expect(post).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(46_000);
    await cache.upload(id,0,'expired');
    expect(post.mock.calls.at(-1)?.[1].method).toBe('DELETE');
  });
});
