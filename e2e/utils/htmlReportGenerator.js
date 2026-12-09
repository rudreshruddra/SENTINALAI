const fs = require('fs')
const path = require('path')

function renderHtmlReport(results, outPath) {
  const total = results.length
  const passed = results.filter((r) => r.status === 'PASS').length
  const failed = total - passed
  const passRate = total ? ((passed / total) * 100).toFixed(1) : '0.0'

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>SentinelAI E2E Report</title>
<style>body{margin:0;background:#090403;color:#fff6ef;font-family:Inter,system-ui,sans-serif;padding:32px}
.card{background:#1a0c06;border:1px solid rgba(255,166,92,.25);border-radius:12px;padding:20px;margin-bottom:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.val{font-size:28px;font-weight:700;color:#ff6b00}.ok{color:#ffc400}.bad{color:#ff3d1f}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:8px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left}</style></head>
<body><h1>SentinelAI Web E2E Execution Report</h1>
<div class="grid">
  <div class="card"><div>Total</div><div class="val">${total}</div></div>
  <div class="card"><div>Passed</div><div class="val ok">${passed}</div></div>
  <div class="card"><div>Failed</div><div class="val bad">${failed}</div></div>
  <div class="card"><div>Pass Rate</div><div class="val">${passRate}%</div></div>
</div>
<div class="card"><table><thead><tr><th>Category</th><th>Test</th><th>Status</th><th>Duration (ms)</th></tr></thead><tbody>
${results.slice(0, 200).map((r) => `<tr><td>${r.category}</td><td>${r.title}</td><td class="${r.status === 'PASS' ? 'ok' : 'bad'}">${r.status}</td><td>${r.duration}</td></tr>`).join('')}
</tbody></table></div></body></html>`

  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, html)
}

module.exports = { renderHtmlReport }
