import { defineConfig } from 'vite';

// base './' : dist klasörü herhangi bir alt dizinden çevrimdışı servis edilebilir.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
