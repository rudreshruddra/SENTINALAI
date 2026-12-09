const fs = require('fs')
const path = require('path')

function generateHtml(results, outPath) {
  const total = results.length
  const passed = results.filter((r) => r.status === 'PASS').length
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>SentinelAI Android Appium Report</title>
<style>body{margin:0;background:#090403;color:#fff6ef;font-family:Inter,system-ui,sans-serif;padding:28px}
.card{background:#1a0c06;border:1px solid rgba(255,166,92,.25);border-radius:12px;padding:18px;margin-bottom:16px}</style></head>
<body><h1>SentinelAI Android E2E Report</h1><div class="card">Total: ${total} | Passed: ${passed} | Failed: ${total - passed}</div></body></html>`
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, html)
}

module.exports = { generateHtml }
