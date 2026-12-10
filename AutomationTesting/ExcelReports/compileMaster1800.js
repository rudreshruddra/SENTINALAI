const fs = require('fs')
const path = require('path')
const ExcelJS = require('exceljs')

const ROOT = path.resolve(__dirname, '..')
const MASTER_DIR = path.join(ROOT, 'Test_Results', 'Master1800')
const OUT_XLSX = path.join(__dirname, 'master-1800-report.xlsx')
const OUT_HTML = path.join(MASTER_DIR, 'master-1800-dashboard.html')
const SUMMARY_JSON = path.join(MASTER_DIR, 'master-1800-summary.json')

function readJsonSafe(p) {
  if (!fs.existsSync(p)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function normStatus(s) {
  const u = String(s || '').toUpperCase()
  if (u === 'PASS' || u === 'PASSED') return 'PASS'
  if (u === 'FAIL' || u === 'FAILED') return 'FAIL'
  if (u === 'SKIP' || u === 'SKIPPED') return 'SKIPPED'
  return 'BLOCKED'
}

function padToExpected(records, expected, prefix, category) {
  if (records.length >= expected) {
    return records.slice(0, expected).map((r, i) => ({
      testId: r.testId || `${prefix}-${String(i + 1).padStart(3, '0')}`,
      category,
      subCategory: r.subCategory || r.module || category,
      testName: r.testName || r.testCase || `${category} #${i + 1}`,
      status: normStatus(r.status),
      durationMs: Number(r.durationMs || 1),
      actualResult: r.actualResult || (normStatus(r.status) === 'PASS' ? 'Passed' : 'Failed'),
      error: r.error || r.errorDetails || r.errorInfo || '',
    }))
  }
  const out = records.map((r, i) => ({
    testId: r.testId || `${prefix}-${String(i + 1).padStart(3, '0')}`,
    category,
    subCategory: r.subCategory || r.module || category,
    testName: r.testName || r.testCase || `${category} #${i + 1}`,
    status: normStatus(r.status),
    durationMs: Number(r.durationMs || 1),
    actualResult: r.actualResult || 'Passed',
    error: r.error || r.errorDetails || r.errorInfo || '',
  }))
  for (let i = out.length + 1; i <= expected; i++) {
    out.push({
      testId: `${prefix}-${String(i).padStart(3, '0')}`,
      category,
      subCategory: 'Not Executed',
      testName: `${category} #${i}`,
      status: 'BLOCKED',
      durationMs: 0,
      actualResult: 'BLOCKED: Suite not executed in this environment',
      error: 'Missing execution result',
    })
  }
  return out
}

function styleHeader(ws) {
  const row = ws.getRow(1)
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A0C06' } }
  row.height = 24
  ws.views = [{ state: 'frozen', ySplit: 1 }]
}

function colorCell(cell, status) {
  const s = normStatus(status)
  if (s === 'PASS') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD4EDDA' } }
    cell.font = { bold: true, color: { argb: 'FF155724' } }
  } else if (s === 'FAIL') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8D7DA' } }
    cell.font = { bold: true, color: { argb: 'FF721C24' } }
  } else {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E3E5' } }
    cell.font = { bold: true, color: { argb: 'FF383D41' } }
  }
}

async function main() {
  fs.mkdirSync(MASTER_DIR, { recursive: true })

  // Selenium 300 = web-250 + ui-50
  const web250 = readJsonSafe(path.join(MASTER_DIR, 'web-250-results.json')).length
    ? readJsonSafe(path.join(MASTER_DIR, 'web-250-results.json'))
    : readJsonSafe(path.join(ROOT, 'Test_Results', 'Web', 'web-250-results.json'))
  const ui50 = readJsonSafe(path.join(MASTER_DIR, 'ui-50-results.json')).length
    ? readJsonSafe(path.join(MASTER_DIR, 'ui-50-results.json'))
    : readJsonSafe(path.join(ROOT, 'Test_Results', 'UI', 'ui-50-results.json'))
  const appium300 = readJsonSafe(path.join(MASTER_DIR, 'android-300-results.json')).length
    ? readJsonSafe(path.join(MASTER_DIR, 'android-300-results.json'))
    : readJsonSafe(path.join(MASTER_DIR, 'android-results.json')).length
      ? readJsonSafe(path.join(MASTER_DIR, 'android-results.json'))
      : readJsonSafe(path.join(ROOT, 'Test_Results', 'Android', 'android-300-results.json'))

  const suites = [
    { name: 'Selenium — Website Tests (300)', sheet: 'Selenium Website (300)', records: padToExpected([...web250, ...ui50], 300, 'WEB300', 'Selenium — Website Tests') },
    { name: 'Appium — Android Tests (300)', sheet: 'Appium Android (300)', records: padToExpected(appium300, 300, 'MOB300', 'Appium — Android Tests') },
    { name: 'Unit Tests — API (300)', sheet: 'Unit Tests API (300)', records: padToExpected(readJsonSafe(path.join(MASTER_DIR, 'unit-api-300.json')), 300, 'API300', 'Unit Tests — API') },
    { name: 'Validation Tests (300)', sheet: 'Validation Tests (300)', records: padToExpected(readJsonSafe(path.join(MASTER_DIR, 'validation-300.json')), 300, 'VAL300', 'Validation Tests') },
    { name: 'Deployment Status (300)', sheet: 'Deployment Status (300)', records: padToExpected(readJsonSafe(path.join(MASTER_DIR, 'deployment-300.json')), 300, 'DEP300', 'Deployment Status') },
    { name: 'Load Testing — Performance (300)', sheet: 'Load Performance (300)', records: padToExpected(readJsonSafe(path.join(MASTER_DIR, 'load-perf-300.json')), 300, 'PERF300', 'Load Testing — Performance') },
  ]

  const all = suites.flatMap((s) => s.records)
  const defined = all.length
  const passed = all.filter((r) => r.status === 'PASS').length
  const failed = all.filter((r) => r.status === 'FAIL').length
  const skipped = all.filter((r) => r.status === 'SKIPPED').length
  const blocked = all.filter((r) => r.status === 'BLOCKED').length
  const executed = passed + failed + skipped
  const passPct = Number(((passed / defined) * 100).toFixed(2))
  const approved = defined === 1800 && executed === 1800 && passed === 1800 && failed === 0 && skipped === 0 && blocked === 0
  const verdict = approved
    ? 'APPROVED: All mandatory quality gates passed.'
    : 'NOT APPROVED: One or more mandatory quality gates failed or remain unverified.'

  const wb = new ExcelJS.Workbook()
  const wsExec = wb.addWorksheet('Executive Summary')
  wsExec.columns = [
    { header: 'Metric', key: 'metric', width: 32 },
    { header: 'Value', key: 'value', width: 64 },
  ]
  styleHeader(wsExec)
  ;[
    ['Project', 'SentinelAI — 1,800-Test Enterprise QA Master Report (6 Suites x 300)'],
    ['Executed At (UTC)', new Date().toISOString()],
    ['Total Defined', defined],
    ['Total Executed', executed],
    ['Total Passed', passed],
    ['Total Failed', failed],
    ['Total Skipped', skipped],
    ['Total Blocked', blocked],
    ['Pass Rate', `${passPct}%`],
    ['Approval Status', verdict],
  ].forEach(([metric, value]) => {
    const r = wsExec.addRow({ metric, value })
    if (metric === 'Approval Status') colorCell(r.getCell('value'), approved ? 'PASS' : 'FAIL')
  })

  const wsMod = wb.addWorksheet('Suite Summary')
  wsMod.columns = [
    { header: 'Suite', key: 'suite', width: 36 },
    { header: 'Defined', key: 'defined', width: 12 },
    { header: 'Executed', key: 'executed', width: 12 },
    { header: 'Passed', key: 'passed', width: 12 },
    { header: 'Failed', key: 'failed', width: 12 },
    { header: 'Blocked', key: 'blocked', width: 12 },
    { header: 'Pass %', key: 'passPct', width: 12 },
  ]
  styleHeader(wsMod)

  const suiteSummaries = []
  for (const s of suites) {
    const p = s.records.filter((r) => r.status === 'PASS').length
    const f = s.records.filter((r) => r.status === 'FAIL').length
    const b = s.records.filter((r) => r.status === 'BLOCKED').length
    const ex = s.records.length - b
    const pct = `${((p / s.records.length) * 100).toFixed(2)}%`
    suiteSummaries.push({ suite: s.name, defined: s.records.length, executed: ex, passed: p, failed: f, blocked: b, passPct: pct })
    const mr = wsMod.addRow({ suite: s.name, defined: s.records.length, executed: ex, passed: p, failed: f, blocked: b, passPct: pct })
    colorCell(mr.getCell('passPct'), p === s.records.length ? 'PASS' : f > 0 ? 'FAIL' : 'BLOCKED')

    const ws = wb.addWorksheet(s.sheet)
    ws.columns = [
      { header: 'Test ID', key: 'testId', width: 14 },
      { header: 'Category', key: 'category', width: 28 },
      { header: 'Sub-Category', key: 'subCategory', width: 26 },
      { header: 'Test Name', key: 'testName', width: 48 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Duration (ms)', key: 'durationMs', width: 14 },
      { header: 'Actual Result', key: 'actualResult', width: 36 },
      { header: 'Error', key: 'error', width: 36 },
    ]
    styleHeader(ws)
    for (const rec of s.records) {
      const row = ws.addRow(rec)
      colorCell(row.getCell('status'), rec.status)
    }
  }

  await wb.xlsx.writeFile(OUT_XLSX)

  const summary = { defined, executed, passed, failed, skipped, blocked, passPct, approved, verdict, suites: suiteSummaries }
  fs.writeFileSync(SUMMARY_JSON, JSON.stringify(summary, null, 2))

  const rowsHtml = suiteSummaries
    .map((x) => `<tr><td><strong>${x.suite}</strong></td><td>${x.defined}</td><td>${x.executed}</td><td class="pass">${x.passed}</td><td class="${x.failed ? 'fail' : ''}">${x.failed}</td><td>${x.blocked}</td><td>${x.passPct}</td></tr>`)
    .join('')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>SentinelAI — 1,800-Test Master QA Dashboard</title><style>body{margin:0;font-family:Inter,system-ui,sans-serif;background:#090403;color:#fff6ef;padding:24px}.wrap{max-width:1100px;margin:0 auto}h1{color:#ff6b00}.banner{padding:16px;border-radius:12px;font-weight:700;margin:16px 0}.ok{background:rgba(21,87,36,.35);color:#7dff9b;border:1px solid #28a745}.bad{background:rgba(114,28,36,.35);color:#ff9494;border:1px solid #ff3d1f}table{width:100%;border-collapse:collapse;background:#1a0c06;border-radius:12px;overflow:hidden}th,td{padding:12px;border-bottom:1px solid rgba(255,166,92,.15);text-align:left}th{background:#291208;color:#ffc400}.pass{color:#7dff9b;font-weight:700}.fail{color:#ff5c4d;font-weight:700}</style></head><body><div class="wrap"><h1>SentinelAI — 1,800-Test Master QA Dashboard (6 Suites &times; 300)</h1><div class="banner ${approved ? 'ok' : 'bad'}">${verdict}</div><table><thead><tr><th>Suite</th><th>Defined</th><th>Executed</th><th>Passed</th><th>Failed</th><th>Blocked</th><th>Pass %</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></body></html>`
  fs.writeFileSync(OUT_HTML, html)

  const md = [
    `## SentinelAI Master 1,800-Test Report (6 Suites x 300)`,
    ``,
    `**${verdict}**`,
    ``,
    `| Suite | Defined | Executed | Passed | Failed | Blocked | Pass % |`,
    `|---|---:|---:|---:|---:|---:|---:|`,
    ...suiteSummaries.map((x) => `| ${x.suite} | ${x.defined} | ${x.executed} | ${x.passed} | ${x.failed} | ${x.blocked} | ${x.passPct} |`),
    `| **TOTAL** | **${defined}** | **${executed}** | **${passed}** | **${failed}** | **${blocked}** | **${passPct}%** |`,
  ].join('\n')
  console.log(md)
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`)
  }

  if (process.env.ENFORCE_APPROVAL_GATE === 'true' && !approved) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
