import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/payments': 'http://localhost:4000',
      '/fx':       'http://localhost:4000',
      '/webhooks': 'http://localhost:4000',
    },
  },
});