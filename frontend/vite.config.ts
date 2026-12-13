import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  envDir: '..',
  plugins: [react()],
  define: {
    __APP_BUILD_TS__: Math.floor(Date.now() / 1000),
    __APP_VERSION_NAME__: JSON.stringify(process.env.ANDROID_VERSION_NAME || '1.1.latest'),
    __APP_VERSION_CODE__: Number(process.env.ANDROID_VERSION_CODE || 0),
  },
})
