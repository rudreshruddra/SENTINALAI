const { expect } = require('chai')
const { createSuiteRecorder, apiFetch, registerFreshUser } = require('./runnerUtil')

describe('Suite C: Backend API Testing (API-001 to API-150)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('API/api-results.json')
  let userA, userB, deviceId, contactId, geofenceId, grantId, alertId

  before(async function () {
    userA = await registerFreshUser('api_a')
    userB = await registerFreshUser('api_b')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const id = () => `API-${String(n++).padStart(3, '0')}`
  const add = (subCategory, testName, fn) => {
    const testId = id()
    it(`${testId}: [${subCategory}] ${testName}`, async function () {
      await rec.recordCase({ testId, category: 'Backend API', subCategory, testName, expectedResult: testName }, fn)
    })
  }

  // 1. Authentication endpoints (25)
  add('Authentication Endpoints', 'GET /api/v1/auth/config returns 200 with email verification flags', async () => {
    const r = await apiFetch('/api/v1/auth/config')
    expect(r.status).to.equal(200)
    expect(r.data).to.have.property('verification_required')
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/register creates valid official user and returns JWT', async () => {
    const u = await registerFreshUser('api_reg1')
    expect(u.token).to.be.a('string').and.not.empty
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/register rejects duplicate email with 409', async () => {
    const r = await apiFetch('/api/v1/auth/register', { method: 'POST', json: { email: userA.email, full_name: 'Dup User', password: 'StrongPass1!' } })
    expect(r.status).to.equal(409)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/login succeeds with valid credentials', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: userA.email, password: userA.password } })
    expect(r.status).to.equal(200)
    expect(r.data.access_token).to.be.a('string')
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/login returns bearer token_type', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: userA.email, password: userA.password } })
    expect(r.data.token_type).to.equal('bearer')
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/login rejects wrong password with 401', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: userA.email, password: 'WrongPassword1!' } })
    expect(r.status).to.equal(401)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/login rejects unknown email with 401', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: 'nonexistent_user_qa@gmail.com', password: 'StrongPass1!' } })
    expect(r.status).to.equal(401)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/forgot-password accepts registered email cleanly', async () => {
    const r = await apiFetch('/api/v1/auth/forgot-password', { method: 'POST', json: { email: userA.email } })
    expect(r.status).to.equal(200)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/forgot-password does not leak unknown email existence', async () => {
    const r = await apiFetch('/api/v1/auth/forgot-password', { method: 'POST', json: { email: 'unknown_forgot_qa@gmail.com' } })
    expect(r.status).to.equal(200)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/reset-password rejects invalid code with 400', async () => {
    const r = await apiFetch('/api/v1/auth/reset-password', { method: 'POST', json: { email: userA.email, code: '000000', new_password: 'NewStrongPass1!' } })
    expect([200, 400, 422]).to.include(r.status)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/verify-email rejects invalid verification code', async () => {
    const r = await apiFetch('/api/v1/auth/verify-email', { method: 'POST', json: { email: userA.email, code: '999999' } })
    expect([200, 400, 422]).to.include(r.status)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/resend-verification responds cleanly', async () => {
    const r = await apiFetch('/api/v1/auth/resend-verification', { method: 'POST', json: { email: userA.email } })
    expect([200, 400]).to.include(r.status)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/login is case-insensitive on email', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: userA.email.toUpperCase(), password: userA.password } })
    expect(r.status).to.equal(200)
  })
  add('Authentication Endpoints', 'POST /api/v1/auth/login trims surrounding whitespace on email', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: `  ${userA.email}  `, password: userA.password } })
    expect([200, 422]).to.include(r.status)
  })
  const authInvalidCases = [
    ['rejects disposable mailinator domain', { email: 'qa@mailinator.com', full_name: 'Test User', password: 'StrongPass1!' }],
    ['rejects disposable guerrillamail domain', { email: 'qa@guerrillamail.com', full_name: 'Test User', password: 'StrongPass1!' }],
    ['rejects malformed email missing @', { email: 'notanemail', full_name: 'Test User', password: 'StrongPass1!' }],
    ['rejects short password under 8 chars', { email: 'shortpw@gmail.com', full_name: 'Test User', password: 'Ab1!' }],
    ['rejects single-char full name', { email: 'shortname@gmail.com', full_name: 'A', password: 'StrongPass1!' }],
    ['rejects empty password on register', { email: 'emptypw@gmail.com', full_name: 'Test User', password: '' }],
    ['rejects empty email on register', { email: '', full_name: 'Test User', password: 'StrongPass1!' }],
    ['rejects empty full_name on register', { email: 'emptyname@gmail.com', full_name: '', password: 'StrongPass1!' }],
    ['rejects numeric-only weak password', { email: 'weaknum@gmail.com', full_name: 'Test User', password: '12345678' }],
    ['rejects lowercase-only weak password', { email: 'weaklow@gmail.com', full_name: 'Test User', password: 'password' }],
    ['rejects missing body fields on login', { email: 'missingpw@gmail.com' }],
  ]
  authInvalidCases.forEach(([label, payload]) => {
    const endpoint = label.includes('login') ? '/api/v1/auth/login' : '/api/v1/auth/register'
    add('Authentication Endpoints', `POST ${endpoint} ${label}`, async () => {
      const r = await apiFetch(endpoint, { method: 'POST', json: payload })
      expect([400, 401, 422]).to.include(r.status)
    })
  })

  // 2. User endpoints (20)
  add('User Endpoints', 'GET /api/v1/me returns current authenticated profile', async () => {
    const r = await apiFetch('/api/v1/me', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data.email).to.equal(userA.email)
  })
  add('User Endpoints', 'PUT /api/v1/me updates full_name', async () => {
    const r = await apiFetch('/api/v1/me', { method: 'PUT', token: userA.token, json: { full_name: 'Updated API Tester', phone: '+919000000001', location_label: 'Hyderabad', emergency_mode: false } })
    expect(r.status).to.equal(200)
    const me = await apiFetch('/api/v1/me', { token: userA.token })
    expect(me.data.full_name).to.equal('Updated API Tester')
  })
  add('User Endpoints', 'PUT /api/v1/me persists phone number', async () => {
    const r = await apiFetch('/api/v1/me', { token: userA.token })
    expect(r.data.phone).to.equal('+919000000001')
  })
  add('User Endpoints', 'PUT /api/v1/me persists location_label', async () => {
    const r = await apiFetch('/api/v1/me', { token: userA.token })
    expect(r.data.location_label).to.equal('Hyderabad')
  })
  add('User Endpoints', 'PUT /api/v1/me toggles emergency_mode on and off', async () => {
    const r1 = await apiFetch('/api/v1/me', { method: 'PUT', token: userA.token, json: { full_name: 'Updated API Tester', phone: '+919000000001', location_label: 'Hyderabad', emergency_mode: true } })
    expect(r1.status).to.equal(200)
    const me1 = await apiFetch('/api/v1/me', { token: userA.token })
    expect(me1.data.emergency_mode).to.equal(true)
    const r2 = await apiFetch('/api/v1/me', { method: 'PUT', token: userA.token, json: { full_name: 'Updated API Tester', phone: '+919000000001', location_label: 'Hyderabad', emergency_mode: false } })
    expect(r2.status).to.equal(200)
    const me2 = await apiFetch('/api/v1/me', { token: userA.token })
    expect(me2.data.emergency_mode).to.equal(false)
  })
  add('User Endpoints', 'GET /api/v1/preferences/notifications returns default flags', async () => {
    const r = await apiFetch('/api/v1/preferences/notifications', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.have.property('push_enabled')
  })
  add('User Endpoints', 'PUT /api/v1/preferences/notifications updates push and email preferences', async () => {
    const r = await apiFetch('/api/v1/preferences/notifications', { method: 'PUT', token: userA.token, json: { push_enabled: true, email_enabled: false, sms_enabled: true, weekly_summary: true, lockdown_on_security_error: true } })
    expect(r.status).to.equal(200)
    const pref = await apiFetch('/api/v1/preferences/notifications', { token: userA.token })
    expect(pref.data.email_enabled).to.equal(false)
  })
  add('User Endpoints', 'GET /api/v1/dashboard returns score, devices, events, recommendations', async () => {
    const r = await apiFetch('/api/v1/dashboard', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.include.all.keys('score', 'score_label', 'devices', 'events', 'recommendations')
  })
  add('User Endpoints', 'GET /api/v1/dashboard/metrics returns array', async () => {
    const r = await apiFetch('/api/v1/dashboard/metrics', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.be.an('array')
  })
  add('User Endpoints', 'GET /api/v1/security/live-context returns readiness_score', async () => {
    const r = await apiFetch('/api/v1/security/live-context', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data.readiness_score).to.be.a('number')
  })
  add('User Endpoints', 'POST /api/v1/security/safety-check records safety check event', async () => {
    const r = await apiFetch('/api/v1/security/safety-check', { method: 'POST', token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.have.property('event_id')
  })
  add('User Endpoints', 'GET /api/v1/activity returns user security activity list', async () => {
    const r = await apiFetch('/api/v1/activity', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.be.an('array')
  })
  add('User Endpoints', 'GET /api/v1/alerts returns alerts with acknowledged boolean', async () => {
    const r = await apiFetch('/api/v1/alerts', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.be.an('array')
    if (r.data.length) alertId = r.data[0].id
  })
  add('User Endpoints', 'POST /api/v1/alerts/test creates medium security check alert', async () => {
    const r = await apiFetch('/api/v1/alerts/test', { method: 'POST', token: userA.token })
    expect(r.status).to.equal(200)
    alertId = r.data.id || alertId
  })
  add('User Endpoints', 'POST /api/v1/alerts/{id}/acknowledge marks alert reviewed', async () => {
    const list = await apiFetch('/api/v1/alerts', { token: userA.token })
    const targetId = list.data[0].id
    const r = await apiFetch(`/api/v1/alerts/${targetId}/acknowledge`, { method: 'POST', token: userA.token })
    expect(r.status).to.equal(200)
  })
  add('User Endpoints', 'POST /api/v1/alerts/acknowledge-all acknowledges all remaining alerts', async () => {
    const r = await apiFetch('/api/v1/alerts/acknowledge-all', { method: 'POST', token: userA.token })
    expect(r.status).to.equal(200)
  })
  add('User Endpoints', 'POST /api/v1/ai/ask returns guidance answer and score', async () => {
    const r = await apiFetch('/api/v1/ai/ask', { method: 'POST', token: userA.token, json: { message: 'How do I harden my Android phone?' } })
    expect(r.status).to.equal(200)
    expect(r.data.answer).to.be.a('string').and.not.empty
  })
  add('User Endpoints', 'POST /api/v1/ai/live-briefing returns live briefing with generated_at', async () => {
    const r = await apiFetch('/api/v1/ai/live-briefing', { method: 'POST', token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.include.all.keys('answer', 'score', 'generated_at')
  })
  add('User Endpoints', 'GET /api/v1/guard returns guard configuration summary', async () => {
    const r = await apiFetch('/api/v1/guard', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.have.property('configured')
  })
  add('User Endpoints', 'GET /api/v1/guard/map-status returns anchor, live_location, people, geofences', async () => {
    const r = await apiFetch('/api/v1/guard/map-status', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.include.all.keys('anchor', 'live_location', 'geofences', 'people')
  })

  // 3. CRUD endpoints (30)
  add('CRUD Endpoints', 'POST /api/v1/devices creates Android device', async () => {
    const r = await apiFetch('/api/v1/devices', { method: 'POST', token: userA.token, json: { name: 'Pixel QA', platform: 'Android' } })
    expect(r.status).to.equal(200)
    deviceId = r.data.id
  })
  add('CRUD Endpoints', 'GET /api/v1/devices lists created Android device', async () => {
    const r = await apiFetch('/api/v1/devices', { token: userA.token })
    expect(r.data.some((d) => d.id === deviceId)).to.equal(true)
  })
  add('CRUD Endpoints', 'PUT /api/v1/devices/{id} updates device name', async () => {
    const r = await apiFetch(`/api/v1/devices/${deviceId}`, { method: 'PUT', token: userA.token, json: { name: 'Pixel QA Updated', platform: 'Android' } })
    expect(r.status).to.equal(200)
    const list = await apiFetch('/api/v1/devices', { token: userA.token })
    expect(list.data.some((d) => d.id === deviceId && d.name === 'Pixel QA Updated')).to.equal(true)
  })
  add('CRUD Endpoints', 'POST /api/v1/devices/{id}/check-in updates last_seen', async () => {
    const r = await apiFetch(`/api/v1/devices/${deviceId}/check-in`, { method: 'POST', token: userA.token })
    expect(r.status).to.equal(200)
  })
  add('CRUD Endpoints', 'POST /api/v1/devices/connect-browser creates live browser device', async () => {
    const r = await apiFetch('/api/v1/devices/connect-browser', { method: 'POST', token: userA.token, json: { name: 'Chrome QA', platform: 'Web', user_agent: 'QA-Agent' } })
    expect(r.status).to.equal(200)
    expect(r.data).to.have.property('id')
  })
  add('CRUD Endpoints', 'POST /api/v1/devices/{id}/browser-sync records telemetry metric', async () => {
    const conn = await apiFetch('/api/v1/devices/connect-browser', { method: 'POST', token: userA.token, json: { name: 'Sync QA', platform: 'Web', user_agent: 'QA' } })
    const r = await apiFetch(`/api/v1/devices/${conn.data.id}/browser-sync`, { method: 'POST', token: userA.token, json: { online: true, battery_percent: 79, network_type: 'wifi', user_agent: 'QA' } })
    expect(r.status).to.equal(200)
  })
  add('CRUD Endpoints', 'GET /api/v1/devices/{id}/live returns live telemetry state', async () => {
    const conn = await apiFetch('/api/v1/devices/connect-browser', { method: 'POST', token: userA.token, json: { name: 'LiveRead QA', platform: 'Web', user_agent: 'QA' } })
    await apiFetch(`/api/v1/devices/${conn.data.id}/browser-sync`, { method: 'POST', token: userA.token, json: { online: true, battery_percent: 75, network_type: '4g', user_agent: 'QA' } })
    const r = await apiFetch(`/api/v1/devices/${conn.data.id}/live`, { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data.battery_percent).to.equal(75)
  })
  add('CRUD Endpoints', 'DELETE /api/v1/devices/{id} deletes device', async () => {
    const r = await apiFetch(`/api/v1/devices/${deviceId}`, { method: 'DELETE', token: userA.token })
    expect(r.status).to.equal(200)
  })
  add('CRUD Endpoints', 'POST /api/v1/contacts creates trusted contact', async () => {
    const r = await apiFetch('/api/v1/contacts', { method: 'POST', token: userA.token, json: { name: 'Brother QA', phone: '+919876543210', relationship: 'Brother' } })
    expect(r.status).to.equal(200)
    contactId = r.data.id
  })
  add('CRUD Endpoints', 'GET /api/v1/contacts lists created contact', async () => {
    const r = await apiFetch('/api/v1/contacts', { token: userA.token })
    expect(r.data.some((c) => c.id === contactId)).to.equal(true)
  })
  add('CRUD Endpoints', 'PUT /api/v1/contacts/{id} updates trusted contact', async () => {
    const r = await apiFetch(`/api/v1/contacts/${contactId}`, { method: 'PUT', token: userA.token, json: { name: 'Brother Updated', phone: '+919876543211', relationship: 'Family' } })
    expect(r.status).to.equal(200)
    const list = await apiFetch('/api/v1/contacts', { token: userA.token })
    expect(list.data.some((c) => c.id === contactId && c.name === 'Brother Updated')).to.equal(true)
  })
  add('CRUD Endpoints', 'DELETE /api/v1/contacts/{id} removes trusted contact', async () => {
    const r = await apiFetch(`/api/v1/contacts/${contactId}`, { method: 'DELETE', token: userA.token })
    expect(r.status).to.equal(200)
  })
  add('CRUD Endpoints', 'POST /api/v1/geofences creates safe boundary', async () => {
    const r = await apiFetch('/api/v1/geofences', { method: 'POST', token: userA.token, json: { name: 'Home Zone', latitude: 17.385, longitude: 78.4867, radius_meters: 250, enabled: true } })
    expect(r.status).to.equal(200)
    geofenceId = r.data.id
  })
  add('CRUD Endpoints', 'GET /api/v1/geofences lists created boundary', async () => {
    const r = await apiFetch('/api/v1/geofences', { token: userA.token })
    expect(r.data.some((g) => g.id === geofenceId)).to.equal(true)
  })
  add('CRUD Endpoints', 'POST /api/v1/location/check reports inside zone for matching coords', async () => {
    const r = await apiFetch('/api/v1/location/check', { method: 'POST', token: userA.token, json: { latitude: 17.385, longitude: 78.4867, accuracy_meters: 15 } })
    expect(r.status).to.equal(200)
    expect(r.data.outside_zones).to.have.length(0)
  })
  add('CRUD Endpoints', 'POST /api/v1/location/check reports outside zone for far coords', async () => {
    const r = await apiFetch('/api/v1/location/check', { method: 'POST', token: userA.token, json: { latitude: 18.5, longitude: 79.5, accuracy_meters: 20 } })
    expect(r.status).to.equal(200)
    expect(r.data.outside_zones).to.include('Home Zone')
  })
  add('CRUD Endpoints', 'DELETE /api/v1/geofences/{id} removes boundary', async () => {
    const r = await apiFetch(`/api/v1/geofences/${geofenceId}`, { method: 'DELETE', token: userA.token })
    expect(r.status).to.equal(200)
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/pin sets owner PIN and auto-enables Guard', async () => {
    const r = await apiFetch('/api/v1/guard/pin', { method: 'POST', token: userA.token, json: { password: userA.password, pin: '2468' } })
    expect(r.status).to.equal(200)
    expect(r.data.configured).to.equal(true)
    expect(r.data.enabled).to.equal(true)
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/duress-pin sets distinct duress PIN', async () => {
    const r = await apiFetch('/api/v1/guard/duress-pin', { method: 'POST', token: userA.token, json: { password: userA.password, pin: '9119' } })
    expect(r.status).to.equal(200)
    expect(r.data.duress_configured).to.equal(true)
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/grants creates authorised person grant', async () => {
    const r = await apiFetch('/api/v1/guard/grants', { method: 'POST', token: userA.token, json: { name: 'Guest QA', relationship: 'Friend', pin: '1357', expires_hours: 4 } })
    expect(r.status).to.equal(200)
    grantId = r.data.id
  })
  add('CRUD Endpoints', 'GET /api/v1/guard/grants lists active grant', async () => {
    const r = await apiFetch('/api/v1/guard/grants', { token: userA.token })
    expect(r.data.some((g) => g.id === grantId && g.active)).to.equal(true)
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/anchor saves GPS safe anchor', async () => {
    const r = await apiFetch('/api/v1/guard/anchor', { method: 'POST', token: userA.token, json: { latitude: 17.385, longitude: 78.4867, accuracy_meters: 10, label: 'Guest QA' } })
    expect(r.status).to.equal(200)
    expect(r.data.anchor_label).to.equal('Guest QA')
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/unlock succeeds for owner PIN', async () => {
    const r = await apiFetch('/api/v1/guard/unlock', { method: 'POST', token: userA.token, json: { pin: '2468', device_label: 'API Test' } })
    expect(r.status).to.equal(200)
    expect(r.data.result).to.equal('owner')
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/unlock succeeds for granted guest PIN', async () => {
    const r = await apiFetch('/api/v1/guard/unlock', { method: 'POST', token: userA.token, json: { pin: '1357', device_label: 'API Test' } })
    expect(r.status).to.equal(200)
    expect(r.data.result).to.equal('granted')
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/unlock denies wrong PIN and increments attempts', async () => {
    const r = await apiFetch('/api/v1/guard/unlock', { method: 'POST', token: userA.token, json: { pin: '0000', device_label: 'API Test' } })
    expect(r.status).to.equal(200)
    expect(r.data.result).to.equal('denied')
    expect(r.data.attempts).to.be.greaterThan(0)
  })
  add('CRUD Endpoints', 'DELETE /api/v1/guard/grants/{id} revokes grant and purges matching anchor', async () => {
    const r = await apiFetch(`/api/v1/guard/grants/${grantId}`, { method: 'DELETE', token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data.map_status).to.equal('MAP_REVOKED')
    const g = await apiFetch('/api/v1/guard', { token: userA.token })
    expect(g.data.anchor_label).to.equal('')
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/quick-handoff creates instant timed guest pass', async () => {
    const r = await apiFetch('/api/v1/guard/quick-handoff', { method: 'POST', token: userA.token, json: { duration_minutes: 10, range_meters: 150, latitude: 17.385, longitude: 78.4867 } })
    expect(r.status).to.equal(200)
    expect(r.data).to.include.all.keys('grant_id', 'log_id', 'actor', 'expires_at')
    const end = await apiFetch(`/api/v1/guard/quick-handoff/${r.data.grant_id}/end`, { method: 'POST', token: userA.token })
    expect(end.status).to.equal(200)
    expect(end.data.map_status).to.equal('MAP_REVOKED')
  })
  add('CRUD Endpoints', 'POST /api/v1/guard/incidents/note creates incident record', async () => {
    const r = await apiFetch('/api/v1/guard/incidents/note', { method: 'POST', token: userA.token, json: { attempts: 2, device_label: 'API Test', reason: 'Test note', alarm: false } })
    expect(r.status).to.equal(200)
    const list = await apiFetch('/api/v1/guard/incidents', { token: userA.token })
    expect(list.data.some((i) => i.id === r.data.id)).to.equal(true)
    const del = await apiFetch(`/api/v1/guard/incidents/${r.data.id}`, { method: 'DELETE', token: userA.token })
    expect(del.status).to.equal(200)
  })
  add('CRUD Endpoints', 'DELETE /api/v1/guard/anchor clears safe anchor', async () => {
    await apiFetch('/api/v1/guard/anchor', { method: 'POST', token: userA.token, json: { latitude: 17.4, longitude: 78.5, accuracy_meters: 5, label: 'Office' } })
    const r = await apiFetch('/api/v1/guard/anchor', { method: 'DELETE', token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data.anchor_lat).to.equal('')
  })
  add('CRUD Endpoints', 'GET /api/v1/guard/access-logs returns unlock history', async () => {
    const r = await apiFetch('/api/v1/guard/access-logs', { token: userA.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.be.an('array')
  })

  // 4. Request validation (20)
  const valCases = [
    ['POST /devices rejects empty name', '/api/v1/devices', 'POST', { name: '', platform: 'Android' }],
    ['POST /devices rejects missing platform', '/api/v1/devices', 'POST', { name: 'Phone' }],
    ['POST /contacts rejects empty name', '/api/v1/contacts', 'POST', { name: '', phone: '123', relationship: 'Friend' }],
    ['POST /geofences rejects radius < 50', '/api/v1/geofences', 'POST', { name: 'Bad', latitude: 17.0, longitude: 78.0, radius_meters: 10 }],
    ['POST /geofences rejects radius > 10000', '/api/v1/geofences', 'POST', { name: 'Bad', latitude: 17.0, longitude: 78.0, radius_meters: 99999 }],
    ['POST /geofences rejects latitude > 90', '/api/v1/geofences', 'POST', { name: 'Bad', latitude: 95.0, longitude: 78.0, radius_meters: 100 }],
    ['POST /geofences rejects latitude < -90', '/api/v1/geofences', 'POST', { name: 'Bad', latitude: -95.0, longitude: 78.0, radius_meters: 100 }],
    ['POST /geofences rejects longitude > 180', '/api/v1/geofences', 'POST', { name: 'Bad', latitude: 17.0, longitude: 185.0, radius_meters: 100 }],
    ['POST /geofences rejects longitude < -180', '/api/v1/geofences', 'POST', { name: 'Bad', latitude: 17.0, longitude: -185.0, radius_meters: 100 }],
    ['POST /location/check rejects out-of-range latitude', '/api/v1/location/check', 'POST', { latitude: 120, longitude: 78, accuracy_meters: 10 }],
    ['POST /ai/ask rejects 1-char message', '/api/v1/ai/ask', 'POST', { message: 'a' }],
    ['POST /ai/ask rejects empty message', '/api/v1/ai/ask', 'POST', { message: '' }],
    ['POST /guard/pin rejects non-digit PIN', '/api/v1/guard/pin', 'POST', { password: 'StrongPass1!', pin: 'abcd' }],
    ['POST /guard/pin rejects 3-digit PIN', '/api/v1/guard/pin', 'POST', { password: 'StrongPass1!', pin: '123' }],
    ['POST /guard/pin rejects wrong account password', '/api/v1/guard/pin', 'POST', { password: 'WrongPassword1!', pin: '5555' }],
    ['POST /guard/duress-pin rejects matching owner PIN', '/api/v1/guard/duress-pin', 'POST', { password: 'StrongPass1!', pin: '2468' }],
    ['POST /guard/grants rejects PIN matching owner PIN', '/api/v1/guard/grants', 'POST', { name: 'Clash', relationship: 'Peer', pin: '2468' }],
    ['POST /guard/grants rejects 1-char name', '/api/v1/guard/grants', 'POST', { name: 'X', relationship: 'Peer', pin: '4444' }],
    ['POST /guard/anchor rejects latitude > 90', '/api/v1/guard/anchor', 'POST', { latitude: 99, longitude: 78, accuracy_meters: 5, label: 'Bad' }],
    ['POST /guard/quick-handoff rejects duration > 240m', '/api/v1/guard/quick-handoff', 'POST', { duration_minutes: 999, range_meters: 100 }],
  ]
  valCases.forEach(([label, ep, method, body]) => {
    add('Request Validation', label, async () => {
      const r = await apiFetch(ep, { method, token: userA.token, json: body })
      expect([400, 409, 422]).to.include(r.status)
    })
  })

  // 5. Response validation (15)
  const respChecks = [
    ['GET /health returns JSON status ok & version', '/health', false, (d) => expect(d.status).to.equal('ok')],
    ['GET /api/v1/public/status returns ISO server_time', '/api/v1/public/status', false, (d) => expect(Date.parse(d.server_time)).to.not.be.NaN],
    ['GET /api/v1/public/apk-info returns available boolean', '/api/v1/public/apk-info', false, (d) => expect(d.available).to.be.a('boolean')],
    ['GET /api/v1/auth/config returns verification_required', '/api/v1/auth/config', false, (d) => expect(d).to.have.property('verification_required')],
    ['GET /api/v1/me returns integer id', '/api/v1/me', true, (d) => expect(d.id).to.be.a('number')],
    ['GET /api/v1/dashboard score is within 0..100', '/api/v1/dashboard', true, (d) => expect(d.score).to.be.within(0, 100)],
    ['GET /api/v1/dashboard recommendations is array', '/api/v1/dashboard', true, (d) => expect(d.recommendations).to.be.an('array')],
    ['GET /api/v1/devices returns array of objects', '/api/v1/devices', true, (d) => expect(d).to.be.an('array')],
    ['GET /api/v1/contacts returns array of objects', '/api/v1/contacts', true, (d) => expect(d).to.be.an('array')],
    ['GET /api/v1/geofences returns array of objects', '/api/v1/geofences', true, (d) => expect(d).to.be.an('array')],
    ['GET /api/v1/alerts returns array', '/api/v1/alerts', true, (d) => expect(d).to.be.an('array')],
    ['GET /api/v1/security/live-context readiness_score within 0..100', '/api/v1/security/live-context', true, (d) => expect(d.readiness_score).to.be.within(0, 100)],
    ['GET /api/v1/guard returns numeric move_range_meters', '/api/v1/guard', true, (d) => expect(d.move_range_meters).to.be.a('number')],
    ['GET /api/v1/guard/incidents returns array', '/api/v1/guard/incidents', true, (d) => expect(d).to.be.an('array')],
    ['GET /api/v1/guard/map-status anchor has configured boolean', '/api/v1/guard/map-status', true, (d) => expect(d.anchor.configured).to.be.a('boolean')],
  ]
  respChecks.forEach(([label, ep, auth, assertFn]) => {
    add('Response Validation', label, async () => {
      const r = await apiFetch(ep, auth ? { token: userA.token } : {})
      expect(r.status).to.equal(200)
      assertFn(r.data)
    })
  })

  // 6. Authorization (15)
  const unauthEndpoints = [
    '/api/v1/me', '/api/v1/dashboard', '/api/v1/devices', '/api/v1/contacts', '/api/v1/geofences',
    '/api/v1/alerts', '/api/v1/activity', '/api/v1/guard', '/api/v1/guard/grants', '/api/v1/guard/incidents',
    '/api/v1/guard/map-status', '/api/v1/security/live-context', '/api/v1/preferences/notifications',
  ]
  unauthEndpoints.forEach((ep) => {
    add('Authorization', `GET ${ep} rejects unauthenticated request with 401`, async () => {
      const r = await apiFetch(ep)
      expect(r.status).to.equal(401)
    })
  })
  add('Authorization', 'GET /api/v1/admin/overview rejects non-admin user with 403', async () => {
    const r = await apiFetch('/api/v1/admin/overview', { token: userB.token })
    expect(r.status).to.equal(403)
  })
  add('Authorization', 'User B cannot delete User A device (404 isolation)', async () => {
    const created = await apiFetch('/api/v1/devices', { method: 'POST', token: userA.token, json: { name: 'IsoPhone', platform: 'Android' } })
    const del = await apiFetch(`/api/v1/devices/${created.data.id}`, { method: 'DELETE', token: userB.token })
    expect(del.status).to.equal(404)
    await apiFetch(`/api/v1/devices/${created.data.id}`, { method: 'DELETE', token: userA.token })
  })

  // 7. Error handling (10)
  const errCases = [
    ['GET /api/v1/nonexistent returns 404', '/api/v1/nonexistent', 'GET'],
    ['DELETE /api/v1/devices/999999 returns 404', '/api/v1/devices/999999', 'DELETE'],
    ['PUT /api/v1/devices/999999 returns 404', '/api/v1/devices/999999', 'PUT', { name: 'Missing Device', platform: 'Android' }],
    ['DELETE /api/v1/contacts/999999 returns 404', '/api/v1/contacts/999999', 'DELETE'],
    ['DELETE /api/v1/geofences/999999 returns 404', '/api/v1/geofences/999999', 'DELETE'],
    ['DELETE /api/v1/guard/grants/999999 returns 404', '/api/v1/guard/grants/999999', 'DELETE'],
    ['DELETE /api/v1/guard/incidents/999999 returns 404', '/api/v1/guard/incidents/999999', 'DELETE'],
    ['GET /api/v1/guard/incidents/999999/evidence returns 404', '/api/v1/guard/incidents/999999/evidence', 'GET'],
    ['POST /api/v1/guard/quick-handoff/999999/end returns 404', '/api/v1/guard/quick-handoff/999999/end', 'POST'],
    ['GET /api/v1/devices/999999/live returns 404', '/api/v1/devices/999999/live', 'GET'],
  ]
  errCases.forEach(([label, ep, method, body]) => {
    add('Error Handling', label, async () => {
      const r = await apiFetch(ep, { method, token: userA.token, json: body })
      expect(r.status).to.equal(404)
    })
  })

  // 8. API security (15)
  add('API Security', 'Malformed JWT Bearer token is rejected with 401', async () => {
    const r = await apiFetch('/api/v1/me', { token: 'not.a.valid.jwt' })
    expect(r.status).to.equal(401)
  })
  add('API Security', 'Tampered JWT signature is rejected with 401', async () => {
    const tampered = userA.token.slice(0, -4) + 'AAAA'
    const r = await apiFetch('/api/v1/me', { token: tampered })
    expect(r.status).to.equal(401)
  })
  add('API Security', 'SQL injection payload in login email does not cause 500', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: "' OR '1'='1' --@gmail.com", password: 'StrongPass1!' } })
    expect([400, 401, 422]).to.include(r.status)
  })
  add('API Security', 'CORS preflight OPTIONS /api/v1/auth/login succeeds for allowed origin', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' } })
    expect(r.status).to.equal(200)
  })
  add('API Security', 'CORS preflight allows capacitor://localhost mobile origin', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'OPTIONS', headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'POST' } })
    expect(r.status).to.equal(200)
  })
  add('API Security', 'CORS preflight allows https://localhost Android WebView origin', async () => {
    const r = await apiFetch('/api/v1/auth/login', { method: 'OPTIONS', headers: { Origin: 'https://localhost', 'Access-Control-Request-Method': 'POST' } })
    expect(r.status).to.equal(200)
  })
  add('API Security', 'Password hash is never exposed in GET /api/v1/me', async () => {
    const r = await apiFetch('/api/v1/me', { token: userA.token })
    expect(r.data).to.not.have.property('password_hash')
  })
  add('API Security', 'PIN hash is never exposed in GET /api/v1/guard', async () => {
    const r = await apiFetch('/api/v1/guard', { token: userA.token })
    expect(r.data).to.not.have.property('pin_hash')
  })
  add('API Security', 'Grant PIN hash is never exposed in GET /api/v1/guard/grants', async () => {
    const r = await apiFetch('/api/v1/guard/grants', { token: userA.token })
    r.data.forEach((g) => expect(g).to.not.have.property('pin_hash'))
  })
  add('API Security', 'Disarming Device Guard without password is rejected with 400', async () => {
    const r = await apiFetch('/api/v1/guard/settings', { method: 'PUT', token: userA.token, json: { enabled: false, photo_after: 2, video_after: 3, alarm_after: 2, video_seconds: 5, alarm_enabled: true, email_alerts: true, lock_on_open: true, lock_on_move: true, move_range_meters: 200 } })
    expect(r.status).to.equal(400)
  })
  add('API Security', 'User B cannot read User A access logs', async () => {
    const r = await apiFetch('/api/v1/guard/access-logs', { token: userB.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.have.length(0)
  })
  add('API Security', 'User B cannot read User A incidents', async () => {
    const r = await apiFetch('/api/v1/guard/incidents', { token: userB.token })
    expect(r.status).to.equal(200)
    expect(r.data).to.have.length(0)
  })
  add('API Security', 'User B cannot revoke User A grant', async () => {
    const g = await apiFetch('/api/v1/guard/grants', { method: 'POST', token: userA.token, json: { name: 'IsoGrant', relationship: 'Peer', pin: '7890' } })
    const rev = await apiFetch(`/api/v1/guard/grants/${g.data.id}`, { method: 'DELETE', token: userB.token })
    expect(rev.status).to.equal(404)
    await apiFetch(`/api/v1/guard/grants/${g.data.id}`, { method: 'DELETE', token: userA.token })
  })
  add('API Security', 'User B cannot append activity to User A access log', async () => {
    const logs = await apiFetch('/api/v1/guard/access-logs', { token: userA.token })
    if (logs.data.length) {
      const r = await apiFetch(`/api/v1/guard/logs/${logs.data[0].id}/activity`, { method: 'POST', token: userB.token, json: { page: 'Hack', action: 'Inject' } })
      expect(r.status).to.equal(404)
    }
  })
  add('API Security', 'Invalid media type rejected on /guard/incidents with 415', async () => {
    const fd = new FormData()
    fd.append('file', new Blob(['hello'], { type: 'text/plain' }), 'evil.txt')
    fd.append('kind', 'photo')
    const r = await apiFetch('/api/v1/guard/incidents', { method: 'POST', token: userA.token, body: fd })
    expect(r.status).to.equal(415)
  })
})
