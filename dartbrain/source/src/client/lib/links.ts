export const SOURCE_CODE_URL = 'https://github.com/einfall/ha-dartbrain/tree/main/dartbrain/source';

// Resolve against the bundled asset so Home and Settings also work beneath HA Ingress.
const guidePath = import.meta.env.DEV ? '/spielanleitung/index.html' : '../spielanleitung/index.html';
export const GAME_GUIDE_URL = new URL(guidePath, import.meta.url).href;
