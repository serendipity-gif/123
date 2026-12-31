import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { aiAnalysisProxy } from './vite-ai-proxy.ts'

export default defineConfig({
  plugins: [react(), aiAnalysisProxy()],
  server: {
    host: 'localhost',
    port: 5174,
    strictPort: true,
  },
  preview: {
    host: 'localhost',
    port: 5174,
    strictPort: true,
  },
})
