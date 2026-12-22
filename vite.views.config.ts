import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Plugin views ship as one ES module each, React and styles included, loaded by the page from /plugins/<id>.js.
export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'dist/views',
    emptyOutDir: true,
    lib: { entry: { callgraph: 'src/views/callgraph/index.tsx' }, formats: ['es'] },
  },
})
