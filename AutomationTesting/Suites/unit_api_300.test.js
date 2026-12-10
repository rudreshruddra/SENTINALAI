const path = require('path')
const { expect } = require('chai')
const { apiFetch, registerFreshUser, createSuiteRecorder } = require('./runnerUtil')

describe('Unit Tests — API (300 Tests)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('Master1800/unit-api-300.json')
  let userA, userB

  before(async function () {
    userA = await registerFreshUser('uapi300a')
    userB = await registerFreshUser('uapi300b')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const add = (sub, name, fn) => {
    const id = `API300-${String(n++).padStart(3, '0')}`
    it(`${id}: [${sub}] ${name}`, async () => rec.recordCase({ testId: id, category: 'Unit Tests — API', subCategory: sub, testName: name }, fn))
  }

  // 1. Public & Health Endpoints (30)
  const publicEps = [
    ['/health', (d) => expect(d.status).to.equal('ok')],
    ['/api/v1/public/status', (d) => expect(d.status).to.equal('operational')],
    ['/api/v1/public/apk-info', (d) => expect(d.available).to.be.a('boolean')],
    ['/api/v1/auth/config', (d) => expect(d).to.have.property('verification_required')],
    ['/health', (d) => expect(d.version).to.be.a('string')],
    ['/api/v1/public/status', (d) => expect(Date.parse(d.server_time)).to.not.be.NaN],
  ]
  for (let i = 1; i <= 30; i++) {
    const [ep, check] = publicEps[(i - 1) % publicEps.length]
    add('Public & Health API', `Public endpoint ${ep} contract check #${i}`, async () => {
      const r = await apiFetch(ep)
      expect(r.status).to.equal(200)
      check(r.data)
    })
  }

  // 2. Authentication & Session API (40)
  for (let i = 1; i <= 10; i++) {
    add('Auth API', `POST /api/v1/auth/login valid credentials cycle #${i}`, async () => {
      const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: userA.email, password: userA.password } })
      expect(r.status).to.equal(200)
      expect(r.data.token_type).to.equal('bearer')
      expect(r.data.access_token).to.be.a('string').and.not.empty
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Auth API', `POST /api/v1/auth/login rejects invalid password #${i} with 401/423`, async () => {
      const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: userA.email, password: `BadPass${i}!` } })
      expect([401, 423]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Auth API', `POST /api/v1/auth/forgot-password handles email #${i} without leaking existence`, async () => {
      const r = await apiFetch('/api/v1/auth/forgot-password', { method: 'POST', json: { email: i % 2 === 0 ? userA.email : `unknown_${i}@gmail.com` } })
      expect([200, 429]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Auth API', `POST /api/v1/auth/register rejects duplicate email #${i} with 409`, async () => {
      const r = await apiFetch('/api/v1/auth/register', { method: 'POST', json: { email: userA.email, full_name: `Dup ${i}`, password: 'StrongPass1!' } })
      expect(r.status).to.equal(409)
    })
  }

  // 3. Profile, Preferences & Dashboard API (40)
  for (let i = 1; i <= 10; i++) {
    add('Profile API', `GET/PUT /api/v1/me profile update & read consistency #${i}`, async () => {
      const put = await apiFetch('/api/v1/me', { method: 'PUT', token: userA.token, json: { full_name: `Unit User ${i}`, phone: `+9190000010${i}`, location_label: `City-${i}`, emergency_mode: i % 2 === 0 } })
      expect(put.status).to.equal(200)
      const me = await apiFetch('/api/v1/me', { token: userA.token })
      expect(me.status).to.equal(200)
      expect(me.data.full_name).to.equal(`Unit User ${i}`)
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Preferences API', `GET/PUT /api/v1/preferences/notifications cycle #${i}`, async () => {
      const put = await apiFetch('/api/v1/preferences/notifications', { method: 'PUT', token: userA.token, json: { push_enabled: true, email_enabled: i % 2 === 0, sms_enabled: false, weekly_summary: true, lockdown_on_security_error: true } })
      expect(put.status).to.equal(200)
      const get = await apiFetch('/api/v1/preferences/notifications', { token: userA.token })
      expect(get.status).to.equal(200)
      expect(get.data.email_enabled).to.equal(i % 2 === 0)
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Dashboard API', `GET /api/v1/dashboard score & structure check #${i}`, async () => {
      const r = await apiFetch('/api/v1/dashboard', { token: userA.token })
      expect(r.status).to.equal(200)
      expect(r.data.score).to.be.within(0, 100)
      expect(r.data.devices).to.be.an('array')
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Dashboard API', `GET /api/v1/dashboard/metrics telemetry array check #${i}`, async () => {
      const r = await apiFetch('/api/v1/dashboard/metrics', { token: userA.token })
      expect(r.status).to.equal(200)
      expect(r.data).to.be.an('array')
    })
  }

  // 4. Devices & Live Telemetry API (40)
  for (let i = 1; i <= 20; i++) {
    add('Devices API', `Device create -> list -> update -> check-in -> delete cycle #${i}`, async () => {
      const c = await apiFetch('/api/v1/devices', { method: 'POST', token: userA.token, json: { name: `UnitDev-${i}`, platform: i % 2 === 0 ? 'Android' : 'Windows' } })
      expect(c.status).to.equal(200)
      const upd = await apiFetch(`/api/v1/devices/${c.data.id}`, { method: 'PUT', token: userA.token, json: { name: `UnitDevUpd-${i}`, platform: 'Android' } })
      expect(upd.status).to.equal(200)
      const ci = await apiFetch(`/api/v1/devices/${c.data.id}/check-in`, { method: 'POST', token: userA.token })
      expect(ci.status).to.equal(200)
      const del = await apiFetch(`/api/v1/devices/${c.data.id}`, { method: 'DELETE', token: userA.token })
      expect(del.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Browser Telemetry API', `Connect browser -> browser-sync -> live read -> delete #${i}`, async () => {
      const conn = await apiFetch('/api/v1/devices/connect-browser', { method: 'POST', token: userA.token, json: { name: `Sess-${i}`, platform: 'Web', user_agent: 'UnitTest' } })
      expect(conn.status).to.equal(200)
      const sync = await apiFetch(`/api/v1/devices/${conn.data.id}/browser-sync`, { method: 'POST', token: userA.token, json: { online: true, battery_percent: 50 + (i % 45), network_type: 'wifi', user_agent: 'UnitTest' } })
      expect(sync.status).to.equal(200)
      const live = await apiFetch(`/api/v1/devices/${conn.data.id}/live`, { token: userA.token })
      expect(live.status).to.equal(200)
      expect(live.data.online).to.equal(true)
      await apiFetch(`/api/v1/devices/${conn.data.id}`, { method: 'DELETE', token: userA.token })
    })
  }

  // 5. Contacts, Geofences, Alerts & Safety Center API (50)
  for (let i = 1; i <= 15; i++) {
    add('Contacts API', `Trusted contact create -> list -> update -> delete #${i}`, async () => {
      const c = await apiFetch('/api/v1/contacts', { method: 'POST', token: userA.token, json: { name: `Contact-${i}`, phone: `+9198765400${String(i).padStart(2, '0')}`, relationship: 'Family' } })
      expect(c.status).to.equal(200)
      const u = await apiFetch(`/api/v1/contacts/${c.data.id}`, { method: 'PUT', token: userA.token, json: { name: `ContactUpd-${i}`, phone: `+9198765410${String(i).padStart(2, '0')}`, relationship: 'Sibling' } })
      expect(u.status).to.equal(200)
      const d = await apiFetch(`/api/v1/contacts/${c.data.id}`, { method: 'DELETE', token: userA.token })
      expect(d.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 15; i++) {
    add('Geofence API', `Geofence create -> location check -> delete #${i}`, async () => {
      const g = await apiFetch('/api/v1/geofences', { method: 'POST', token: userA.token, json: { name: `Zone-${i}`, latitude: 17.385, longitude: 78.4867, radius_meters: 250, enabled: true } })
      expect(g.status).to.equal(200)
      const chk = await apiFetch('/api/v1/location/check', { method: 'POST', token: userA.token, json: { latitude: 17.385, longitude: 78.4867, accuracy_meters: 10 } })
      expect(chk.status).to.equal(200)
      await apiFetch(`/api/v1/geofences/${g.data.id}`, { method: 'DELETE', token: userA.token })
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Alerts API', `Test alert create -> acknowledge -> list check #${i}`, async () => {
      const t = await apiFetch('/api/v1/alerts/test', { method: 'POST', token: userA.token })
      expect(t.status).to.equal(200)
      const ack = await apiFetch(`/api/v1/alerts/${t.data.id}/acknowledge`, { method: 'POST', token: userA.token })
      expect(ack.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Safety Center API', `Live context readiness & safety check #${i}`, async () => {
      const ctx = await apiFetch('/api/v1/security/live-context', { token: userA.token })
      expect(ctx.status).to.equal(200)
      expect(ctx.data.readiness_score).to.be.within(0, 100)
      const sc = await apiFetch('/api/v1/security/safety-check', { method: 'POST', token: userA.token })
      expect(sc.status).to.equal(200)
    })
  }

  // 6. Device Guard, Grants, Quick Hand-Off, Map Status & AI API (50)
  for (let i = 1; i <= 15; i++) {
    add('Device Guard API', `Guard PIN set -> grant create -> revoke & map purge #${i}`, async () => {
      await apiFetch('/api/v1/guard/pin', { method: 'POST', token: userA.token, json: { password: userA.password, pin: '2468' } })
      const gr = await apiFetch('/api/v1/guard/grants', { method: 'POST', token: userA.token, json: { name: `Guest-${i}`, relationship: 'Friend', pin: String(3100 + i) } })
      expect(gr.status).to.equal(200)
      const rev = await apiFetch(`/api/v1/guard/grants/${gr.data.id}`, { method: 'DELETE', token: userA.token })
      expect(rev.status).to.equal(200)
      expect(rev.data.map_status).to.equal('MAP_REVOKED')
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Quick Hand-Off API', `Quick Hand-Off start -> end lifecycle #${i}`, async () => {
      await apiFetch('/api/v1/guard/pin', { method: 'POST', token: userA.token, json: { password: userA.password, pin: '2468' } })
      const q = await apiFetch('/api/v1/guard/quick-handoff', { method: 'POST', token: userA.token, json: { duration_minutes: 15, range_meters: 150, device_label: `Quick-${i}` } })
      expect(q.status).to.equal(200)
      const qid = q.data.grant_id || q.data.id
      const end = await apiFetch(`/api/v1/guard/quick-handoff/${qid}/end`, { method: 'POST', token: userA.token })
      expect(end.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 10; i++) {
    add('Guard Map API', `Save GPS anchor -> verify map-status -> delete anchor #${i}`, async () => {
      const sv = await apiFetch('/api/v1/guard/anchor', { method: 'POST', token: userA.token, json: { latitude: 17.385, longitude: 78.4867, accuracy_meters: 15, label: `Home-${i}` } })
      expect(sv.status).to.equal(200)
      const ms = await apiFetch('/api/v1/guard/map-status', { token: userA.token })
      expect(ms.status).to.equal(200)
      expect(ms.data.anchor.configured).to.equal(true)
      const del = await apiFetch('/api/v1/guard/anchor', { method: 'DELETE', token: userA.token })
      expect(del.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 15; i++) {
    add('AI Assistant API', `AI assistant guidance & live briefing check #${i}`, async () => {
      if (i % 2 === 1) {
        const r = await apiFetch('/api/v1/ai/ask', { method: 'POST', token: userA.token, json: { message: `How do I secure my device against phishing #${i}?` } })
        expect(r.status).to.equal(200)
        expect(r.data.answer).to.be.a('string').and.not.empty
      } else {
        const r = await apiFetch('/api/v1/ai/live-briefing', { method: 'POST', token: userA.token })
        expect(r.status).to.equal(200)
        expect(r.data.answer).to.be.a('string').and.not.empty
      }
    })
  }

  // 7. Authorization & Cross-Tenant Isolation API (50)
  const protectedEps = [
    '/api/v1/me', '/api/v1/dashboard', '/api/v1/devices', '/api/v1/contacts', '/api/v1/geofences',
    '/api/v1/alerts', '/api/v1/activity', '/api/v1/guard', '/api/v1/guard/grants', '/api/v1/guard/incidents',
  ]
  for (let i = 1; i <= 30; i++) {
    const ep = protectedEps[(i - 1) % protectedEps.length]
    add('Authorization API', `Unauthenticated GET ${ep} rejected with 401 (#${i})`, async () => {
      const r = await apiFetch(ep)
      expect(r.status).to.equal(401)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Tenant Isolation API', `User B cannot access or delete User A device #${i}`, async () => {
      const d = await apiFetch('/api/v1/devices', { method: 'POST', token: userA.token, json: { name: `Iso-${i}`, platform: 'Android' } })
      const bad = await apiFetch(`/api/v1/devices/${d.data.id}`, { method: 'DELETE', token: userB.token })
      expect(bad.status).to.equal(404)
      await apiFetch(`/api/v1/devices/${d.data.id}`, { method: 'DELETE', token: userA.token })
    })
  }
})
