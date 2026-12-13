import type { CapacitorConfig } from '@capacitor/cli'

const serverUrl = process.env.CAP_SERVER_URL?.trim()

const config: CapacitorConfig = {
  appId: 'com.rudresh.sentinelai',
  appName: 'ZolGuard',
  webDir: 'dist',
  server: serverUrl
    ? { url: serverUrl, cleartext: serverUrl.startsWith('http://') }
    : { androidScheme: 'https', cleartext: true },
  android: { allowMixedContent: true },
  plugins: {
    FirebaseAuthentication: {
      providers: ['phone', 'google.com'],
    },
  },
}

export default config
