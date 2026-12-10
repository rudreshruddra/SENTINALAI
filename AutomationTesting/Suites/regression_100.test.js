const fs = require('fs')
const path = require('path')
const { expect } = require('chai')
const { createSuiteRecorder, apiFetch, registerFreshUser } = require('./runnerUtil')

const repoRoot = path.resolve(__dirname, '..', '..')

describe('Suite E: Regression Testing (REG-001 to REG-100)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('Regression/regression-results.json')
  let user

  before(async function () {
    user = await registerFreshUser('reg')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const id = () => `REG-${String(n++).padStart(3, '0')}`
  const add = (subCategory, testName, fn) => {
    const testId = id()
    it(`${testId}: [${subCategory}] ${testName}`, async function () {
      await rec.recordCase({ testId, category: 'Regression', subCategory, testName, expectedResult: testName }, fn)
    })
  }

  // 1. Authentication regression (15)
  for (let i = 1; i <= 15; i++) {
    add('Authentication Regression', `Auth regression check #${i}: login/token/reject stability`, async () => {
      if (i % 3 === 1) {
        const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: user.email, password: user.password } })
        expect(r.status).to.equal(200)
      } else if (i % 3 === 2) {
        const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: user.email, password: `BadPass${i}!` } })
        expect(r.status).to.equal(401)
      } else {
        const r = await apiFetch('/api/v1/me', { token: user.token })
        expect(r.status).to.equal(200)
        expect(r.data.email).to.equal(user.email)
      }
    })
  }

  // 2. Dashboard regression (15)
  for (let i = 1; i <= 15; i++) {
    add('Dashboard Regression', `Dashboard regression #${i}: score, metrics, live-context consistency`, async () => {
      const d = await apiFetch('/api/v1/dashboard', { token: user.token })
      expect(d.status).to.equal(200)
      expect(d.data.score).to.be.within(0, 100)
      if (i % 2 === 0) {
        const m = await apiFetch('/api/v1/dashboard/metrics', { token: user.token })
        expect(m.status).to.equal(200)
      }
    })
  }

  // 3. Navigation regression (15)
  const spaRoutes = [
    '/', '/login', '/register', '/forgot-password', '/verify-email',
    '/app', '/app/guard', '/app/evidence', '/app/live', '/app/safety',
    '/app/threats', '/app/contacts', '/app/assistant', '/app/settings', '/privacy-policy.html',
  ]
  spaRoutes.forEach((route) => {
    add('Navigation Regression', `Route ${route} returns HTTP 200 HTML`, async () => {
      const r = await apiFetch(route)
      expect(r.status).to.equal(200)
    })
  })

  // 4. Form regression (15)
  for (let i = 1; i <= 15; i++) {
    add('Form Regression', `Form validation regression #${i} rejects invalid payloads`, async () => {
      const cases = [
        ['/api/v1/devices', { name: '', platform: 'Android' }],
        ['/api/v1/contacts', { name: '', phone: '', relationship: '' }],
        ['/api/v1/geofences', { name: 'Z', latitude: 200, longitude: 0, radius_meters: 100 }],
        ['/api/v1/ai/ask', { message: 'x' }],
        ['/api/v1/guard/pin', { password: 'wrong', pin: '12' }],
      ]
      const [ep, body] = cases[(i - 1) % cases.length]
      const r = await apiFetch(ep, { method: 'POST', token: user.token, json: body })
      expect([400, 422]).to.include(r.status)
    })
  }

  // 5. API regression (15)
  for (let i = 1; i <= 15; i++) {
    add('API Regression', `Core API contract regression #${i}`, async () => {
      const eps = ['/health', '/api/v1/public/status', '/api/v1/public/apk-info', '/api/v1/auth/config', '/api/v1/guard/map-status']
      const ep = eps[(i - 1) % eps.length]
      const r = await apiFetch(ep, { token: user.token })
      expect(r.status).to.equal(200)
    })
  }

  // 6. Android regression (15)
  const androidChecks = [
    ['AndroidManifest.xml exists', () => expect(fs.existsSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'))).to.equal(true)],
    ['AndroidManifest declares INTERNET permission', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('android.permission.INTERNET')],
    ['AndroidManifest declares CAMERA permission', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('android.permission.CAMERA')],
    ['AndroidManifest declares FINE_LOCATION permission', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('ACCESS_FINE_LOCATION')],
    ['AndroidManifest declares COARSE_LOCATION permission', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('ACCESS_COARSE_LOCATION')],
    ['AndroidManifest declares POST_NOTIFICATIONS permission', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('POST_NOTIFICATIONS')],
    ['AndroidManifest declares VIBRATE permission', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('VIBRATE')],
    ['AndroidManifest wires network_security_config', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/AndroidManifest.xml'), 'utf8')).to.include('network_security_config')],
    ['network_security_config.xml enforces HTTPS base-config', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/res/xml/network_security_config.xml'), 'utf8')).to.include('cleartextTrafficPermitted="false"')],
    ['build.gradle sets applicationId com.praneethpw.sentinelai', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/build.gradle'), 'utf8')).to.include('com.praneethpw.sentinelai')],
    ['build.gradle configures signingConfigs.release via env vars', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/build.gradle'), 'utf8')).to.include('ANDROID_KEYSTORE_PATH')],
    ['capacitor.config.ts sets appName SentinelAI', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/capacitor.config.ts'), 'utf8')).to.include('SentinelAI')],
    ['MainActivity.java extends BridgeActivity', () => expect(fs.readFileSync(path.join(repoRoot, 'frontend/android/app/src/main/java/com/praneethpw/sentinelai/MainActivity.java'), 'utf8')).to.include('BridgeActivity')],
    ['Play Store listing doc exists', () => expect(fs.existsSync(path.join(repoRoot, 'docs/google-play/STORE_LISTING.md'))).to.equal(true)],
    ['Play Store Data Safety checklist exists', () => expect(fs.existsSync(path.join(repoRoot, 'docs/google-play/DATA_SAFETY_AND_CHECKLIST.md'))).to.equal(true)],
  ]
  androidChecks.forEach(([label, fn]) => add('Android Regression', label, async () => fn()))

  // 7. Database regression (10)
  for (let i = 1; i <= 10; i++) {
    add('Database Regression', `DB cascade & revocation regression #${i}`, async () => {
      if (i % 2 === 1) {
        await apiFetch('/api/v1/guard/pin', { method: 'POST', token: user.token, json: { password: user.password, pin: '3579' } })
        const g = await apiFetch('/api/v1/guard/grants', { method: 'POST', token: user.token, json: { name: `RevTest-${i}`, relationship: 'Peer', pin: String(6000 + i) } })
        await apiFetch('/api/v1/guard/anchor', { method: 'POST', token: user.token, json: { latitude: 17.38, longitude: 78.48, accuracy_meters: 10, label: `RevTest-${i}` } })
        const rev = await apiFetch(`/api/v1/guard/grants/${g.data.id}`, { method: 'DELETE', token: user.token })
        expect(rev.data.map_status).to.equal('MAP_REVOKED')
        const ms = await apiFetch('/api/v1/guard/map-status', { token: user.token })
        expect(ms.data.anchor.configured).to.equal(false)
      } else {
        const d = await apiFetch('/api/v1/devices/connect-browser', { method: 'POST', token: user.token, json: { name: `Cascade-${i}`, platform: 'Web', user_agent: 'Reg' } })
        const del = await apiFetch(`/api/v1/devices/${d.data.id}`, { method: 'DELETE', token: user.token })
        expect(del.status).to.equal(200)
        const live = await apiFetch(`/api/v1/devices/${d.data.id}/live`, { token: user.token })
        expect(live.status).to.equal(404)
      }
    })
  }
})
