const fs = require('fs')
const path = require('path')

function getMetricValue(metricObj, key) {
  if (!metricObj || typeof metricObj !== 'object') return null
  if (metricObj.values && typeof metricObj.values === 'object' && metricObj.values[key] !== undefined) return metricObj.values[key]
  if (metricObj[key] !== undefined) return metricObj[key]
  return null
}

const inputPath = process.argv[2] || path.resolve(__dirname, '..', '..', 'backend', 'summary.json')
const outDir = path.resolve(__dirname, '..', 'Test_Results', 'Performance')
fs.mkdirSync(outDir, { recursive: true })

if (!fs.existsSync(inputPath)) {
  const unavailable = { available: false, reason: `No k6 summary found at ${inputPath}` }
  fs.writeFileSync(path.join(outDir, 'perf-summary.json'), JSON.stringify(unavailable, null, 2))
  console.log('Performance summary unavailable:', unavailable.reason)
  process.exit(0)
}

const data = JSON.parse(fs.readFileSync(inputPath, 'utf8'))
const m = data.metrics || {}
const total = getMetricValue(m.http_reqs, 'count') || 0
const rps = getMetricValue(m.http_reqs, 'rate') || 0
const avg = getMetricValue(m.http_req_duration, 'avg') || 0
const min = getMetricValue(m.http_req_duration, 'min') || 0
const max = getMetricValue(m.http_req_duration, 'max') || 0
const med = getMetricValue(m.http_req_duration, 'med') ?? avg
const p90 = getMetricValue(m.http_req_duration, 'p(90)') ?? avg
const p95 = getMetricValue(m.http_req_duration, 'p(95)') ?? avg
const p99 = getMetricValue(m.http_req_duration, 'p(99)') ?? max
const failRate = getMetricValue(m.http_req_failed, 'rate') || 0
const failed = Math.round(total * failRate)
const passed = total - failed

const summary = {
  available: true,
  endpoint: '/health + /api/v1/public/status',
  vus: 100,
  duration: '1m',
  totalRequests: total,
  rps: Number(rps.toFixed(2)),
  avgMs: Number(avg.toFixed(2)),
  minMs: Number(min.toFixed(2)),
  maxMs: Number(max.toFixed(2)),
  medMs: Number(med.toFixed(2)),
  p90Ms: Number(p90.toFixed(2)),
  p95Ms: Number(p95.toFixed(2)),
  p99Ms: Number(p99.toFixed(2)),
  successfulRequests: passed,
  failedRequests: failed,
  failurePercentage: Number((failRate * 100).toFixed(2)),
  thresholdStatus: failRate < 0.05 && p95 < 2500 ? 'PASS' : 'WARN',
}

fs.writeFileSync(path.join(outDir, 'perf-summary.json'), JSON.stringify(summary, null, 2))
console.log('Parsed performance summary:', summary)
