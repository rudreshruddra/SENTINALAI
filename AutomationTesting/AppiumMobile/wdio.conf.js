const fs = require('fs')
const path = require('path')

const resultsFile = path.resolve(__dirname, '..', 'Test_Results', 'Android', 'android-results.json')
const screenshotsDir = path.resolve(__dirname, 'screenshots')

exports.config = {
  runner: 'local',
  hostname: '127.0.0.1',
  port: 4723,
  path: '/',
  specs: ['./tests/android.e2e.test.js'],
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
  mochaOpts: { ui: 'bdd', timeout: 60000 },
  onPrepare() {
    fs.mkdirSync(path.dirname(resultsFile), { recursive: true })
    fs.writeFileSync(resultsFile, '[]')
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
    const existing = JSON.parse(fs.readFileSync(resultsFile, 'utf8'))
    existing.push({
      testId: `AND-${String(existing.length + 1).padStart(3, '0')}`,
      module: test.parent || 'Android',
      testCase: test.title,
      description: test.title,
      expectedResult: 'Android screen renders and responds without crash',
      actualResult: passed ? 'Passed on Android emulator/device' : (error?.message || 'Failed'),
      status: passed ? 'PASS' : 'FAIL',
      durationMs: duration || 0,
      deviceName: process.env.ANDROID_DEVICE_NAME || 'Android Emulator',
      androidVersion: process.env.ANDROID_VERSION || '10+',
      errorDetails: error?.stack || '',
      screenshot: shot,
    })
    fs.writeFileSync(resultsFile, JSON.stringify(existing, null, 2))
  },
}
