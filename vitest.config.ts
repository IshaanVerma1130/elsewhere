import { configDefaults, defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  test: {
    environment: 'node',
    environmentMatchGlobs: [['**/*.tsx', 'jsdom']],
    globals: true,
    env: loadEnv(mode, process.cwd(), ''),
    setupFiles: ['./vitest.setup.ts'],
    // Git worktrees for parallel work live under .claude/worktrees/, each a
    // whole copy of the repo: without this, one run tested every copy.
    exclude: [...configDefaults.exclude, '.claude/**'],
    // Integration test files share one physical Postgres database
    // (DATABASE_URL_TEST), so they must not run concurrently — two files
    // mutating the same tables at once can race each other's fixtures even
    // when each file scopes its own cleanup correctly.
    fileParallelism: false,
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
}))
