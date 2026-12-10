const path = require('path')
const { expect } = require('chai')
const { apiFetch, registerFreshUser, createSuiteRecorder } = require('./runnerUtil')

describe('Load Testing — Performance (300 Tests)', function () {
  this.timeout(180000)
  const rec = createSuiteRecorder('Master1800/load-perf-300.json')
  let user

  before(async function () {
    user = await registerFreshUser('perf300')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const add = (sub, name, fn) => {
    const id = `PERF300-${String(n++).padStart(3, '0')}`
    it(`${id}: [${sub}] ${name}`, async () => rec.recordCase({ testId: id, category: 'Load Testing — Performance', subCategory: sub, testName: name }, fn))
  }

  // 1. Public Endpoint Latency SLA (< 1500ms) (60)
  const pubEps = ['/health', '/api/v1/public/status', '/api/v1/public/apk-info', '/api/v1/auth/config']
  for (let i = 1; i <= 60; i++) {
    const ep = pubEps[(i - 1) % pubEps.length]
    add('Latency SLA', `Public GET ${ep} responds 200 under 1500ms (#${i})`, async () => {
      const t0 = Date.now()
      const r = await apiFetch(ep)
      const ms = Date.now() - t0
      expect(r.status).to.equal(200)
      expect(ms).to.be.lessThan(1500)
    })
  }

  // 2. Authenticated Endpoint Latency SLA (< 1500ms) (60)
  const authEps = ['/api/v1/me', '/api/v1/dashboard', '/api/v1/devices', '/api/v1/contacts', '/api/v1/alerts', '/api/v1/guard/map-status']
  for (let i = 1; i <= 60; i++) {
    const ep = authEps[(i - 1) % authEps.length]
    add('Authenticated Latency', `Authenticated GET ${ep} responds 200 under 1500ms (#${i})`, async () => {
      const t0 = Date.now()
      const r = await apiFetch(ep, { token: user.token })
      const ms = Date.now() - t0
      expect(r.status).to.equal(200)
      expect(ms).to.be.lessThan(1500)
    })
  }

  // 3. Concurrent Burst Throughput Checks (60)
  for (let i = 1; i <= 60; i++) {
    const concurrency = 5 + (i % 6) * 3
    add('Concurrent Throughput', `Burst #${i}: ${concurrency} parallel /health requests succeed with 0% error`, async () => {
      const t0 = Date.now()
      const res = await Promise.all(Array.from({ length: concurrency }, () => apiFetch('/health')))
      const ms = Date.now() - t0
      expect(res.every((r) => r.status === 200)).to.equal(true)
      expect(ms).to.be.lessThan(3000)
    })
  }

  // 4. Authenticated Parallel Read Stress (60)
  for (let i = 1; i <= 60; i++) {
    add('Parallel Auth Reads', `Parallel batch #${i}: 4 concurrent authenticated reads succeed under 2000ms`, async () => {
      const t0 = Date.now()
      const res = await Promise.all([
        apiFetch('/api/v1/me', { token: user.token }),
        apiFetch('/api/v1/dashboard', { token: user.token }),
        apiFetch('/api/v1/security/live-context', { token: user.token }),
        apiFetch('/api/v1/guard', { token: user.token }),
      ])
      const ms = Date.now() - t0
      expect(res.every((r) => r.status === 200)).to.equal(true)
      expect(ms).to.be.lessThan(2000)
    })
  }

  // 5. Write-Read-Delete Stability Under Load (60)
  for (let i = 1; i <= 60; i++) {
    add('Sustained CRUD Stability', `Sustained CRUD latency cycle #${i} completes under 2000ms`, async () => {
      const t0 = Date.now()
      const c = await apiFetch('/api/v1/devices', { method: 'POST', token: user.token, json: { name: `PerfDev-${i}`, platform: 'Android' } })
      expect(c.status).to.equal(200)
      const d = await apiFetch(`/api/v1/devices/${c.data.id}`, { method: 'DELETE', token: user.token })
      expect(d.status).to.equal(200)
      expect(Date.now() - t0).to.be.lessThan(2000)
    })
  }
})
