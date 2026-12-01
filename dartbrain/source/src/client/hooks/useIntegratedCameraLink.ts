import { useEffect, useState } from 'react';
import { MAX_PAIRED_DEVICES } from '../lib/deviceStorage';
import type { ScorerIdentity } from '../lib/scorerStorage';

interface CameraCredentials {
  identity: ScorerIdentity;
  tokenHash: string;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Same proof as an externally paired scorer. Both sockets live here, so no pairing code travels. */
export async function createIntegratedCameraCredentials(): Promise<CameraCredentials> {
  const deviceId = hex(crypto.getRandomValues(new Uint8Array(16)));
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return { identity: { deviceId, token }, tokenHash: hex(new Uint8Array(digest)) };
}

/** Keep this camera private to this page, including when a tab is duplicated or another tab uses /scorer. */
export function useIntegratedCameraLink(
  send: (message: object) => void, connected: boolean, enabled: boolean, activeExternalCount = 0,
): { identity: ScorerIdentity | null; error: string | null } {
  const [credentials, setCredentials] = useState<CameraCredentials | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = activeExternalCount >= MAX_PAIRED_DEVICES;
  const wanted = enabled && !full;

  useEffect(() => {
    setCredentials(null);
    setError(null);
    if (!wanted) return;
    let disposed = false;
    void createIntegratedCameraCredentials().then(value => {
      if (!disposed) setCredentials(value);
    }).catch(() => {
      if (!disposed) setError('Öffne DartBrain über seine lokale HTTPS-Adresse, um die Kamera zu verbinden.');
    });
    return () => { disposed = true; };
  }, [wanted]);

  useEffect(() => {
    if (!wanted || !connected || !credentials) return;
    const { identity, tokenHash } = credentials;
    send({
      type: 'activate_devices', temporary: true,
      devices: [{ deviceId: identity.deviceId, tokenHash, grabbedAt: Date.now() }],
    });
    return () => send({ type: 'deactivate_device', deviceId: identity.deviceId });
  }, [wanted, connected, credentials, send]);

  return {
    identity: wanted ? credentials?.identity ?? null : null,
    error: enabled && full ? 'Alle Kameraplätze sind belegt. Gib zuerst eine andere Kamera frei.' : enabled ? error : null,
  };
}
