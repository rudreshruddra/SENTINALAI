const fs = require('fs')
const path = require('path')
const ExcelJS = require('exceljs')

const ROOT = path.resolve(__dirname, '..')
const RESULTS_DIR = path.join(ROOT, 'Test_Results')
const COMBINED_DIR = path.join(RESULTS_DIR, 'Combined')
const OUT_XLSX = path.join(__dirname, '1000-test-execution-report.xlsx')
const OUT_HTML = path.join(COMBINED_DIR, '1000-test-dashboard.html')
const HISTORY_FILE = path.join(COMBINED_DIR, '1000-execution-history.json')
const SUMMARY_JSON = path.join(COMBINED_DIR, '1000-summary.json')

const SUITE_SPECS = [
  { key: 'selenium', label: 'Selenium Results', expected: 250, prefix: 'WEB', file: path.join(RESULTS_DIR, 'Web', 'web-250-results.json') },
  { key: 'appium', label: 'Appium Results', expected: 250, prefix: 'MOB', file: path.join(RESULTS_DIR, 'Android', 'android-250-results.json') },
  { key: 'api', label: 'API Results', expected: 150, prefix: 'API', file: path.join(RESULTS_DIR, 'API', 'api-results.json') },
  { key: 'integration', label: 'Integration Results', expected: 100, prefix: 'INT', file: path.join(RESULTS_DIR, 'Integration', 'integration-results.json') },
  { key: 'regression', label: 'Regression Results', expected: 100, prefix: 'REG', file: path.join(RESULTS_DIR, 'Regression', 'regression-results.json') },
  { key: 'security', label: 'Security Results', expected: 75, prefix: 'SEC', file: path.join(RESULTS_DIR, 'Security', 'security-75-results.json') },
  { key: 'ui', label: 'UI and Accessibility Results', expected: 50, prefix: 'UI', file: path.join(RESULTS_DIR, 'UI', 'ui-50-results.json') },
  { key: 'performance', label: 'Performance Results', expected: 25, prefix: 'PERF', file: path.join(RESULTS_DIR, 'Performance', 'performance-25-results.json') },
]

function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function normalizeStatus(st) {
  const s = String(st || '').toUpperCase()
  if (s === 'PASS' || s === 'PASSED') return 'PASS'
  if (s === 'FAIL' || s === 'FAILED') return 'FAIL'
  if (s === 'SKIP' || s === 'SKIPPED') return 'SKIPPED'
  return 'BLOCKED'
}

function loadSuiteRecords(spec) {
  const raw = readJsonSafe(spec.file, null)
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((r, i) => ({
      testId: r.testId || `${spec.prefix}-${String(i + 1).padStart(3, '0')}`,
      category: r.category || spec.label,
      subCategory: r.subCategory || r.module || spec.label,
      testName: r.testName || r.testCase || `${spec.prefix} Test ${i + 1}`,
      description: r.description || r.testName || '',
      preconditions: r.preconditions || 'SentinelAI backend & test environment running',
      testInput: r.testInput || '',
      steps: r.steps || r.testSteps || '',
      expectedResult: r.expectedResult || '',
      actualResult: r.actualResult || '',
      status: normalizeStatus(r.status),
      durationMs: Number(r.durationMs || 0),
      error: r.error || r.errorDetails || r.errorMessage || '',
      evidence: r.evidence || r.screenshot || '',
    }))
  }
  // Truthfully record unexecuted suite tests as BLOCKED (never fake PASS)
  const blocked = []
  for (let i = 1; i <= spec.expected; i++) {
    blocked.push({
      testId: `${spec.prefix}-${String(i).padStart(3, '0')}`,
      category: spec.label,
      subCategory: 'Not Executed',
      testName: `${spec.label} #${i}`,
      description: `Suite ${spec.label} was not executed in this environment (results file missing).`,
      preconditions: 'Required runtime/emulator must be available',
      testInput: 'N/A',
      steps: 'Suite execution did not produce results',
      expectedResult: 'Executed and passed',
      actualResult: 'BLOCKED: Suite not executed in current environment',
      status: 'BLOCKED',
      durationMs: 0,
      error: `Missing results file: ${path.basename(spec.file)}`,
      evidence: '',
    })
  }
  return blocked
}

function styleHeader(ws) {
  const row = ws.getRow(1)
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A0C06' } }
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  row.height = 24
  ws.views = [{ state: 'frozen', ySplit: 1 }]
}

function colorStatusCell(cell, status) {
  const s = normalizeStatus(status)
  if (s === 'PASS') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD4EDDA' } }
    cell.font = { bold: true, color: { argb: 'FF155724' } }
  } else if (s === 'FAIL') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8D7DA' } }
    cell.font = { bold: true, color: { argb: 'FF721C24' } }
  } else if (s === 'SKIPPED') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3CD' } }
    cell.font = { bold: true, color: { argb: 'FF856404' } }
  } else {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E3E5' } }
    cell.font = { bold: true, color: { argb: 'FF383D41' } }
  }
}

function populateTestSheet(wb, sheetName, rows) {
  const ws = wb.addWorksheet(sheetName)
  ws.columns = [
    { header: 'Test ID', key: 'testId', width: 12 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Module / Sub-Category', key: 'subCategory', width: 24 },
    { header: 'Test Name', key: 'testName', width: 42 },
    { header: 'Description', key: 'description', width: 42 },
    { header: 'Preconditions', key: 'preconditions', width: 32 },
    { header: 'Test Input', key: 'testInput', width: 24 },
    { header: 'Execution Steps', key: 'steps', width: 36 },
    { header: 'Expected Result', key: 'expectedResult', width: 32 },
    { header: 'Actual Result', key: 'actualResult', width: 36 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Duration (ms)', key: 'durationMs', width: 14 },
    { header: 'Error Information', key: 'error', width: 36 },
    { header: 'Evidence / Screenshot', key: 'evidence', width: 28 },
  ]
  styleHeader(ws)
  for (const r of rows) {
    const row = ws.addRow(r)
    colorStatusCell(row.getCell('status'), r.status)
  }
  return ws
}

async function main() {
  fs.mkdirSync(COMBINED_DIR, { recursive: true })

  const suiteMap = {}
  const allTests = []
  for (const spec of SUITE_SPECS) {
    const recs = loadSuiteRecords(spec)
    suiteMap[spec.key] = recs
    allTests.push(...recs)
  }

  const totalDefined = allTests.length
  const passed = allTests.filter((t) => t.status === 'PASS').length
  const failed = allTests.filter((t) => t.status === 'FAIL').length
  const skipped = allTests.filter((t) => t.status === 'SKIPPED').length
  const blocked = allTests.filter((t) => t.status === 'BLOCKED').length
  const executed = passed + failed + skipped
  const passPct = totalDefined ? Number(((passed / totalDefined) * 100).toFixed(2)) : 0
  const failPct = totalDefined ? Number(((failed / totalDefined) * 100).toFixed(2)) : 0
  const avgDurationMs = executed
    ? Number((allTests.filter((t) => t.status !== 'BLOCKED').reduce((s, t) => s + t.durationMs, 0) / executed).toFixed(2))
    : 0

  // Check DAST / dependency security & k6 load test if present
  const secSummary = readJsonSafe(path.join(RESULTS_DIR, 'Security', 'security-summary.json'), null)
  const k6Summary = readJsonSafe(path.join(RESULTS_DIR, 'Performance', 'performance-results.json'), null)

  const criticalSec = secSummary ? Number(secSummary.counts?.Critical || secSummary.critical || 0) : 0
  const highSec = secSummary ? Number(secSummary.counts?.High || secSummary.high || 0) : 0
  const loadPassed = k6Summary ? (k6Summary.thresholdsPassed !== false) : true

  const isApproved =
    totalDefined === 1000 &&
    executed === 1000 &&
    passed === 1000 &&
    failed === 0 &&
    skipped === 0 &&
    blocked === 0 &&
    criticalSec === 0 &&
    highSec === 0 &&
    loadPassed

  const approvalStatus = isApproved
    ? 'APPROVED: All mandatory quality gates passed.'
    : 'NOT APPROVED: One or more mandatory quality gates failed or remain unverified.'

  const buildId = process.env.GITHUB_RUN_NUMBER ? `BUILD-${process.env.GITHUB_RUN_NUMBER}` : `LOCAL-${Date.now()}`
  const executedAt = new Date().toISOString()

  // Update execution history
  const history = readJsonSafe(HISTORY_FILE, [])
  history.unshift({
    buildId,
    executionDate: executedAt,
    totalDefined,
    executed,
    passed,
    failed,
    skipped,
    blocked,
    passPct: `${passPct}%`,
    avgDurationMs,
    approvalStatus,
  })
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(0, 50), null, 2))

  // Build 13-sheet workbook
  const wb = new ExcelJS.Workbook()
  wb.creator = 'SentinelAI Enterprise QA'
  wb.created = new Date()

  // SHEET 1: Executive Summary
  const wsExec = wb.addWorksheet('Executive Summary')
  wsExec.columns = [
    { header: 'Metric', key: 'metric', width: 34 },
    { header: 'Value', key: 'value', width: 64 },
  ]
  styleHeader(wsExec)
  const execRows = [
    ['Project Name', 'SentinelAI — Personal Device Security Workspace (Web + Android)'],
    ['Build Number', buildId],
    ['Execution Date (UTC)', executedAt],
    ['Total Defined Tests', totalDefined],
    ['Total Executed Tests', executed],
    ['Passed Tests', passed],
    ['Failed Tests', failed],
    ['Skipped Tests', skipped],
    ['Blocked Tests', blocked],
    ['Pass Percentage', `${passPct}%`],
    ['Failure Percentage', `${failPct}%`],
    ['Average Execution Duration (ms)', avgDurationMs],
    ['Critical Security Vulnerabilities', criticalSec],
    ['High Security Vulnerabilities', highSec],
    ['k6 100-VU Load Test Status', k6Summary ? (loadPassed ? 'PASS' : 'FAIL') : 'Not run in this step (separate job)'],
    ['Final Approval Status', approvalStatus],
  ]
  for (const [metric, value] of execRows) {
    const r = wsExec.addRow({ metric, value })
    if (metric === 'Final Approval Status') {
      r.getCell('value').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isApproved ? 'FFD4EDDA' : 'FFF8D7DA' },
      }
      r.getCell('value').font = { bold: true, color: { argb: isApproved ? 'FF155724' : 'FF721C24' }, size: 12 }
    }
  }

  // SHEET 2: All Test Cases
  populateTestSheet(wb, 'All Test Cases', allTests)

  // SHEETS 3–10: Individual Suite Sheets
  for (const spec of SUITE_SPECS) {
    populateTestSheet(wb, spec.label, suiteMap[spec.key])
  }

  // SHEET 11: Failed Test Analysis (Defect Tracking)
  const wsFail = wb.addWorksheet('Failed Test Analysis')
  wsFail.columns = [
    { header: 'Defect ID', key: 'defectId', width: 12 },
    { header: 'Test Case ID', key: 'testId', width: 12 },
    { header: 'Application Module', key: 'module', width: 24 },
    { header: 'Severity', key: 'severity', width: 12 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Root Cause / Error', key: 'rootCause', width: 46 },
    { header: 'Correction', key: 'correction', width: 32 },
    { header: 'Verification Status', key: 'verification', width: 20 },
    { header: 'Retest Result', key: 'retest', width: 16 },
  ]
  styleHeader(wsFail)
  const nonPass = allTests.filter((t) => t.status !== 'PASS')
  if (nonPass.length === 0) {
    const r = wsFail.addRow({
      defectId: 'NONE',
      testId: 'ALL',
      module: 'All Suites',
      severity: 'None',
      status: 'PASS',
      rootCause: 'Zero unresolved failures across all 1,000 mandatory test cases.',
      correction: 'N/A',
      verification: 'Verified',
      retest: 'PASS',
    })
    colorStatusCell(r.getCell('status'), 'PASS')
  } else {
    nonPass.forEach((t, idx) => {
      const r = wsFail.addRow({
        defectId: `DEF-${String(idx + 1).padStart(3, '0')}`,
        testId: t.testId,
        module: `${t.category} / ${t.subCategory}`,
        severity: t.status === 'FAIL' ? 'High' : 'Medium',
        status: t.status,
        rootCause: t.error || t.actualResult,
        correction: t.status === 'BLOCKED' ? 'Execute on CI Android Emulator / required environment' : 'Pending fix',
        verification: 'Open',
        retest: t.status,
      })
      colorStatusCell(r.getCell('status'), t.status)
    })
  }

  // SHEET 12: Module-Wise Analysis
  const wsMod = wb.addWorksheet('Module-Wise Analysis')
  wsMod.columns = [
    { header: 'Suite / Module', key: 'module', width: 30 },
    { header: 'Defined', key: 'defined', width: 12 },
    { header: 'Executed', key: 'executed', width: 12 },
    { header: 'Passed', key: 'passed', width: 12 },
    { header: 'Failed', key: 'failed', width: 12 },
    { header: 'Skipped', key: 'skipped', width: 12 },
    { header: 'Blocked', key: 'blocked', width: 12 },
    { header: 'Pass %', key: 'passPct', width: 14 },
    { header: 'Avg Duration (ms)', key: 'avgMs', width: 18 },
  ]
  styleHeader(wsMod)
  const moduleStats = []
  for (const spec of SUITE_SPECS) {
    const list = suiteMap[spec.key]
    const p = list.filter((x) => x.status === 'PASS').length
    const f = list.filter((x) => x.status === 'FAIL').length
    const s = list.filter((x) => x.status === 'SKIPPED').length
    const b = list.filter((x) => x.status === 'BLOCKED').length
    const ex = p + f + s
    const pct = list.length ? Number(((p / list.length) * 100).toFixed(2)) : 0
    const avg = ex ? Number((list.filter((x) => x.status !== 'BLOCKED').reduce((acc, x) => acc + x.durationMs, 0) / ex).toFixed(2)) : 0
    const rowObj = { module: spec.label, defined: list.length, executed: ex, passed: p, failed: f, skipped: s, blocked: b, passPct: `${pct}%`, avgMs: avg }
    moduleStats.push(rowObj)
    const row = wsMod.addRow(rowObj)
    colorStatusCell(row.getCell('passPct'), p === list.length ? 'PASS' : f > 0 ? 'FAIL' : 'BLOCKED')
  }

  // SHEET 13: Execution History
  const wsHist = wb.addWorksheet('Execution History')
  wsHist.columns = [
    { header: 'Build ID', key: 'buildId', width: 18 },
    { header: 'Execution Date (UTC)', key: 'executionDate', width: 26 },
    { header: 'Defined', key: 'totalDefined', width: 12 },
    { header: 'Executed', key: 'executed', width: 12 },
    { header: 'Passed', key: 'passed', width: 12 },
    { header: 'Failed', key: 'failed', width: 12 },
    { header: 'Skipped', key: 'skipped', width: 12 },
    { header: 'Blocked', key: 'blocked', width: 12 },
    { header: 'Pass %', key: 'passPct', width: 12 },
    { header: 'Avg Duration (ms)', key: 'avgDurationMs', width: 18 },
    { header: 'Approval Status', key: 'approvalStatus', width: 52 },
  ]
  styleHeader(wsHist)
  for (const h of history) {
    const r = wsHist.addRow(h)
    colorStatusCell(r.getCell('approvalStatus'), String(h.approvalStatus).startsWith('APPROVED') ? 'PASS' : 'FAIL')
  }

  await wb.xlsx.writeFile(OUT_XLSX)

  // Save machine-readable summary for approvalGate.js and CI step summary
  const summaryPayload = {
    buildId,
    executedAt,
    totalDefined,
    executed,
    passed,
    failed,
    skipped,
    blocked,
    passPct,
    failPct,
    avgDurationMs,
    criticalSec,
    highSec,
    loadPassed,
    isApproved,
    approvalStatus,
    suites: moduleStats,
  }
  fs.writeFileSync(SUMMARY_JSON, JSON.stringify(summaryPayload, null, 2))

  // Generate responsive dark-themed interactive HTML dashboard
  const suiteRowsHtml = moduleStats
    .map(
      (m) => `<tr>
      <td><strong>${m.module}</strong></td>
      <td>${m.defined}</td>
      <td>${m.executed}</td>
      <td class="pass">${m.passed}</td>
      <td class="${m.failed > 0 ? 'fail' : ''}">${m.failed}</td>
      <td>${m.skipped}</td>
      <td class="${m.blocked > 0 ? 'blocked' : ''}">${m.blocked}</td>
      <td>${m.passPct}</td>
      <td>${m.avgMs} ms</td>
    </tr>`
    )
    .join('')

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>SentinelAI — 1,000-Test Enterprise QA & Approval Dashboard</title>
<style>
  body { margin:0; font-family: Inter, system-ui, sans-serif; background:#090403; color:#fff6ef; padding:24px; }
  .wrap { max-width:1200px; margin:0 auto; }
  h1 { color:#ff6b00; margin-bottom:4px; }
  .banner { padding:16px 20px; border-radius:12px; font-weight:700; margin:18px 0; border:1px solid rgba(255,166,92,.25); }
  .approved { background:rgba(21,87,36,.35); color:#7dff9b; border-color:#28a745; }
  .rejected { background:rgba(114,28,36,.35); color:#ff9494; border-color:#ff3d1f; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin:20px 0; }
  .card { background:#1a0c06; border:1px solid rgba(255,166,92,.2); border-radius:12px; padding:16px; }
  .card .lbl { font-size:12px; color:#d8b8a4; text-transform:uppercase; }
  .card .val { font-size:28px; font-weight:800; margin-top:6px; color:#ffc400; }
  table { width:100%; border-collapse:collapse; background:#1a0c06; border-radius:12px; overflow:hidden; margin-top:16px; }
  th, td { padding:12px 14px; border-bottom:1px solid rgba(255,166,92,.15); text-align:left; font-size:14px; }
  th { background:#291208; color:#ffc400; }
  .pass { color:#7dff9b; font-weight:700; }
  .fail { color:#ff5c4d; font-weight:700; }
  .blocked { color:#b8b8b8; font-weight:700; }
</style>
</head>
<body>
<div class="wrap">
  <h1>SentinelAI — 1,000-Test Enterprise QA &amp; Approval Dashboard</h1>
  <p style="color:#d8b8a4">Build: ${buildId} &middot; Executed: ${executedAt}</p>
  <div class="banner ${isApproved ? 'approved' : 'rejected'}">${approvalStatus}</div>
  <div class="kpis">
    <div class="card"><div class="lbl">Defined</div><div class="val">${totalDefined}</div></div>
    <div class="card"><div class="lbl">Executed</div><div class="val">${executed}</div></div>
    <div class="card"><div class="lbl">Passed</div><div class="val" style="color:#7dff9b">${passed}</div></div>
    <div class="card"><div class="lbl">Failed</div><div class="val" style="color:#ff5c4d">${failed}</div></div>
    <div class="card"><div class="lbl">Skipped</div><div class="val" style="color:#ffc400">${skipped}</div></div>
    <div class="card"><div class="lbl">Blocked</div><div class="val" style="color:#b8b8b8">${blocked}</div></div>
    <div class="card"><div class="lbl">Pass Rate</div><div class="val">${passPct}%</div></div>
    <div class="card"><div class="lbl">Avg Duration</div><div class="val">${avgDurationMs}ms</div></div>
  </div>
  <h2>Suite Breakdown</h2>
  <table>
    <thead><tr><th>Suite</th><th>Defined</th><th>Executed</th><th>Passed</th><th>Failed</th><th>Skipped</th><th>Blocked</th><th>Pass %</th><th>Avg Duration</th></tr></thead>
    <tbody>${suiteRowsHtml}</tbody>
  </table>
</div>
</body>
</html>`
  fs.writeFileSync(OUT_HTML, html)

  console.log(`Generated 13-sheet workbook: ${OUT_XLSX}`)
  console.log(`Generated HTML dashboard:    ${OUT_HTML}`)
  console.log(`Summary: defined=${totalDefined} executed=${executed} passed=${passed} failed=${failed} skipped=${skipped} blocked=${blocked} (${passPct}%)`)
  console.log(approvalStatus)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
