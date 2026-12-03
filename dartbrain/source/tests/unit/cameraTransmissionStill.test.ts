import { afterEach, expect, it, vi } from 'vitest';
import type { Mesh } from '../../src/client/media/mesh';
import { CameraTransmission } from '../../src/client/media/cameraTransmission';
import { useStillResponder } from '../../src/client/hooks/useStillResponder';
import { packFrame } from '../../src/client/media/frames';
import type { ControlMessage } from '../../src/shared/media';

vi.mock('../../src/client/lib/e2e', () => ({ e2eEnabled: () => false }));
vi.mock('react', () => ({ useRef: (current: unknown) => ({ current }), useCallback: (callback: unknown) => callback }));
afterEach(() => vi.restoreAllMocks());

it('accounts actual accepted still messages and their framing once per recipient, with no video FPS', async () => {
  let now = 0;
  const counter = new CameraTransmission(() => now, () => 1_000_000 + now); counter.setConnected(true);
  const accepted = vi.fn((_header: ControlMessage, _payload?: Uint8Array) => true);
  const refused = vi.fn(() => false);
  const ownerLink = { sendControl: accepted };
  const mesh = { isOwn: () => true, link: () => ownerLink, viewers: () => [ownerLink, { sendControl: refused }, { sendControl: accepted }] } as unknown as Mesh;
  const capture = { blob: new Blob(['image']), imageTip: undefined, timing: { drawMs: 1, encodeMs: 2 } };
  const identity = {};
  const responder = useStillResponder({ current: mesh }, { current: { capture: async () => capture, identity: () => identity, located: () => true } }, counter);
  responder.handleControl('owner', { kind: 'still_request', id: 'hit-image', to: ['owner'] });
  // Blob.arrayBuffer completes outside fake timers; wait for its accepted send.
  await vi.waitFor(() => expect(accepted).toHaveBeenCalledTimes(2));
  const [header, payload] = accepted.mock.calls[0];
  now = 1000;
  expect(counter.sample()).toMatchObject({ mode: 'stills', fps: null, bytesPerSecond: packFrame(header, payload!).byteLength * 2 });
  accepted.mockReturnValue(false);
  responder.handleControl('owner', { kind: 'still_request', id: 'refused-image', to: ['owner'] });
  await vi.waitFor(() => expect(accepted).toHaveBeenCalledTimes(4));
  now = 2000;
  expect(counter.sample().bytesPerSecond).toBe(packFrame(header, payload!).byteLength);
});
