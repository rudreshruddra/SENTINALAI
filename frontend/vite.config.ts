import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  envDir: '..',
  plugins: [react()],
  define: {
    __APP_BUILD_TS__: Math.floor(Date.now() / 1000),
  },
})
