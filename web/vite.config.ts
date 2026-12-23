import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootAssetsMapsDir = resolve(__dirname, '../assets/maps');
const outAssetsMapsDir = resolve(__dirname, 'dist/assets/maps');

/**
 * Serves root `assets/maps/*.png` during standalone `vite` dev (`?mock=1`)
 * and copies them into `web/dist/assets/maps/` on production builds (for Vercel CDN).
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
    },
    closeBundle() {
      if (!existsSync(rootAssetsMapsDir)) return;
      mkdirSync(outAssetsMapsDir, { recursive: true });
      for (const file of ['1f.png', '2f.png', 'b1f.png']) {
        const src = resolve(rootAssetsMapsDir, file);
        if (existsSync(src)) {
          copyFileSync(src, resolve(outAssetsMapsDir, file));
        }
      }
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
