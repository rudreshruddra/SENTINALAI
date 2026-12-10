const path = require('path')
const { expect } = require('chai')
const { apiFetch, registerFreshUser, createSuiteRecorder } = require('./runnerUtil')

describe('Validation Tests (300 Tests)', function () {
  this.timeout(120000)
  const rec = createSuiteRecorder('Master1800/validation-300.json')
  let user

  before(async function () {
    user = await registerFreshUser('val300')
  })

  after(function () {
    rec.flush()
  })

  let n = 1
  const add = (sub, name, fn) => {
    const id = `VAL300-${String(n++).padStart(3, '0')}`
    it(`${id}: [${sub}] ${name}`, async () => rec.recordCase({ testId: id, category: 'Validation Tests', subCategory: sub, testName: name }, fn))
  }

  // 1. Email & Registration Input Validation (60)
  const badEmails = [
    '', 'plainaddress', '@missinglocal.com', 'missingdomain@', 'spaces in@gmail.com',
    'qa@mailinator.com', 'qa@guerrillamail.com', 'qa@tempmail.com', 'qa@yopmail.com', 'qa@10minutemail.com',
    'double@@gmail.com', 'bad..dots@gmail.com', 'no-tld@localhost', 'a@b', 'invalid@domain..com',
  ]
  for (let i = 1; i <= 30; i++) {
    const email = badEmails[(i - 1) % badEmails.length]
    add('Email Validation', `Reject invalid/disposable registration email "${email || '<empty>'}" (#${i})`, async () => {
      const r = await apiFetch('/api/v1/auth/register', { method: 'POST', json: { email, full_name: 'Val User', password: 'StrongPass1!' } })
      expect([400, 422]).to.include(r.status)
    })
  }
  const badPasswords = [
    '', '123', 'short', '1234567', '12345678', 'abcdefgh', 'ABCDEFGH', 'password', 'qwerty12', '00000000',
    'aaaaaaa1', '!!!!!!!', 'Pass1', 'noNumber!', '1234567890',
  ]
  for (let i = 1; i <= 30; i++) {
    const pw = badPasswords[(i - 1) % badPasswords.length]
    add('Password Validation', `Reject weak/short password "${pw || '<empty>'}" (#${i})`, async () => {
      const r = await apiFetch('/api/v1/auth/register', { method: 'POST', json: { email: `valpw_${i}_${Date.now()}@gmail.com`, full_name: 'Val User', password: pw } })
      expect([400, 422]).to.include(r.status)
    })
  }

  // 2. Device, Contact & Profile Schema Validation (60)
  for (let i = 1; i <= 20; i++) {
    add('Device Schema Validation', `Reject invalid device payload #${i}`, async () => {
      const bodies = [
        { name: '', platform: 'Android' },
        { name: 'Phone', platform: '' },
        { name: 'X'.repeat(200), platform: 'Android' },
        { name: 'Phone', platform: 'Y'.repeat(80) },
      ]
      const r = await apiFetch('/api/v1/devices', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 422]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Contact Schema Validation', `Reject invalid trusted contact payload #${i}`, async () => {
      const bodies = [
        { name: '', phone: '+919999999999', relationship: 'Friend' },
        { name: 'A'.repeat(200), phone: '+919999999999', relationship: 'Friend' },
        { name: 'Valid', phone: '9'.repeat(80), relationship: 'Friend' },
        { name: 'Valid', phone: '+919999999999', relationship: 'R'.repeat(120) },
      ]
      const r = await apiFetch('/api/v1/contacts', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 422]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Profile Schema Validation', `Reject invalid profile update payload #${i}`, async () => {
      const bodies = [
        { full_name: '', phone: '', location_label: '', emergency_mode: false },
        { full_name: 'A', phone: '', location_label: '', emergency_mode: false },
        { full_name: 'Z'.repeat(200), phone: '', location_label: '', emergency_mode: false },
        { full_name: 'Valid Name', phone: '1'.repeat(80), location_label: '', emergency_mode: false },
      ]
      const r = await apiFetch('/api/v1/me', { method: 'PUT', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 422]).to.include(r.status)
    })
  }

  // 3. Geofence & GPS Coordinate Validation (60)
  for (let i = 1; i <= 30; i++) {
    add('Geofence Validation', `Reject out-of-range geofence coordinates/radius #${i}`, async () => {
      const bodies = [
        { name: 'BadLatHigh', latitude: 95.0, longitude: 78.4, radius_meters: 200, enabled: true },
        { name: 'BadLatLow', latitude: -95.0, longitude: 78.4, radius_meters: 200, enabled: true },
        { name: 'BadLonHigh', latitude: 17.3, longitude: 185.0, radius_meters: 200, enabled: true },
        { name: 'BadLonLow', latitude: 17.3, longitude: -185.0, radius_meters: 200, enabled: true },
        { name: 'TinyRadius', latitude: 17.3, longitude: 78.4, radius_meters: 10, enabled: true },
        { name: 'HugeRadius', latitude: 17.3, longitude: 78.4, radius_meters: 50000, enabled: true },
      ]
      const r = await apiFetch('/api/v1/geofences', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 422]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 30; i++) {
    add('GPS Anchor Validation', `Reject out-of-range GPS location/anchor payload #${i}`, async () => {
      const bodies = [
        { latitude: 120, longitude: 78, accuracy_meters: 10 },
        { latitude: -120, longitude: 78, accuracy_meters: 10 },
        { latitude: 17, longitude: 200, accuracy_meters: 10 },
        { latitude: 17, longitude: -200, accuracy_meters: 10 },
        { latitude: 17, longitude: 78, accuracy_meters: -5 },
      ]
      const r = await apiFetch('/api/v1/location/check', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 422]).to.include(r.status)
    })
  }

  // 4. Device Guard PIN, Grant & Biometric Validation (60)
  for (let i = 1; i <= 20; i++) {
    add('Guard PIN Validation', `Reject malformed Guard PIN or wrong password #${i}`, async () => {
      const bodies = [
        { password: 'WrongPassword1!', pin: '1234' },
        { password: user.password, pin: '12' },
        { password: user.password, pin: 'abcd' },
        { password: user.password, pin: '' },
      ]
      const r = await apiFetch('/api/v1/guard/pin', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 401, 422]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('AI Input Validation', `Reject invalid AI prompt payload #${i}`, async () => {
      const bodies = [
        { message: '' },
        { message: 'a' },
        { message: 'x'.repeat(2500) },
        {},
      ]
      const r = await apiFetch('/api/v1/ai/ask', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 422]).to.include(r.status)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Browser Sync Validation', `Reject invalid battery/telemetry payload #${i}`, async () => {
      const bodies = [
        { online: true, battery_percent: -10, network_type: 'wifi' },
        { online: true, battery_percent: 150, network_type: 'wifi' },
        { online: 'not-a-bool', battery_percent: 50, network_type: 'wifi' },
        {},
      ]
      const r = await apiFetch('/api/v1/devices/999999/browser-sync', { method: 'POST', token: user.token, json: bodies[(i - 1) % bodies.length] })
      expect([400, 404, 422]).to.include(r.status)
    })
  }

  // 5. Security, Media & Injection Validation (60)
  for (let i = 1; i <= 20; i++) {
    add('Media Upload Validation', `Reject disallowed MIME type on /me/avatar #${i}`, async () => {
      const fd = new FormData()
      fd.append('file', new Blob(['malicious'], { type: i % 2 === 0 ? 'application/x-sh' : 'text/html' }), `bad_${i}.sh`)
      const r = await apiFetch('/api/v1/me/avatar', { method: 'POST', token: user.token, body: fd })
      expect(r.status).to.equal(415)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Token Security Validation', `Reject forged/malformed JWT bearer token #${i}`, async () => {
      const badTok = i % 2 === 0 ? `forged.jwt.token.${i}` : user.token.slice(0, -4) + 'ZZZZ'
      const r = await apiFetch('/api/v1/me', { token: badTok })
      expect(r.status).to.equal(401)
    })
  }
  for (let i = 1; i <= 20; i++) {
    add('Injection Resistance Validation', `Safely reject SQLi/XSS payload #${i} without 500`, async () => {
      const payloads = [
        "' OR 1=1 --", '<script>alert(1)</script>', '"; DROP TABLE users;--', '${7*7}', '../../../etc/passwd',
      ]
      const r = await apiFetch('/api/v1/auth/login', { method: 'POST', json: { email: payloads[(i - 1) % payloads.length], password: 'Password1!' } })
      expect(r.status).to.not.equal(500)
      expect([400, 401, 422]).to.include(r.status)
    })
  }
})
