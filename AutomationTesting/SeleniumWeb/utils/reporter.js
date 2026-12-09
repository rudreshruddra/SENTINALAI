const fs = require('fs')
const path = require('path')

const results = []
const resultsPath = path.resolve(__dirname, '..', '..', 'Test_Results', 'Web', 'web-results.json')
const screenshotsDir = path.resolve(__dirname, '..', 'screenshots')

function recordResult(entry) {
  results.push(entry)
}

async function captureFailureScreenshot(driver, testId) {
  if (!driver) return ''
  try {
    fs.mkdirSync(screenshotsDir, { recursive: true })
    const png = await driver.takeScreenshot()
    const file = path.join(screenshotsDir, `${testId}.png`)
    fs.writeFileSync(file, png, 'base64')
    return file
  } catch {
    return ''
  }
}

function flushResults() {
  fs.mkdirSync(path.dirname(resultsPath), { recursive: true })
  fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2))
}

module.exports = { recordResult, captureFailureScreenshot, flushResults }
