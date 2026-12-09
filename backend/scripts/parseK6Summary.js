const fs = require('fs')
const path = require('path')

function getMetricValue(metricObj, key) {
  if (!metricObj || typeof metricObj !== 'object') return null
  if (metricObj.values && typeof metricObj.values === 'object' && metricObj.values[key] !== undefined) {
    return metricObj.values[key]
  }
  if (metricObj[key] !== undefined) {
    return metricObj[key]
  }
  return null
}

function fmt(val, suffix = '') {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A'
  return `${Number(val).toFixed(2)}${suffix}`
}

const summaryPath = process.argv[2] || path.join(process.cwd(), 'summary.json')
if (!fs.existsSync(summaryPath)) {
  console.error(`summary.json not found at ${summaryPath}`)
  process.exit(1)
}

const data = JSON.parse(fs.readFileSync(summaryPath, 'utf8'))
const metrics = data.metrics || {}

const totalReqs = getMetricValue(metrics.http_reqs, 'count')
const rps = getMetricValue(metrics.http_reqs, 'rate')
const avgMs = getMetricValue(metrics.http_req_duration, 'avg')
const minMs = getMetricValue(metrics.http_req_duration, 'min')
const maxMs = getMetricValue(metrics.http_req_duration, 'max')
const p95Ms = getMetricValue(metrics.http_req_duration, 'p(95)')
const failRate = getMetricValue(metrics.http_req_failed, 'rate')
const checkRate = getMetricValue(metrics.checks, 'rate')

const md = [
  '## SentinelAI Baseline Load Test Summary (100 VUs / 1m)',
  '',
  '| Metric | Value |',
  '|---|---|',
  `| Throughput (RPS) | ${fmt(rps, ' req/sec')} |`,
  `| Total Requests Sent | ${totalReqs ?? 'N/A'} |`,
  `| Average Response Time | ${fmt(avgMs, ' ms')} |`,
  `| Min Response Time | ${fmt(minMs, ' ms')} |`,
  `| Max Response Time | ${fmt(maxMs, ' ms')} |`,
  `| p95 Response Time | ${fmt(p95Ms, ' ms')} |`,
  `| Request Failure Rate | ${failRate !== null ? fmt(failRate * 100, '%') : 'N/A'} |`,
  `| Assertions Check Rate | ${checkRate !== null ? fmt(checkRate * 100, '%') : 'N/A'} |`,
  '',
].join('\n')

console.log(md)
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n')
}
