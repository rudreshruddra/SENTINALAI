const { expect } = require('chai')
const { createSuiteRecorder, apiFetch, registerFreshUser } = require('./runnerUtil')

describe('Suite H: Performance Validation (PERF-001 to PERF-025)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('Performance/performance-25-results.json')
  let user

  before(async function () {
    user = await registerFreshUser('perf')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const id = () => `PERF-${String(n++).padStart(3, '0')}`
  const add = (subCategory, testName, fn) => {
    const testId = id()
    it(`${testId}: [${subCategory}] ${testName}`, async function () {
      await rec.recordCase({ testId, category: 'Performance Validation', subCategory, testName, expectedResult: testName }, fn)
    })
  }

  // 1. API response validation (5)
  const endpoints = ['/health', '/api/v1/public/status', '/api/v1/auth/config', '/api/v1/dashboard', '/api/v1/guard/map-status']
  endpoints.forEach((ep) => {
    add('API Response Validation', `${ep} responds 200 under 1500ms`, async () => {
      const t0 = Date.now()
      const r = await apiFetch(ep, { token: user.token })
      const ms = Date.now() - t0
      expect(r.status).to.equal(200)
      expect(ms).to.be.lessThan(1500)
      return `HTTP 200 in ${ms}ms`
    })
  })

  // 2. Concurrent request validation (5)
  ;[5, 10, 15, 20, 25].forEach((concurrency) => {
    add('Concurrent Request Validation', `${concurrency} parallel requests to /health all return 200`, async () => {
      const t0 = Date.now()
      const results = await Promise.all(Array.from({ length: concurrency }, () => apiFetch('/health')))
      const ms = Date.now() - t0
      expect(results.every((r) => r.status === 200)).to.equal(true)
      return `${concurrency} concurrent requests succeeded in ${ms}ms`
    })
  })

  // 3. Response-time validation (5)
  const timedEps = ['/api/v1/me', '/api/v1/devices', '/api/v1/contacts', '/api/v1/alerts', '/api/v1/security/live-context']
  timedEps.forEach((ep) => {
    add('Response-Time Validation', `Average of 3 sequential calls to ${ep} is under 1000ms`, async () => {
      const times = []
      for (let i = 0; i < 3; i++) {
        const t0 = Date.now()
        const r = await apiFetch(ep, { token: user.token })
        expect(r.status).to.equal(200)
        times.push(Date.now() - t0)
      }
      const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length)
      expect(avg).to.be.lessThan(1000)
      return `avg=${avg}ms (${times.join(', ')}ms)`
    })
  })

  // 4. Error-rate validation (5)
  ;[1, 2, 3, 4, 5].forEach((batch) => {
    add('Error-Rate Validation', `Mixed endpoint batch #${batch} achieves 0% unexpected 5xx errors`, async () => {
      const eps = ['/health', '/api/v1/public/status', '/api/v1/dashboard', '/api/v1/guard']
      const res = await Promise.all(eps.map((ep) => apiFetch(ep, { token: user.token })))
      const failures = res.filter((r) => r.status >= 500).length
      expect(failures).to.equal(0)
      return `0/4 server errors`
    })
  })

  // 5. Resource and stability validation (5)
  for (let i = 1; i <= 5; i++) {
    add('Resource & Stability', `Sustained CRUD stability cycle #${i} completes cleanly under 2000ms`, async () => {
      const t0 = Date.now()
      const d = await apiFetch('/api/v1/devices', { method: 'POST', token: user.token, json: { name: `PerfDev-${i}`, platform: 'Android' } })
      expect(d.status).to.equal(200)
      const del = await apiFetch(`/api/v1/devices/${d.data.id}`, { method: 'DELETE', token: user.token })
      expect(del.status).to.equal(200)
      const ms = Date.now() - t0
      expect(ms).to.be.lessThan(2000)
      return `Create+Delete cycle in ${ms}ms`
    })
  }
})
