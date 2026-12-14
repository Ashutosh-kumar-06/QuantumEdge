import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  // Keep frontend and backend configuration in the repository-root .env.
  envDir: '..',
  plugins: [react()],
  server: {
    allowedHosts: ['quantumedge.duckdns.org']
  }
})

