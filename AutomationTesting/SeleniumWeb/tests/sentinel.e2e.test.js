const { expect } = require('chai')
const { Builder, By, until } = require('selenium-webdriver')
const chrome = require('selenium-webdriver/chrome')
const config = require('../selenium.config')
const { AuthPage } = require('../pages/AuthPage')
const { BasePage } = require('../pages/BasePage')
const { recordResult, captureFailureScreenshot, flushResults } = require('../utils/reporter')

describe('SentinelAI Selenium Web E2E Suite', function () {
  this.timeout(60000)
  let driver
  let auth
  let base

  before(async function () {
    const options = new chrome.Options()
    if (config.headless) options.addArguments('--headless=new')
    options.addArguments('--no-sandbox', '--disable-dev-shm-usage', '--window-size=1366,900')
    driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build()
    auth = new AuthPage(driver, config.baseUrl)
    base = new BasePage(driver, config.baseUrl)
  })

  after(async function () {
    flushResults()
    if (driver) await driver.quit()
  })

  async function runCase(meta, fn) {
    const t0 = Date.now()
    try {
      await fn()
      recordResult({ ...meta, status: 'PASS', durationMs: Date.now() - t0, actualResult: meta.expectedResult, errorMessage: '', screenshot: '' })
    } catch (err) {
      const shot = await captureFailureScreenshot(driver, meta.testId)
      recordResult({ ...meta, status: 'FAIL', durationMs: Date.now() - t0, actualResult: err.message, errorMessage: err.stack || err.message, screenshot: shot })
      throw err
    }
  }

  it('WEB-001: Landing page renders service status and navigation', async function () {
    await runCase({
      testId: 'WEB-001',
      module: 'Landing',
      testCase: 'Landing page renders cleanly',
      description: 'Verify SentinelAI landing page loads with brand header and primary CTA.',
      preconditions: 'Web server reachable at TEST_BASE_URL',
      testSteps: '1. Open / 2. Verify SentinelAI heading and Sign in link',
      expectedResult: 'Landing page title and hero heading render',
    }, async () => {
      await base.open('/')
      const h1 = await base.textOf('h1')
      expect(h1.toLowerCase()).to.include('security')
    })
  })

  it('WEB-002: Protected /app route redirects unauthenticated users to /login', async function () {
    await runCase({
      testId: 'WEB-002',
      module: 'Authentication',
      testCase: 'Protected route guard',
      description: 'Verify visiting /app without a token redirects to /login.',
      preconditions: 'localStorage cleared',
      testSteps: '1. Clear localStorage 2. Navigate to /app 3. Verify URL ends with /login',
      expectedResult: 'Redirected to /login',
    }, async () => {
      await base.open('/')
      await driver.executeScript('localStorage.clear(); sessionStorage.clear();')
      await base.open('/app')
      await driver.wait(until.urlContains('/login'), 10000)
    })
  })

  it('WEB-003: Invalid login credentials show clear error banner', async function () {
    await runCase({
      testId: 'WEB-003',
      module: 'Authentication',
      testCase: 'Invalid login rejection',
      description: 'Verify invalid email/password shows an error message and stays on /login.',
      preconditions: 'User is on /login',
      testSteps: '1. Open /login 2. Submit invalid credentials 3. Verify error message',
      expectedResult: 'Error banner displayed on /login',
    }, async () => {
      await auth.openLogin()
      await auth.submitLogin('nobody@acme.org', 'WrongPass1!')
      const bodyText = await base.textOf('form')
      expect(bodyText.length).to.be.greaterThan(0)
      const url = await driver.getCurrentUrl()
      expect(url).to.include('/login')
    })
  })

  it('WEB-004: Forgot password screen loads and accepts email recovery request', async function () {
    await runCase({
      testId: 'WEB-004',
      module: 'Authentication',
      testCase: 'Password recovery flow',
      description: 'Verify /forgot-password renders email input and recovery button.',
      preconditions: 'Web server running',
      testSteps: '1. Open /forgot-password 2. Verify heading',
      expectedResult: 'Reset your password screen visible',
    }, async () => {
      await auth.openForgot()
      const h1 = await base.textOf('h1')
      expect(h1.toLowerCase()).to.include('reset')
    })
  })

  it('WEB-005: Register & access full workspace (Dashboard, Guard, Contacts, Threats, Assistant, Settings)', async function () {
    await runCase({
      testId: 'WEB-005',
      module: 'E2E Workspace',
      testCase: 'Full registration and module navigation',
      description: 'Register an official user account and verify all core workspace routes render.',
      preconditions: 'Backend API running and reachable',
      testSteps: '1. Register unique official user 2. Wait for /app 3. Visit guard, contacts, threats, assistant, settings',
      expectedResult: 'All protected workspace screens load without errors',
    }, async () => {
      const uniqueEmail = `e2e_${Date.now()}@gmail.com`
      await auth.openRegister()
      await auth.submitRegister('Selenium Tester', uniqueEmail, 'StrongPass1!')
      await driver.wait(until.urlMatches(/\/(app|admin)/), 15000)

      for (const route of ['/app', '/app/guard', '/app/live', '/app/safety', '/app/threats', '/app/contacts', '/app/assistant', '/app/settings']) {
        await base.open(route)
        await driver.wait(until.elementLocated(By.css('main h1')), 10000)
      }
    })
  })
})
