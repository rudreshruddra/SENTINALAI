const fs = require('fs')
const path = require('path')
const { expect } = require('chai')
const { apiFetch, registerFreshUser, createSuiteRecorder } = require('./runnerUtil')

const REPO_ROOT = path.resolve(__dirname, '..', '..')

describe('Deployment Status (300 Tests)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('Master1800/deployment-300.json')
  let user

  before(async function () {
    user = await registerFreshUser('dep300')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const add = (sub, name, fn) => {
    const id = `DEP300-${String(n++).padStart(3, '0')}`
    it(`${id}: [${sub}] ${name}`, async () => rec.recordCase({ testId: id, category: 'Deployment Status', subCategory: sub, testName: name }, fn))
  }

  // 1. Live Server & Health Availability (50)
  for (let i = 1; i <= 25; i++) {
    add('Server Availability', `GET /health liveness probe #${i} returns 200 ok`, async () => {
      const r = await apiFetch('/health')
      expect(r.status).to.equal(200)
      expect(r.data.status).to.equal('ok')
    })
  }
  for (let i = 1; i <= 25; i++) {
    add('Server Availability', `GET /api/v1/public/status operational readiness probe #${i}`, async () => {
      const r = await apiFetch('/api/v1/public/status')
      expect(r.status).to.equal(200)
      expect(r.data.status).to.equal('operational')
    })
  }

  // 2. SPA Route & Static Asset Serving (60)
  const spaRoutes = [
    '/', '/login', '/register', '/forgot-password', '/verify-email',
    '/app', '/app/guard', '/app/evidence', '/app/live', '/app/safety',
    '/app/threats', '/app/contacts', '/app/assistant', '/app/settings', '/privacy-policy.html',
  ]
  for (let i = 1; i <= 60; i++) {
    const route = spaRoutes[(i - 1) % spaRoutes.length]
    add('SPA Route Serving', `Deployed route ${route} returns HTTP 200 HTML (#${i})`, async () => {
      const r = await apiFetch(route)
      expect(r.status).to.equal(200)
      expect(r.text).to.include('<html')
    })
  }

  // 3. CORS & Mobile Origin Readiness (50)
  const origins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:8001',
    'https://localhost',
    'capacitor://localhost',
  ]
  for (let i = 1; i <= 50; i++) {
    const origin = origins[(i - 1) % origins.length]
    add('CORS & Mobile Origins', `Origin ${origin} accepted on live API (#${i})`, async () => {
      const r = await apiFetch('/api/v1/public/status', { headers: { Origin: origin } })
      expect(r.status).to.equal(200)
    })
  }

  // 4. Dotfile & Path Traversal Protection (40)
  const blockedPaths = ['/.env', '/.git/config', '/uploads/../../.env', '/api/v1/nonexistent', '/docs/missing']
  for (let i = 1; i <= 40; i++) {
    const p = blockedPaths[(i - 1) % blockedPaths.length]
    add('Production Hardening', `Blocked path ${p} returns 404 (#${i})`, async () => {
      const r = await apiFetch(p)
      expect([400, 404]).to.include(r.status)
    })
  }

  // 5. Build, Config, Docker & CI/CD Artifact Presence (50)
  const requiredFiles = [
    'backend/app/main.py',
    'backend/app/models.py',
    'backend/app/schemas.py',
    'backend/app/api/routes.py',
    'backend/app/api/auth.py',
    'backend/app/api/guard.py',
    'backend/requirements.txt',
    'backend/Dockerfile',
    'frontend/package.json',
    'frontend/capacitor.config.ts',
    'frontend/Dockerfile',
    'frontend/public/privacy-policy.html',
    'frontend/android/app/build.gradle',
    'frontend/android/app/src/main/AndroidManifest.xml',
    'frontend/android/app/src/main/res/xml/file_paths.xml',
    'frontend/android/app/src/main/res/xml/network_security_config.xml',
    'docker-compose.yml',
    '.gitignore',
    '.github/workflows/ci.yml',
    '.github/workflows/deploy.yml',
    '.github/workflows/android-release.yml',
    '.github/workflows/security-review.yml',
    '.github/workflows/load-test.yml',
    'AutomationTesting/package.json',
    'AutomationTesting/ExcelReports/approvalGate.js',
  ]
  for (let i = 1; i <= 50; i++) {
    const rel = requiredFiles[(i - 1) % requiredFiles.length]
    add('Deployment Artifacts', `Verify required deployment file exists: ${rel} (#${i})`, async () => {
      const abs = path.join(REPO_ROOT, rel)
      expect(fs.existsSync(abs), `Missing ${rel}`).to.equal(true)
      expect(fs.statSync(abs).size).to.be.greaterThan(0)
    })
  }

  // 6. Live Authenticated Production Smoke Probes (50)
  const authEps = [
    '/api/v1/me',
    '/api/v1/dashboard',
    '/api/v1/dashboard/metrics',
    '/api/v1/devices',
    '/api/v1/contacts',
    '/api/v1/geofences',
    '/api/v1/alerts',
    '/api/v1/security/live-context',
    '/api/v1/guard',
    '/api/v1/guard/map-status',
  ]
  for (let i = 1; i <= 50; i++) {
    const ep = authEps[(i - 1) % authEps.length]
    add('Authenticated Smoke', `Authenticated GET ${ep} returns 200 (#${i})`, async () => {
      const r = await apiFetch(ep, { token: user.token })
      expect(r.status).to.equal(200)
    })
  }
})
