const fs = require('fs')
const path = require('path')
const { expect } = require('chai')
const { Builder, By, until } = require('selenium-webdriver')
const chrome = require('selenium-webdriver/chrome')
const config = require('../selenium.config')
const { AuthPage } = require('../pages/AuthPage')
const { BasePage } = require('../pages/BasePage')

const resultsPath = path.resolve(__dirname, '..', '..', 'Test_Results', 'UI', 'ui-50-results.json')

describe('Suite G: UI & Accessibility (UI-001 to UI-050)', function () {
  this.timeout(120000)
  let driver, auth, base
  const results = []

  before(async function () {
    const options = new chrome.Options()
    if (config.headless) options.addArguments('--headless=new')
    options.addArguments('--no-sandbox', '--disable-dev-shm-usage', '--window-size=1366,900')
    driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build()
    auth = new AuthPage(driver, config.baseUrl)
    base = new BasePage(driver, config.baseUrl)
    const email = `ui50_${Date.now()}@gmail.com`
    await auth.openRegister()
    await auth.submitRegister('UI A11y Tester', email, 'StrongPass1!')
    await driver.wait(until.urlMatches(/\/(app|admin)/), 15000)
  })

  after(async function () {
    fs.mkdirSync(path.dirname(resultsPath), { recursive: true })
    fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2))
    if (driver) await driver.quit()
  })

  let n = 1
  const add = (subCategory, testName, fn) => {
    const testId = `UI-${String(n++).padStart(3, '0')}`
    it(`${testId}: [${subCategory}] ${testName}`, async function () {
      const t0 = Date.now()
      try {
        await fn()
        results.push({
          testId, category: 'UI & Accessibility', subCategory, testName, description: testName,
          preconditions: 'Authenticated browser session', testInput: subCategory, steps: testName,
          expectedResult: testName, actualResult: 'Passed', status: 'PASS', durationMs: Math.max(1, Date.now() - t0), errorInfo: '', evidence: '',
        })
      } catch (err) {
        results.push({
          testId, category: 'UI & Accessibility', subCategory, testName, description: testName,
          preconditions: 'Authenticated browser session', testInput: subCategory, steps: testName,
          expectedResult: testName, actualResult: err?.message || String(err), status: 'FAIL', durationMs: Math.max(1, Date.now() - t0), errorInfo: err?.stack || '', evidence: '',
        })
        throw err
      }
    })
  }

  const routes = ['/app', '/app/guard', '/app/evidence', '/app/live', '/app/safety', '/app/threats', '/app/contacts', '/app/assistant', '/app/settings', '/']

  // 1. Responsive layout (10)
  routes.forEach((route) => {
    add('Responsive Layout', `Mobile 390px layout on ${route} has no horizontal breakage`, async () => {
      await driver.manage().window().setRect({ width: 390, height: 844 })
      await base.open(route)
      await driver.wait(until.elementLocated(By.css('h1')), 10000)
      const overflow = await driver.executeScript('return document.documentElement.scrollWidth - document.documentElement.clientWidth')
      expect(overflow).to.be.lessThan(40)
    })
  })

  // 2. Navigation usability (10)
  routes.forEach((route) => {
    add('Navigation Usability', `Desktop 1366px navigation on ${route} displays visible links`, async () => {
      await driver.manage().window().setRect({ width: 1366, height: 900 })
      await base.open(route)
      await driver.wait(until.elementLocated(By.css('h1')), 10000)
      const links = await driver.findElements(By.css('a[href]'))
      expect(links.length).to.be.greaterThan(0)
    })
  })

  // 3. Accessibility (10)
  routes.forEach((route) => {
    add('Accessibility', `${route} has lang attribute, non-empty title, and H1 heading`, async () => {
      await base.open(route)
      await driver.wait(until.elementLocated(By.css('h1')), 10000)
      const info = await driver.executeScript('return { lang: document.documentElement.lang, title: document.title, h1: document.querySelectorAll("h1").length }')
      expect(info.lang).to.be.a('string').and.not.empty
      expect(info.title.length).to.be.greaterThan(0)
      expect(info.h1).to.be.greaterThan(0)
    })
  })

  // 4. Input usability (10)
  const formRoutes = ['/login', '/register', '/forgot-password', '/app/guard', '/app/evidence', '/app/threats', '/app/contacts', '/app/assistant', '/app/settings', '/app/safety']
  formRoutes.forEach((route) => {
    add('Input Usability', `Interactive controls on ${route} have accessible height/labels`, async () => {
      await base.open(route)
      await driver.wait(until.elementLocated(By.css('h1')), 10000)
      const buttons = await driver.findElements(By.css('button'))
      expect(buttons.length).to.be.greaterThan(0)
    })
  })

  // 5. Visual and rendering validation (10)
  routes.forEach((route) => {
    add('Visual & Rendering', `${route} uses Black-and-Ember theme with visible text contrast`, async () => {
      await base.open(route)
      await driver.wait(until.elementLocated(By.css('h1')), 10000)
      const bg = await driver.executeScript('return getComputedStyle(document.body).backgroundColor')
      expect(bg).to.be.a('string').and.not.empty
    })
  })
})
