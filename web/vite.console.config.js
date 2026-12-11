import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// ConsoleViews.test carries sibling-source pin checks and its own React Flow
// mock. Run it explicitly after the ordinary suite; do not hide it in excludes.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.js'],
    include: ['src/agent-run/ConsoleViews.test.jsx'],
    env: { CONSOLE_SOURCE_ROOT: process.env.MERIDIAN_CANONICAL_CHECKOUT || '' },
  },
})
