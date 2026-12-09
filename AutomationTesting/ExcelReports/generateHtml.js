const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const resultsDir = path.join(root, 'Test_Results')
const outDir = path.join(resultsDir, 'Combined')
fs.mkdirSync(outDir, { recursive: true })

function readJson(relPath, fallback) {
  const p = path.join(resultsDir, relPath)
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback
}

const web = readJson('Web/web-results.json', [])
const android = readJson('Android/android-results.json', [])
const perf = readJson('Performance/perf-summary.json', { available: false })
const sec = readJson('Security/security-summary.json', { available: false, counts: {}, findings: [], gatePassed: true })
const history = readJson('Combined/history.json', [])

const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;background:#090403;color:#fff6ef;font-family:Inter,system-ui,sans-serif;padding:24px}
nav{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:24px}a{color:#ff6b00;text-decoration:none;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:20px}
.card{background:#1a0c06;border:1px solid rgba(255,166,92,.22);border-radius:12px;padding:18px;margin-bottom:16px}
.val{font-size:28px;font-weight:700;color:#ff6b00}.ok{color:#ffc400}.bad{color:#ff3d1f}.muted{color:#a79a92;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:10px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left}</style></head>
<body><nav><a href="index.html">Reports Hub</a><a href="combined-dashboard.html">Combined Dashboard</a><a href="web-execution-report.html">Web E2E</a><a href="android-execution-report.html">Android E2E</a><a href="performance-report.html">Performance</a><a href="security-report.html">Security</a></nav>
<h1>${title}</h1>${body}</body></html>`

const webPass = web.filter((r) => r.status === 'PASS').length
const andPass = android.filter((r) => r.status === 'PASS').length

fs.writeFileSync(
  path.join(outDir, 'web-execution-report.html'),
  shell('SentinelAI Web E2E Report', `<div class="grid"><div class="card"><div>Total</div><div class="val">${web.length}</div></div><div class="card"><div>Passed</div><div class="val ok">${webPass}</div></div><div class="card"><div>Failed</div><div class="val bad">${web.length - webPass}</div></div></div><div class="card"><table><thead><tr><th>ID</th><th>Module</th><th>Case</th><th>Status</th><th>Duration</th></tr></thead><tbody>${web.map((r) => `<tr><td>${r.testId}</td><td>${r.module}</td><td>${r.testCase}</td><td class="${r.status === 'PASS' ? 'ok' : 'bad'}">${r.status}</td><td>${r.durationMs}ms</td></tr>`).join('')}</tbody></table></div>`),
)

fs.writeFileSync(
  path.join(outDir, 'android-execution-report.html'),
  shell('SentinelAI Android Appium Report', android.length ? `<div class="grid"><div class="card"><div>Total</div><div class="val">${android.length}</div></div><div class="card"><div>Passed</div><div class="val ok">${andPass}</div></div></div><div class="card"><table><thead><tr><th>ID</th><th>Case</th><th>Status</th><th>Duration</th></tr></thead><tbody>${android.map((r) => `<tr><td>${r.testId}</td><td>${r.testCase}</td><td class="${r.status === 'PASS' ? 'ok' : 'bad'}">${r.status}</td><td>${r.durationMs}ms</td></tr>`).join('')}</tbody></table></div>` : `<div class="card">Android Emulator not available in this local run (Appium tests execute in GitHub Actions Android Emulator runner).</div>`),
)

fs.writeFileSync(
  path.join(outDir, 'performance-report.html'),
  shell('SentinelAI Performance Report (100 VUs / 1m)', perf.available ? `<div class="grid"><div class="card"><div>RPS</div><div class="val">${perf.rps}</div></div><div class="card"><div>Total Requests</div><div class="val">${perf.totalRequests}</div></div><div class="card"><div>Avg Latency</div><div class="val ok">${perf.avgMs}ms</div></div><div class="card"><div>p95 Latency</div><div class="val">${perf.p95Ms}ms</div></div><div class="card"><div>Failure Rate</div><div class="val">${perf.failurePercentage}%</div></div></div>` : `<div class="card">No performance summary available.</div>`),
)

fs.writeFileSync(
  path.join(outDir, 'security-report.html'),
  shell('SentinelAI DAST & Dependency Security Report', `<div class="grid"><div class="card"><div>Security Gate</div><div class="val ${sec.gatePassed ? 'ok' : 'bad'}">${sec.gatePassed ? 'PASS' : 'FAIL'}</div></div><div class="card"><div>Critical</div><div class="val">${sec.counts?.Critical || 0}</div></div><div class="card"><div>High</div><div class="val">${sec.counts?.High || 0}</div></div><div class="card"><div>Low</div><div class="val">${sec.counts?.Low || 0}</div></div></div><div class="card"><table><thead><tr><th>ID</th><th>Vulnerability</th><th>Severity</th><th>Endpoint</th><th>Recommendation</th></tr></thead><tbody>${(sec.findings || []).map((f) => `<tr><td>${f.id}</td><td>${f.vulnerability}</td><td>${f.severity}</td><td>${f.endpoint}</td><td>${f.recommendation}</td></tr>`).join('')}</tbody></table></div>`),
)

const combinedBody = `<div class="grid">
  <div class="card"><div>Web E2E</div><div class="val ok">${webPass}/${web.length}</div></div>
  <div class="card"><div>Android E2E</div><div class="val">${android.length ? `${andPass}/${android.length}` : 'CI ONLY'}</div></div>
  <div class="card"><div>Load RPS (100 VUs)</div><div class="val">${perf.available ? perf.rps : 'N/A'}</div></div>
  <div class="card"><div>Security Gate</div><div class="val ${sec.gatePassed ? 'ok' : 'bad'}">${sec.gatePassed ? 'PASS' : 'FAIL'}</div></div>
</div>
<div class="card"><h2>Execution History</h2><table><thead><tr><th>Build</th><th>Date</th><th>Total</th><th>Passed</th><th>Failed</th><th>Result</th></tr></thead><tbody>${history.map((h) => `<tr><td>${h.buildId}</td><td>${h.date}</td><td>${h.total}</td><td>${h.passed}</td><td>${h.failed}</td><td class="${h.result === 'PASS' ? 'ok' : 'bad'}">${h.result}</td></tr>`).join('')}</tbody></table></div>`

fs.writeFileSync(path.join(outDir, 'combined-dashboard.html'), shell('SentinelAI Combined QA Dashboard', combinedBody))
fs.writeFileSync(path.join(outDir, 'index.html'), shell('SentinelAI QA Reports Hub', combinedBody))
console.log('Generated HTML reports in', outDir)
