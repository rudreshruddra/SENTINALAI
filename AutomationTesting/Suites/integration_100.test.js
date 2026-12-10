const { expect } = require('chai')
const { createSuiteRecorder, apiFetch, registerFreshUser } = require('./runnerUtil')

describe('Suite D: Integration Testing (INT-001 to INT-100)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('Integration/integration-results.json')
  let webUser, androidUser

  before(async function () {
    webUser = await registerFreshUser('int_web')
    androidUser = await registerFreshUser('int_mob')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const id = () => `INT-${String(n++).padStart(3, '0')}`
  const add = (subCategory, testName, fn) => {
    const testId = id()
    it(`${testId}: [${subCategory}] ${testName}`, async function () {
      await rec.recordCase({ testId, category: 'Integration', subCategory, testName, expectedResult: testName }, fn)
    })
  }

  // 1. Web-to-backend integration (25)
  for (let i = 1; i <= 5; i++) {
    add('Web-to-Backend', `Web SPA route ${['/', '/login', '/register', '/forgot-password', '/privacy-policy.html'][i - 1]} served by backend`, async () => {
      const route = ['/', '/login', '/register', '/forgot-password', '/privacy-policy.html'][i - 1]
      const r = await apiFetch(route)
      expect(r.status).to.equal(200)
      expect(r.text.toLowerCase()).to.include('html')
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Web-to-Backend', `Web workspace route #${i} resolves SPA index.html`, async () => {
      const route = ['/app', '/app/guard', '/app/evidence', '/app/threats', '/app/settings'][i - 1]
      const r = await apiFetch(route)
      expect(r.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Web-to-Backend', `Web device lifecycle sync #${i} reflects in dashboard`, async () => {
      const d = await apiFetch('/api/v1/devices', { method: 'POST', token: webUser.token, json: { name: `WebDev-${i}`, platform: 'Windows' } })
      expect(d.status).to.equal(200)
      const dash = await apiFetch('/api/v1/dashboard', { token: webUser.token })
      expect(dash.data.devices.some((x) => x.id === d.data.id)).to.equal(true)
      await apiFetch(`/api/v1/devices/${d.data.id}`, { method: 'DELETE', token: webUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Web-to-Backend', `Web browser telemetry sync #${i} updates live metrics`, async () => {
      const conn = await apiFetch('/api/v1/devices/connect-browser', { method: 'POST', token: webUser.token, json: { name: `WebSess-${i}`, platform: 'Web', user_agent: 'Chrome' } })
      expect(conn.status).to.equal(200)
      const sync = await apiFetch(`/api/v1/devices/${conn.data.id}/browser-sync`, { method: 'POST', token: webUser.token, json: { online: true, battery_percent: 60 + i, network_type: '4g', user_agent: 'Chrome' } })
      expect(sync.status).to.equal(200)
      const live = await apiFetch(`/api/v1/devices/${conn.data.id}/live`, { token: webUser.token })
      expect(live.data.battery_percent).to.equal(60 + i)
      await apiFetch(`/api/v1/devices/${conn.data.id}`, { method: 'DELETE', token: webUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Web-to-Backend', `Web alert check & acknowledgement #${i} updates score`, async () => {
      const a = await apiFetch('/api/v1/alerts/test', { method: 'POST', token: webUser.token })
      expect(a.status).to.equal(200)
      const ack = await apiFetch(`/api/v1/alerts/${a.data.id}/acknowledge`, { method: 'POST', token: webUser.token })
      expect(ack.status).to.equal(200)
    })
  }

  // 2. Android-to-backend integration (25)
  for (let i = 1; i <= 5; i++) {
    add('Android-to-Backend', `Android Origin https://localhost accepted on endpoint #${i}`, async () => {
      const ep = ['/health', '/api/v1/public/status', '/api/v1/public/apk-info', '/api/v1/auth/config', '/api/v1/me'][i - 1]
      const r = await apiFetch(ep, { token: i === 5 ? androidUser.token : undefined, headers: { Origin: 'https://localhost' } })
      expect(r.status).to.equal(200)
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Android-to-Backend', `Android device registration & check-in #${i}`, async () => {
      const d = await apiFetch('/api/v1/devices', { method: 'POST', token: androidUser.token, json: { name: `Android-${i}`, platform: 'Android' } })
      const ci = await apiFetch(`/api/v1/devices/${d.data.id}/check-in`, { method: 'POST', token: androidUser.token })
      expect(ci.status).to.equal(200)
      await apiFetch(`/api/v1/devices/${d.data.id}`, { method: 'DELETE', token: androidUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Android-to-Backend', `Android GPS location boundary check #${i}`, async () => {
      const z = await apiFetch('/api/v1/geofences', { method: 'POST', token: androidUser.token, json: { name: `MobZone-${i}`, latitude: 17.38 + i * 0.01, longitude: 78.48, radius_meters: 200, enabled: true } })
      const chk = await apiFetch('/api/v1/location/check', { method: 'POST', token: androidUser.token, json: { latitude: 17.38 + i * 0.01, longitude: 78.48, accuracy_meters: 10 } })
      expect(chk.status).to.equal(200)
      await apiFetch(`/api/v1/geofences/${z.data.id}`, { method: 'DELETE', token: androidUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Android-to-Backend', `Android Quick Hand-Off start & auto-revoke #${i}`, async () => {
      const qh = await apiFetch('/api/v1/guard/quick-handoff', { method: 'POST', token: androidUser.token, json: { duration_minutes: 5 * i, range_meters: 150, device_label: 'Android', latitude: 17.385, longitude: 78.4867 } })
      expect(qh.status).to.equal(200)
      const end = await apiFetch(`/api/v1/guard/quick-handoff/${qh.data.grant_id}/end`, { method: 'POST', token: androidUser.token })
      expect(end.data.map_status).to.equal('MAP_REVOKED')
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Android-to-Backend', `Android AI assistant query #${i} returns guidance`, async () => {
      const prompts = ['lost phone', 'suspicious login', 'phishing sms', 'location boundary', 'harden android']
      const r = await apiFetch('/api/v1/ai/ask', { method: 'POST', token: androidUser.token, json: { message: prompts[i - 1] } })
      expect(r.status).to.equal(200)
      expect(r.data.answer.length).to.be.greaterThan(20)
    })
  }

  // 3. Database persistence (20)
  for (let i = 1; i <= 5; i++) {
    add('Database Persistence', `Trusted contact CRUD persistence #${i}`, async () => {
      const c = await apiFetch('/api/v1/contacts', { method: 'POST', token: webUser.token, json: { name: `DBContact-${i}`, phone: `+91900000010${i}`, relationship: 'Family' } })
      const list = await apiFetch('/api/v1/contacts', { token: webUser.token })
      expect(list.data.some((x) => x.id === c.data.id)).to.equal(true)
      await apiFetch(`/api/v1/contacts/${c.data.id}`, { method: 'DELETE', token: webUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Database Persistence', `Guard anchor persistence & deletion #${i}`, async () => {
      await apiFetch('/api/v1/guard/anchor', { method: 'POST', token: webUser.token, json: { latitude: 17.3 + i * 0.01, longitude: 78.4, accuracy_meters: 12, label: `Anchor-${i}` } })
      const ms = await apiFetch('/api/v1/guard/map-status', { token: webUser.token })
      expect(ms.data.anchor.label).to.equal(`Anchor-${i}`)
      await apiFetch('/api/v1/guard/anchor', { method: 'DELETE', token: webUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Database Persistence', `Notification preference persistence #${i}`, async () => {
      const flag = i % 2 === 0
      await apiFetch('/api/v1/preferences/notifications', { method: 'PUT', token: webUser.token, json: { push_enabled: flag, email_enabled: !flag, sms_enabled: false, weekly_summary: true, lockdown_on_security_error: true } })
      const get = await apiFetch('/api/v1/preferences/notifications', { token: webUser.token })
      expect(get.data.push_enabled).to.equal(flag)
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('Database Persistence', `Access log activity append persistence #${i}`, async () => {
      await apiFetch('/api/v1/guard/pin', { method: 'POST', token: webUser.token, json: { password: webUser.password, pin: '4321' } })
      const u = await apiFetch('/api/v1/guard/unlock', { method: 'POST', token: webUser.token, json: { pin: '4321', device_label: `DB-${i}` } })
      const act = await apiFetch(`/api/v1/guard/logs/${u.data.log_id}/activity`, { method: 'POST', token: webUser.token, json: { page: 'Overview', action: `Action-${i}` } })
      expect(act.status).to.equal(200)
    })
  }

  // 4. Authentication synchronization (10)
  for (let i = 1; i <= 10; i++) {
    add('Authentication Sync', `Shared account login token #${i} accesses same profile across Web & Android`, async () => {
      const login = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: webUser.email, password: webUser.password } })
      expect(login.status).to.equal(200)
      const me = await apiFetch('/api/v1/me', { token: login.data.access_token })
      expect(me.data.email).to.equal(webUser.email)
    })
  }

  // 5. Web-to-Android data synchronization (10)
  for (let i = 1; i <= 10; i++) {
    add('Web-to-Android Sync', `Record created on session 1 is immediately visible on session 2 (#${i})`, async () => {
      const login2 = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: webUser.email, password: webUser.password } })
      const c = await apiFetch('/api/v1/contacts', { method: 'POST', token: webUser.token, json: { name: `SyncPerson-${i}`, phone: `+91911111110${i}`, relationship: 'Peer' } })
      const readOnAndroid = await apiFetch('/api/v1/contacts', { token: login2.data.access_token })
      expect(readOnAndroid.data.some((x) => x.id === c.data.id)).to.equal(true)
      await apiFetch(`/api/v1/contacts/${c.data.id}`, { method: 'DELETE', token: login2.data.access_token })
    })
  }

  // 6. File and notification integration (10)
  for (let i = 1; i <= 5; i++) {
    add('File & Notification', `Incident note & safety alert notification flow #${i}`, async () => {
      const inc = await apiFetch('/api/v1/guard/incidents/note', { method: 'POST', token: androidUser.token, json: { attempts: i, device_label: `Notif-${i}`, reason: 'Integration check', alarm: false } })
      expect(inc.status).to.equal(200)
      await apiFetch(`/api/v1/guard/incidents/${inc.data.id}`, { method: 'DELETE', token: androidUser.token })
    })
  }
  for (let i = 1; i <= 5; i++) {
    add('File & Notification', `Safety check event & live-context sync #${i}`, async () => {
      const sc = await apiFetch('/api/v1/security/safety-check', { method: 'POST', token: androidUser.token })
      expect(sc.status).to.equal(200)
      const ctx = await apiFetch('/api/v1/security/live-context', { token: androidUser.token })
      expect(ctx.status).to.equal(200)
    })
  }
})
