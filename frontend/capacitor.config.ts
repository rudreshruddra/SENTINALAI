import type { CapacitorConfig } from '@capacitor/cli'

const serverUrl = process.env.CAP_SERVER_URL?.trim()

const config: CapacitorConfig = {
  appId: 'com.praneethpw.sentinelai',
  appName: 'SentinelAI',
  webDir: 'dist',
  server: serverUrl
    ? { url: serverUrl, cleartext: serverUrl.startsWith('http://') }
    : { androidScheme: 'https', cleartext: true },
  android: { allowMixedContent: true },
}

export default config
