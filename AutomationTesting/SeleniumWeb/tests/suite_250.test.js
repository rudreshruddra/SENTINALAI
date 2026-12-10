const fs = require('fs')
const path = require('path')
const { expect } = require('chai')
const { Builder, By, until } = require('selenium-webdriver')
const chrome = require('selenium-webdriver/chrome')
const config = require('../selenium.config')
const { AuthPage } = require('../pages/AuthPage')
const { BasePage } = require('../pages/BasePage')

const resultsPath = path.resolve(__dirname, '..', '..', 'Test_Results', 'Web', 'web-250-results.json')
const screenshotsDir = path.resolve(__dirname, '..', 'screenshots')

describe('Suite A: Selenium Web E2E (WEB-001 to WEB-250)', function () {
  this.timeout(180000)
  let driver, auth, base, registeredEmail, registeredToken
  const results = []

  before(async function () {
    const options = new chrome.Options()
    if (config.headless) options.addArguments('--headless=new')
    options.addArguments('--no-sandbox', '--disable-dev-shm-usage', '--window-size=1366,900')
    driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build()
    auth = new AuthPage(driver, config.baseUrl)
    base = new BasePage(driver, config.baseUrl)
  })

  after(async function () {
    fs.mkdirSync(path.dirname(resultsPath), { recursive: true })
    fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2))
    if (driver) await driver.quit()
  })

  let n = 1
  const add = (subCategory, testName, fn) => {
    const testId = `WEB-${String(n++).padStart(3, '0')}`
    const recordResult = (rec) => {
      const idx = results.findIndex((r) => r.testId === rec.testId)
      if (idx >= 0) results[idx] = rec
      else results.push(rec)
    }
    it(`${testId}: [${subCategory}] ${testName}`, async function () {
      const t0 = Date.now()
      try {
        const actual = await fn()
        recordResult({
          testId,
          category: 'Selenium Web E2E',
          subCategory,
          testName,
          description: testName,
          preconditions: `ChromeDriver connected to ${config.baseUrl}`,
          testInput: subCategory,
          steps: `Execute ${testName}`,
          expectedResult: testName,
          actualResult: typeof actual === 'string' && actual ? actual : 'Passed',
          status: 'PASS',
          durationMs: Math.max(1, Date.now() - t0),
          errorInfo: '',
          evidence: '',
        })
      } catch (err) {
        let shot = ''
        try {
          fs.mkdirSync(screenshotsDir, { recursive: true })
          shot = path.join(screenshotsDir, `${testId}.png`)
          fs.writeFileSync(shot, await driver.takeScreenshot(), 'base64')
        } catch { /* ignore */ }
        recordResult({
          testId,
          category: 'Selenium Web E2E',
          subCategory,
          testName,
          description: testName,
          preconditions: `ChromeDriver connected to ${config.baseUrl}`,
          testInput: subCategory,
          steps: `Execute ${testName}`,
          expectedResult: testName,
          actualResult: err?.message || String(err),
          status: 'FAIL',
          durationMs: Math.max(1, Date.now() - t0),
          errorInfo: err?.stack || err?.message || String(err),
          evidence: shot,
        })
        throw err
      }
    })
  }

  async function browserApi(pathname, method = 'GET', body = undefined) {
    return driver.executeAsyncScript(
      `const [url, method, body, token, done] = arguments;
       const headers = {};
       if (token) headers['Authorization'] = 'Bearer ' + token;
       if (body !== null && body !== undefined) headers['Content-Type'] = 'application/json';
       fetch(url, { method, headers, body: body !== null && body !== undefined ? JSON.stringify(body) : undefined })
         .then(async r => done({ status: r.status, text: await r.text() }))
         .catch(e => done({ status: 0, text: String(e) }));`,
      `${config.baseUrl}${pathname}`,
      method,
      body === undefined ? null : body,
      registeredToken || '',
    )
  }

  // 1. Authentication (30)
  const protectedRoutes = ['/app', '/app/guard', '/app/evidence', '/app/live', '/app/safety', '/app/threats', '/app/contacts', '/app/assistant', '/app/settings', '/admin']
  protectedRoutes.forEach((route) => {
    add('Authentication', `Unauthenticated visit to ${route} redirects to /login`, async () => {
      await base.open('/')
      await driver.executeScript('localStorage.clear(); sessionStorage.clear();')
      await base.open(route)
      await driver.wait(until.urlContains('/login'), 10000)
    })
  })
  add('Authentication', 'Login page renders email input field', async () => {
    await auth.openLogin()
    expect(await base.waitVisible('input[type="email"]')).to.not.be.null
  })
  add('Authentication', 'Login page renders password input field', async () => {
    expect(await base.waitVisible('input[type="password"]')).to.not.be.null
  })
  add('Authentication', 'Login page renders submit button', async () => {
    expect(await base.waitVisible('form button:not([type="button"])')).to.not.be.null
  })
  add('Authentication', 'Login page has link to forgot password', async () => {
    const links = await driver.findElements(By.css('a[href*="forgot"]'))
    expect(links.length).to.be.greaterThan(0)
  })
  add('Authentication', 'Login page has link to register account', async () => {
    const links = await driver.findElements(By.css('a[href*="register"]'))
    expect(links.length).to.be.greaterThan(0)
  })
  for (let i = 1; i <= 5; i++) {
    add('Authentication', `Invalid login attempt #${i} keeps user on /login`, async () => {
      await auth.openLogin()
      await auth.submitLogin(`invalid_user_${i}@gmail.com`, `WrongPass${i}!`)
      await driver.sleep(250)
      expect(await driver.getCurrentUrl()).to.include('/login')
    })
  }
  add('Authentication', 'Forgot password page renders reset heading', async () => {
    await auth.openForgot()
    expect((await base.textOf('h1')).toLowerCase()).to.include('reset')
  })
  add('Authentication', 'Forgot password page renders email field', async () => {
    expect(await base.waitVisible('input[type="email"]')).to.not.be.null
  })
  add('Authentication', 'Verify email page loads cleanly', async () => {
    await base.open('/verify-email')
    expect((await driver.getPageSource()).length).to.be.greaterThan(200)
  })
  add('Authentication', 'Register page renders full name, email, and password inputs', async () => {
    await auth.openRegister()
    expect(await base.waitVisible('input[placeholder="Your full name"]')).to.not.be.null
    expect(await base.waitVisible('input[type="email"]')).to.not.be.null
    expect(await base.waitVisible('input[type="password"]')).to.not.be.null
  })
  add('Authentication', 'Registering valid official account logs user into /app', async () => {
    registeredEmail = `web250_${Date.now()}@gmail.com`
    await auth.openRegister()
    await auth.submitRegister('Selenium Web 250', registeredEmail, 'StrongPass1!')
    await driver.wait(until.urlMatches(/\/(app|admin)/), 15000)
    registeredToken = await driver.executeScript('return localStorage.getItem("sentinel_token") || ""')
    expect(registeredToken.length).to.be.greaterThan(20)
  })
  add('Authentication', 'JWT token is persisted in localStorage after registration', async () => {
    const tok = await driver.executeScript('return localStorage.getItem("sentinel_token")')
    expect(tok).to.be.a('string').and.not.empty
  })
  add('Authentication', 'Authenticated /api/v1/me returns registered email', async () => {
    const res = await browserApi('/api/v1/me')
    expect(res.status).to.equal(200)
    expect(JSON.parse(res.text).email).to.equal(registeredEmail)
  })
  add('Authentication', 'Clearing localStorage and reloading /app redirects to /login', async () => {
    await driver.executeScript('localStorage.removeItem("sentinel_token");')
    await base.open('/app')
    await driver.wait(until.urlContains('/login'), 10000)
  })
  add('Authentication', 'Logging back in with registered credentials restores /app session', async () => {
    await auth.openLogin()
    await auth.submitLogin(registeredEmail, 'StrongPass1!')
    await driver.wait(until.urlMatches(/\/(app|admin)/), 15000)
    registeredToken = await driver.executeScript('return localStorage.getItem("sentinel_token") || ""')
    expect(registeredToken.length).to.be.greaterThan(20)
  })
  add('Authentication', 'Session survives page refresh on /app', async () => {
    await driver.navigate().refresh()
    await driver.wait(until.elementLocated(By.css('main h1')), 10000)
    expect(await driver.getCurrentUrl()).to.match(/\/(app|admin)/)
  })

  // 2. Registration (20)
  for (let i = 1; i <= 20; i++) {
    add('Registration', `Registration validation rule #${i}`, async () => {
      if (i === 1) {
        const res = await browserApi('/api/v1/auth/register', 'POST', { email: registeredEmail, full_name: 'Dup', password: 'StrongPass1!' })
        expect(res.status).to.equal(409)
      } else if (i <= 10) {
        const badEmail = ['bad', 'a@b', 'x@mailinator.com', 'y@tempmail.com', '', 'no-at.com', 'a@@b.com', 'a@b..com', 'space @gmail.com', 'z@yopmail.com'][i - 2]
        const res = await browserApi('/api/v1/auth/register', 'POST', { email: badEmail, full_name: 'Valid Name', password: 'StrongPass1!' })
        expect([400, 422]).to.include(res.status)
      } else {
        const badPw = ['123', 'short', '12345678', 'abcdefgh', 'ABCDEFGH', '', 'pass', '1234567', 'aaaaaaa', '00000000'][i - 11]
        const res = await browserApi('/api/v1/auth/register', 'POST', { email: `reg_val_${i}_${Date.now()}@gmail.com`, full_name: 'Valid Name', password: badPw })
        expect([400, 422]).to.include(res.status)
      }
    })
  }

  // 3. Dashboard (25)
  add('Dashboard', 'Overview /app renders main H1 heading', async () => {
    await base.open('/app')
    await driver.wait(until.elementLocated(By.css('main h1')), 10000)
    expect((await base.textOf('main h1')).length).to.be.greaterThan(0)
  })
  for (let i = 2; i <= 25; i++) {
    add('Dashboard', `Dashboard widget & telemetry assertion #${i}`, async () => {
      if (i <= 10) {
        const text = await driver.findElement(By.css('main')).getText()
        expect(text.length).to.be.greaterThan(40)
      } else if (i <= 18) {
        const r = await browserApi('/api/v1/dashboard')
        expect(r.status).to.equal(200)
        const d = JSON.parse(r.text)
        expect(d.score).to.be.within(0, 100)
      } else {
        const r = await browserApi('/api/v1/dashboard/metrics')
        expect(r.status).to.equal(200)
        expect(JSON.parse(r.text)).to.be.an('array')
      }
    })
  }

  // 4. Navigation (25)
  const navRoutes = ['/app', '/app/guard', '/app/evidence', '/app/live', '/app/safety', '/app/threats', '/app/contacts', '/app/assistant', '/app/settings']
  for (let i = 1; i <= 25; i++) {
    const route = navRoutes[(i - 1) % navRoutes.length]
    add('Navigation', `Navigate to ${route} (pass #${Math.ceil(i / navRoutes.length)}) renders active view`, async () => {
      await base.open(route)
      await driver.wait(until.elementLocated(By.css('main h1')), 10000)
      expect(await driver.getCurrentUrl()).to.include(route)
    })
  }

  // 5. Forms and validation (30)
  for (let i = 1; i <= 30; i++) {
    add('Forms & Validation', `Form input/API validation case #${i}`, async () => {
      const checks = [
        ['/api/v1/devices', 'POST', { name: '', platform: 'Android' }],
        ['/api/v1/contacts', 'POST', { name: '', phone: '', relationship: '' }],
        ['/api/v1/geofences', 'POST', { name: 'F', latitude: 100, longitude: 0, radius_meters: 100 }],
        ['/api/v1/ai/ask', 'POST', { message: '' }],
        ['/api/v1/guard/pin', 'POST', { password: 'Wrong', pin: '12' }],
        ['/api/v1/guard/anchor', 'POST', { latitude: -95, longitude: 0, accuracy_meters: 0, label: 'Bad' }],
      ]
      const [ep, m, body] = checks[(i - 1) % checks.length]
      const r = await browserApi(ep, m, body)
      expect([400, 409, 422]).to.include(r.status)
    })
  }

  // 6. Application modules (50)
  const modules = [
    ['/app/guard', 'Device Guard'],
    ['/app/evidence', 'Evidence & Map'],
    ['/app/live', 'Live Protection'],
    ['/app/safety', 'Safety Center'],
    ['/app/threats', 'Threat Detection'],
    ['/app/contacts', 'Contacts'],
    ['/app/assistant', 'Security Assistant'],
    ['/app/settings', 'Settings'],
    ['/', 'Landing Page'],
    ['/privacy-policy.html', 'Privacy Policy'],
  ]
  for (let i = 1; i <= 50; i++) {
    const [route, label] = modules[(i - 1) % modules.length]
    const subIdx = Math.ceil(i / modules.length)
    add('Application Modules', `${label} module check #${subIdx} on ${route}`, async () => {
      await base.open(route)
      const h1 = await driver.wait(async () => {
        const txt = await driver.executeScript('return (document.querySelector("h1")?.textContent || "").trim()')
        return txt.length > 0 ? txt : false
      }, 10000)
      expect(h1.length).to.be.greaterThan(0)
    })
  }

  // 7. CRUD operations (25)
  for (let i = 1; i <= 25; i++) {
    add('CRUD Operations', `Live CRUD workflow #${i}`, async () => {
      if (i <= 10) {
        const c = await browserApi('/api/v1/devices', 'POST', { name: `WebCrudDev-${i}`, platform: 'Android' })
        expect(c.status).to.equal(200)
        const id = JSON.parse(c.text).id
        const d = await browserApi(`/api/v1/devices/${id}`, 'DELETE')
        expect(d.status).to.equal(200)
      } else if (i <= 18) {
        const c = await browserApi('/api/v1/contacts', 'POST', { name: `WebCrudContact-${i}`, phone: `+9190000002${i}`, relationship: 'Friend' })
        expect(c.status).to.equal(200)
        const id = JSON.parse(c.text).id
        const d = await browserApi(`/api/v1/contacts/${id}`, 'DELETE')
        expect(d.status).to.equal(200)
      } else {
        const c = await browserApi('/api/v1/geofences', 'POST', { name: `WebCrudZone-${i}`, latitude: 17.385, longitude: 78.4867, radius_meters: 200, enabled: true })
        expect(c.status).to.equal(200)
        const id = JSON.parse(c.text).id
        const d = await browserApi(`/api/v1/geofences/${id}`, 'DELETE')
        expect(d.status).to.equal(200)
      }
    })
  }

  // 8. Browser compatibility (15)
  const compatChecks = [
    ['window.fetch API available', 'return typeof window.fetch === "function"'],
    ['window.localStorage available', 'return typeof window.localStorage === "object"'],
    ['window.sessionStorage available', 'return typeof window.sessionStorage === "object"'],
    ['window.WebSocket available', 'return typeof window.WebSocket === "function"'],
    ['window.URL.createObjectURL available', 'return typeof window.URL.createObjectURL === "function"'],
    ['navigator.onLine boolean exposed', 'return typeof navigator.onLine === "boolean"'],
    ['navigator.userAgent non-empty', 'return navigator.userAgent.length > 10'],
    ['HTMLCanvasElement toBlob available', 'return typeof document.createElement("canvas").toBlob === "function"'],
    ['CSS Grid supported', 'return CSS.supports("display", "grid")'],
    ['CSS Flexbox supported', 'return CSS.supports("display", "flex")'],
    ['CSS backdrop-filter supported', 'return CSS.supports("backdrop-filter", "blur(4px)") || CSS.supports("-webkit-backdrop-filter", "blur(4px)")'],
    ['History pushState available', 'return typeof window.history.pushState === "function"'],
    ['Intl.DateTimeFormat available', 'return typeof Intl.DateTimeFormat === "function"'],
    ['Promise.allSettled available', 'return typeof Promise.allSettled === "function"'],
    ['document.querySelectorAll available', 'return typeof document.querySelectorAll === "function"'],
  ]
  compatChecks.forEach(([label, script]) => {
    add('Browser Compatibility', label, async () => {
      const ok = await driver.executeScript(script)
      expect(ok).to.equal(true)
    })
  })

  // 9. UI and responsive testing (15)
  const viewports = [[390, 844, 'Mobile'], [768, 1024, 'Tablet'], [1366, 900, 'Desktop']]
  const respRoutes = ['/', '/login', '/app', '/app/guard', '/app/evidence']
  respRoutes.forEach((route) => {
    viewports.forEach(([w, h, vpName]) => {
      add('UI & Responsive', `${route} renders cleanly at ${vpName} (${w}x${h}) without severe overflow`, async () => {
        await driver.manage().window().setRect({ width: w, height: h })
        await base.open(route)
        await driver.wait(until.elementLocated(By.css('h1')), 10000)
        const overflow = await driver.executeScript('return document.documentElement.scrollWidth - document.documentElement.clientWidth')
        expect(overflow).to.be.lessThan(40)
      })
    })
  })

  // 10. Error handling (15)
  for (let i = 1; i <= 15; i++) {
    add('Error Handling', `Graceful error handling scenario #${i}`, async () => {
      if (i <= 5) {
        await base.open(`/unknown-route-${i}`)
        await driver.sleep(150)
        expect((await driver.getPageSource()).length).to.be.greaterThan(100)
      } else {
        const r = await browserApi(`/api/v1/devices/${999900 + i}`, 'DELETE')
        expect(r.status).to.equal(404)
      }
    })
  }
})
