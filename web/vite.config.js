import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { LAB_TITLE } from './src/labTitle.js'

const labTitle = () => ({
  name: 'lab-title',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('%LAB_TITLE%', LAB_TITLE) },
})

export default defineConfig({
  plugins: [labTitle(), react()],
  server: {
    port: 7722,
    proxy: { '/api': 'http://127.0.0.1:7720' },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.js'],
  },
})
