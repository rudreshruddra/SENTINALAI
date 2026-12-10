const fs = require('fs')
const path = require('path')
const ExcelJS = require('exceljs')

const root = path.resolve(__dirname, '..')
const resultsDir = path.join(root, 'Test_Results')

function readJson(relPath, fallback) {
  const p = path.join(resultsDir, relPath)
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback
}

async function main() {
  const web = readJson('Web/web-results.json', [])
  const android = readJson('Android/android-results.json', [])
  const perf = readJson('Performance/perf-summary.json', { available: false })
  const sec = readJson('Security/security-summary.json', { available: false, counts: {}, findings: [], gatePassed: true })
  const historyPath = path.join(resultsDir, 'Combined', 'history.json')
  const history = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : []

  const webPass = web.filter((r) => r.status === 'PASS').length
  const webFail = web.filter((r) => r.status === 'FAIL').length
  const andPass = android.filter((r) => r.status === 'PASS').length
  const andFail = android.filter((r) => r.status === 'FAIL').length
  const totalTests = web.length + android.length
  const totalPass = webPass + andPass
  const totalFail = webFail + andFail
  const buildId = process.env.GITHUB_RUN_NUMBER ? `build-${process.env.GITHUB_RUN_NUMBER}` : `local-${Date.now()}`
  const execDate = new Date().toISOString()

  history.unshift({
    buildId,
    date: execDate,
    type: 'Web + Android + Load + DAST',
    total: totalTests,
    passed: totalPass,
    failed: totalFail,
    duration: `${((web.reduce((s, r) => s + (r.durationMs || 0), 0) + android.reduce((s, r) => s + (r.durationMs || 0), 0)) / 1000).toFixed(2)}s`,
    result: totalFail === 0 && sec.gatePassed ? 'PASS' : 'FAIL',
  })
  fs.mkdirSync(path.dirname(historyPath), { recursive: true })
  fs.writeFileSync(historyPath, JSON.stringify(history.slice(0, 50), null, 2))

  const wb = new ExcelJS.Workbook()
  wb.creator = 'SentinelAI QA Automation'

  const styleHeader = (row) => {
    row.font = { bold: true, color: { argb: 'FFFFF6EF' } }
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A0C06' } }
  }

  // Sheet 1: EXECUTIVE SUMMARY
  const exec = wb.addWorksheet('EXECUTIVE SUMMARY')
  exec.addRow(['Field', 'Value'])
  styleHeader(exec.getRow(1))
  exec.addRows([
    ['Project Name', 'SentinelAI'],
    ['Build Number', buildId],
    ['Execution Date', execDate],
    ['Total Automated Tests', { formula: "COUNTA('SELENIUM WEB RESULTS'!A2:A500)+COUNTA('APPIUM ANDROID RESULTS'!A2:A500)" }],
    ['Passed', { formula: "COUNTIF('SELENIUM WEB RESULTS'!I2:I500,\"PASS\")+COUNTIF('APPIUM ANDROID RESULTS'!G2:G500,\"PASS\")" }],
    ['Failed', { formula: "COUNTIF('SELENIUM WEB RESULTS'!I2:I500,\"FAIL\")+COUNTIF('APPIUM ANDROID RESULTS'!G2:G500,\"FAIL\")" }],
    ['Skipped / Blocked', android.length === 0 ? 'Android Emulator Unavailable Locally' : 0],
    ['Pass Percentage', totalTests ? `${((totalPass / totalTests) * 100).toFixed(1)}%` : '0.0%'],
    ['Load Test Status', perf.available ? perf.thresholdStatus : 'UNAVAILABLE'],
    ['Security Gate Status', sec.gatePassed ? 'PASS' : 'FAIL'],
    ['Overall Testing Status', totalFail === 0 && sec.gatePassed ? 'PASS' : 'FAIL'],
  ])

  // Sheet 2: SELENIUM WEB RESULTS
  const wsWeb = wb.addWorksheet('SELENIUM WEB RESULTS')
  wsWeb.addRow(['Test ID', 'Module', 'Test case', 'Description', 'Preconditions', 'Test steps', 'Expected result', 'Actual result', 'Status', 'Duration (ms)', 'Error message', 'Screenshot'])
  styleHeader(wsWeb.getRow(1))
  web.forEach((r) => wsWeb.addRow([r.testId, r.module, r.testCase, r.description, r.preconditions, r.testSteps, r.expectedResult, r.actualResult, r.status, r.durationMs, r.errorMessage, r.screenshot]))

  // Sheet 3: APPIUM ANDROID RESULTS
  const wsAnd = wb.addWorksheet('APPIUM ANDROID RESULTS')
  wsAnd.addRow(['Test ID', 'Module', 'Test case', 'Description', 'Expected result', 'Actual result', 'Status', 'Duration (ms)', 'Device name', 'Android version', 'Error details', 'Screenshot'])
  styleHeader(wsAnd.getRow(1))
  if (android.length) {
    android.forEach((r) => wsAnd.addRow([r.testId, r.module, r.testCase, r.description, r.expectedResult, r.actualResult, r.status, r.durationMs, r.deviceName, r.androidVersion, r.errorDetails, r.screenshot]))
  } else {
    wsAnd.addRow(['AND-000', 'Android', 'Emulator execution', 'Appium suite requires Android Emulator / device', 'Real device execution', 'Unavailable in current environment', 'BLOCKED', 0, 'N/A', 'N/A', 'Run via GitHub Actions android-e2e or connected emulator', ''])
  }

  // Sheet 4: PERFORMANCE TESTING
  const wsPerf = wb.addWorksheet('PERFORMANCE TESTING')
  wsPerf.addRow(['Endpoint', 'Virtual users', 'Duration', 'Total requests', 'Requests per second', 'Average (ms)', 'Minimum (ms)', 'Maximum (ms)', 'Median (ms)', 'P90 (ms)', 'P95 (ms)', 'P99 (ms)', 'Successful requests', 'Failed requests', 'Failure %', 'Threshold status'])
  styleHeader(wsPerf.getRow(1))
  if (perf.available) {
    wsPerf.addRow([perf.endpoint, perf.vus, perf.duration, perf.totalRequests, perf.rps, perf.avgMs, perf.minMs, perf.maxMs, perf.medMs, perf.p90Ms, perf.p95Ms, perf.p99Ms, perf.successfulRequests, perf.failedRequests, perf.failurePercentage, perf.thresholdStatus])
  }

  // Sheet 5: SECURITY ANALYSIS
  const wsSec = wb.addWorksheet('SECURITY ANALYSIS')
  wsSec.addRow(['Finding ID', 'Vulnerability', 'Affected endpoint', 'Severity', 'Evidence', 'Description', 'Recommendation', 'Resolution status'])
  styleHeader(wsSec.getRow(1))
  ;(sec.findings || []).forEach((f) => wsSec.addRow([f.id, f.vulnerability, f.endpoint, f.severity, f.evidence, f.description, f.recommendation, f.status]))

  // Sheet 6: MODULE-WISE ANALYSIS
  const wsMod = wb.addWorksheet('MODULE-WISE ANALYSIS')
  wsMod.addRow(['Module', 'Total tests', 'Passed', 'Failed', 'Skipped', 'Blocked', 'Pass percentage'])
  styleHeader(wsMod.getRow(1))
  const byMod = {}
  ;[...web, ...android].forEach((r) => {
    const m = r.module || 'General'
    byMod[m] = byMod[m] || { total: 0, pass: 0, fail: 0 }
    byMod[m].total += 1
    if (r.status === 'PASS') byMod[m].pass += 1
    else byMod[m].fail += 1
  })
  Object.entries(byMod).forEach(([m, s]) => wsMod.addRow([m, s.total, s.pass, s.fail, 0, 0, `${((s.pass / s.total) * 100).toFixed(1)}%`]))

  // Sheet 7: DEFECT REPORT
  const wsDef = wb.addWorksheet('DEFECT REPORT')
  wsDef.addRow(['Defect ID', 'Application', 'Module', 'Description', 'Severity', 'Priority', 'Reproduction steps', 'Expected behavior', 'Actual behavior', 'Resolution status'])
  styleHeader(wsDef.getRow(1))
  let defIdx = 1
  ;[...web, ...android].filter((r) => r.status === 'FAIL').forEach((r) => {
    wsDef.addRow([`DEF-${String(defIdx++).padStart(3, '0')}`, r.testId.startsWith('AND') ? 'Android' : 'Web', r.module, r.testCase, 'High', 'P1', r.testSteps || r.description, r.expectedResult, r.actualResult, 'Open'])
  })

  // Sheet 8: EXECUTION HISTORY
  const wsHist = wb.addWorksheet('EXECUTION HISTORY')
  wsHist.addRow(['Build ID', 'Execution date', 'Testing type', 'Total tests', 'Passed', 'Failed', 'Duration', 'Result'])
  styleHeader(wsHist.getRow(1))
  history.forEach((h) => wsHist.addRow([h.buildId, h.date, h.type, h.total, h.passed, h.failed, h.duration, h.result]))

  // Sheet 9: ANALYTICS DASHBOARD (KPIs + Conditional Formatting)
  const dash = wb.addWorksheet('DASHBOARD')
  dash.addRow(['SentinelAI QA Analytics Dashboard', 'Value'])
  styleHeader(dash.getRow(1))
  dash.addRows([
    ['Total Test Cases', { formula: "'EXECUTIVE SUMMARY'!B5" }],
    ['Passed Test Cases', { formula: "'EXECUTIVE SUMMARY'!B6" }],
    ['Failed Test Cases', { formula: "'EXECUTIVE SUMMARY'!B7" }],
    ['Blocked Tests', android.length ? 0 : 1],
    ['Overall Pass %', totalTests ? `${((totalPass / totalTests) * 100).toFixed(1)}%` : '0.0%'],
    ['Selenium Pass Rate', web.length ? `${((webPass / web.length) * 100).toFixed(1)}%` : '0.0%'],
    ['Appium Pass Rate', android.length ? `${((andPass / android.length) * 100).toFixed(1)}%` : 'BLOCKED'],
    ['Load Test RPS', perf.available ? perf.rps : 'N/A'],
    ['Security Gate', sec.gatePassed ? 'PASS' : 'FAIL'],
  ])

  const colorMap = { PASS: 'FF16A34A', FAIL: 'FFDC2626', WARN: 'FFCA8A04', BLOCKED: 'FF6B7280', Informational: 'FF2563EB' }
  ;[wsWeb, wsAnd, wsPerf, dash].forEach((sheet) => {
    sheet.eachRow((row, idx) => {
      if (idx === 1) return
      row.eachCell((cell) => {
        const val = String(cell.value || '')
        if (colorMap[val]) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorMap[val] } }
          cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
        }
      })
    })
  })

  const outFile = path.join(__dirname, 'final-testing-report.xlsx')
  await wb.xlsx.writeFile(outFile)
  console.log('Generated Excel workbook:', outFile)
}

main()
