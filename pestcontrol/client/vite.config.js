import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite config.
 *
 * The dev server PROXIES /api and /health to the Express API rather than asking
 * the browser to call it cross-origin. That is not just to dodge CORS: the API
 * hands back a refresh token as an httpOnly cookie scoped to /api/v1/auth, and a
 * cross-site request would need SameSite=None plus Secure, which is a much weaker
 * posture than same-origin. Proxying keeps the whole session same-origin in dev
 * and in preview, so what works locally is what works in production.
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');

  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3010';

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        '/health': { target: apiTarget, changeOrigin: true },
      },
    },
    preview: {
      port: 4173,
      strictPort: true,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        '/health': { target: apiTarget, changeOrigin: true },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
    },
  };
});
