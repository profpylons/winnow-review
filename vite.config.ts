import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'src/client',
  plugins: [react()],
  build: { outDir: '../../dist/client', emptyOutDir: true },
  worker: { format: 'es' },
  server: { proxy: { '/api': 'http://localhost:5174', '/plugins': 'http://localhost:5174' } },
  test: { root: '.', include: ['src/**/*.test.ts'] },
})
