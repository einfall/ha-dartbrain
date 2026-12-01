import { cpSync, createReadStream, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { build as bundle } from 'esbuild';
// The `.ts` is load-bearing: Vite's default config loader bundles this file and would resolve the
// path without it, but `--configLoader native` hands the file to Node, which does not guess
// extensions. It also means palette.ts must stay erasable — Node strips types rather than compiling
// them, so an enum or a parameter property there breaks config loading — and its Mantine import
// must stay `import type`, or loading this config pulls in the browser bundle.
import { checkDartBrainDataDir, devClientRoots } from './src/server/dartbrainPaths.ts';

const projectDir = fileURLToPath(new URL('.', import.meta.url));
checkDartBrainDataDir(projectDir);
const allowedClientFiles = devClientRoots(projectDir);
if (process.env.NODE_ENV === 'test') {
  // The layout browser test mounts a single React fixture from outside the client source tree.
  allowedClientFiles.push(fileURLToPath(new URL('./tests/e2e/visitInputFixture.tsx', import.meta.url)));
}

// LiteRT loads its WASM runtime from /wasm/ at runtime (src/client/vision/model.js). Those files
// ship inside the npm package, so rather than committing a copy into public/ they are served
// straight out of node_modules in dev and copied once at build.
const wasmDir = fileURLToPath(new URL('./node_modules/@litertjs/core/wasm/', import.meta.url));

/**
 * Cross-origin isolation → SharedArrayBuffer → LiteRT's threaded WASM build.
 *
 * The same three `staticServing.ts` puts on every production response, because development is now
 * the same shape: one origin serving the page, its assets and its socket. They were two headers
 * here for as long as the dev client had a port and an origin of its own; keeping them two after
 * that stopped being true would only mean development and production disagreeing about what a
 * client response looks like, in the direction that hides a mistake until release.
 */
const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function litertWasm(): Plugin {
  return {
    name: 'litert-wasm',
    configureServer(server) {
      server.middlewares.use('/wasm', (req, res, next) => {
        const name = (req.url ?? '').split('?')[0]?.replace(/^\//, '');
        if (!name || name.includes('..')) return next();
        const file = wasmDir + name;
        if (!existsSync(file)) return next();

        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        // LiteRT's threaded build starts a worker from this directory. In a cross-origin isolated
        // document the worker script must carry the isolation headers itself, or Chrome blocks it
        // with ERR_BLOCKED_BY_RESPONSE and model loading hangs forever with no error. This route is
        // Vite middleware and answers before `server.headers` would, so it sets them itself.
        for (const [header, value] of Object.entries(ISOLATION_HEADERS)) res.setHeader(header, value);
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      cpSync(wasmDir, fileURLToPath(new URL('./dist/client/wasm/', import.meta.url)), { recursive: true });
    },
  };
}

/** LiteRT requires a classic worker, including when Vite serves unbundled modules in development. */
function classicModelWorker(): Plugin {
  return {
    name: 'classic-model-worker',
    configureServer(server) {
      server.middlewares.use('/wasm/model-worker.js', async (_req, res, next) => {
        try {
          const { outputFiles } = await bundle({
            entryPoints: [fileURLToPath(new URL('./src/client/vision/model.worker.ts', import.meta.url))],
            bundle: true, format: 'iife', target: 'es2022', write: false,
            define: { 'import.meta.env.DEV': 'false', 'import.meta.env.VITE_E2E': 'false' },
          });
          res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store', ...ISOLATION_HEADERS });
          res.end(outputFiles[0].text);
        } catch (error) { next(error); }
      });
    },
  };
}

/**
 * The application's version, from the one place it is declared.
 *
 * Substituted into the client below rather than fetched from the server: a release *is* the source,
 * so the bundle and the server it talks to are built from the same snapshot and a round trip could
 * not tell the page anything the build does not already know.
 */
const APP_VERSION = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
).version as string;

export default defineConfig({
  plugins: [react(), classicModelWorker(), litertWasm()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  resolve: {
    alias: {
      '@shared': new URL('./src/shared', import.meta.url).pathname,
    },
  },
  root: 'src/client',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  // The LiteRT loader resolves its .wasm file relative to the classic worker's own URL.
  worker: { rolldownOptions: { output: { entryFileNames: 'wasm/[name]-[hash].js' } } },
  // No port, host or proxy: this server is not started on its own. `src/server/devClient.ts`
  // mounts it as middleware inside the API server, which owns the port and answers `/ws` itself.
  server: {
    // The server also owns operator credentials and imported media in its data directory.
    fs: { strict: true, allow: allowedClientFiles },
    // Without these the app still runs, but LiteRT silently falls back to single-threaded WASM —
    // it only opts into threads when crossOriginIsolated is true. Nothing here is cross-origin, so
    // applying them to every document costs nothing.
    headers: ISOLATION_HEADERS,
  },
});
