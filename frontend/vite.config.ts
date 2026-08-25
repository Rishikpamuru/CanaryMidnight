import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Bind all interfaces, not just localhost - needed so the dev server is
    // reachable from outside the Linux dev container (Docker port publishing
    // maps host:container ports, but only reaches an app that's actually
    // listening on 0.0.0.0 inside the container).
    host: true,
  },
});
