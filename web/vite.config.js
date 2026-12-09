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
    // shared/story's .mjs and shared HopDetail's node:test suites run under node --test.
    // ConsoleViews.test needs the meta-repo's sibling shared/ source tree. Run
    // it here with vitest.console.config.js; console-kit.pin.test owns the local pin.
    exclude: ['**/node_modules/**', '**/dist/**', 'src/story/**/*.test.mjs', 'src/vendor/**/*.test.mjs', 'src/agent-run/ConsoleViews.test.jsx'],
  },
})
