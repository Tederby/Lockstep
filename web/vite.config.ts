import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootAssetsMapsDir = resolve(__dirname, '../assets/maps');

/**
 * Serves root `assets/maps/*.png` directly during standalone `vite` dev (`?mock=1`)
 * without duplicating floorplan PNGs inside `web/public/`.
 */
function serveRepoMapAssetsPlugin(): Plugin {
  return {
    name: 'lockstep-serve-repo-map-assets',
    configureServer(server) {
      server.middlewares.use('/assets/maps', (req, res, next) => {
        const clean = (req.url ?? '').split('?')[0]?.replace(/^\/+/, '') ?? '';
        if (!clean || clean.includes('..')) {
          next();
          return;
        }
        const filePath = resolve(rootAssetsMapsDir, clean);
        if (filePath.startsWith(rootAssetsMapsDir) && existsSync(filePath)) {
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.end(readFileSync(filePath));
          return;
        }
        next();
      });
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [serveRepoMapAssetsPlugin()],
  server: {
    port: 5173,
    host: true,
    fs: {
      allow: [resolve(__dirname, '..')]
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      },
      '/ws': {
        target: 'ws://localhost:3000',
        ws: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false
  }
});
