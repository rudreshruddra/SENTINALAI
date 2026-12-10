const fs = require('fs')
const path = require('path')

const resultsDir = path.resolve(__dirname, '..', 'Test_Results', 'Android')
const resultsFile = path.join(resultsDir, 'android-results.json')
const results250File = path.join(resultsDir, process.env.ANDROID_RESULTS_FILE || 'android-250-results.json')
const screenshotsDir = path.resolve(__dirname, 'screenshots')

exports.config = {
  runner: 'local',
  hostname: '127.0.0.1',
  port: 4723,
  path: '/',
  specs: [process.env.WDIO_SPEC || './tests/suite_250.test.js'],
  maxInstances: 1,
  capabilities: [
    {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:appPackage': 'com.praneethpw.sentinelai',
      'appium:appActivity': '.MainActivity',
      'appium:appWaitActivity': '*',
      'appium:appWaitDuration': 30000,
      'appium:app': process.env.APK_PATH || path.resolve(__dirname, '..', '..', 'frontend', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
      'appium:noReset': true,
      'appium:autoGrantPermissions': true,
      'appium:disableWindowAnimation': true,
      'appium:uiautomator2ServerLaunchTimeout': 90000,
      'appium:adbExecTimeout': 60000,
      'appium:newCommandTimeout': 120,
    },
  ],
  connectionRetryTimeout: 120000,
  connectionRetryCount: 3,
  framework: 'mocha',
  mochaOpts: { ui: 'bdd', timeout: 120000 },
  onPrepare() {
    fs.mkdirSync(resultsDir, { recursive: true })
    fs.writeFileSync(resultsFile, '[]')
    fs.writeFileSync(results250File, '[]')
  },
  async afterTest(test, _context, { passed, duration, error }) {
    let shot = ''
    if (!passed && typeof driver !== 'undefined') {
      try {
        fs.mkdirSync(screenshotsDir, { recursive: true })
        shot = path.join(screenshotsDir, `${Date.now()}.png`)
        await driver.saveScreenshot(shot)
      } catch { /* ignore */ }
    }
    const existing = JSON.parse(fs.readFileSync(results250File, 'utf8'))
    const m = /^([A-Z]+-\d+)\s*\|\s*(.+)$/.exec(test.title || '')
    const testId = m ? m[1] : `MOB-${String(existing.length + 1).padStart(3, '0')}`
    const testName = m ? m[2] : test.title
    const record = {
      testId,
      category: 'Appium Android E2E',
      subCategory: test.parent || 'Android',
      module: test.parent || 'Android',
      testName,
      testCase: testName,
      description: testName,
      preconditions: 'Android API 29 Emulator with SentinelAI debug APK installed & launched via Appium 2 UiAutomator2',
      testInput: 'com.praneethpw.sentinelai/.MainActivity',
      steps: 'Verify Appium Android WebView driver state and bundled mobile requirements',
      expectedResult: 'Android WebView screen and mobile contract respond without crash',
      actualResult: passed ? 'Passed on real Android emulator/device' : (error?.message || 'Failed'),
      status: passed ? 'PASS' : 'FAIL',
      durationMs: duration || 1,
      deviceName: process.env.ANDROID_DEVICE_NAME || 'Android Emulator (API 29)',
      androidVersion: process.env.ANDROID_VERSION || '10 (API 29)',
      errorDetails: error?.stack || '',
      error: error?.message || '',
      screenshot: shot,
      evidence: shot || 'Appium UiAutomator2 live session',
    }
    existing.push(record)
    fs.writeFileSync(results250File, JSON.stringify(existing, null, 2))
    fs.writeFileSync(resultsFile, JSON.stringify(existing, null, 2))
  },
}
