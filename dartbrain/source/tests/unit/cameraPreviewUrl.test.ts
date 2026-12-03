import { expect, it } from 'vitest';
import { cameraPreviewUrl } from '../../src/client/lib/cameraPreviewUrl';

it('resolves a native WS preview against the local API root, preserving other resource forms', () => {
  const raw = '/api/dartbrain/camera-preview/12345678-1234-4123-8123-123456789abc';
  expect(cameraPreviewUrl(raw)).toBe(raw);
  for (const image of ['data:image/jpeg;base64,/9j/2Q==', '/api/ingress/example' + raw, 'https://camera.example' + raw, '/unexpected/path']) {
    expect(cameraPreviewUrl(image)).toBe(image);
  }
});
