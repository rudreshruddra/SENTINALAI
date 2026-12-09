const http = require('http')
const https = require('https')
const fs = require('fs')
const path = require('path')

const target = (process.env.BACKEND_URL || 'http://127.0.0.1:8001').replace(/\/$/, '')
const outDir = path.resolve(__dirname, '..', '..', 'Test_Results', 'Security')
fs.mkdirSync(outDir, { recursive: true })

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http
    client
      .get(url, (res) => {
        let body = ''
        res.on('data', (c) => { body += c })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      })
      .on('error', reject)
  })
}

async function run() {
  const findings = []
  try {
    const root = await fetchUrl(`${target}/`)
    const h = root.headers
    if (!h['x-content-type-options']) {
      findings.push({
        id: 'DAST-01',
        vulnerability: 'Missing X-Content-Type-Options header',
        endpoint: `${target}/`,
        severity: 'Low',
        evidence: 'Header x-content-type-options not present on response',
        description: 'Browsers may MIME-sniff responses when nosniff is omitted.',
        recommendation: 'Add X-Content-Type-Options: nosniff middleware.',
        status: 'Open',
      })
    }
    if (!h['x-frame-options'] && !h['content-security-policy']) {
      findings.push({
        id: 'DAST-02',
        vulnerability: 'Missing clickjacking protection (X-Frame-Options / CSP frame-ancestors)',
        endpoint: `${target}/`,
        severity: 'Low',
        evidence: 'Neither X-Frame-Options nor CSP frame-ancestors header found',
        description: 'Static SPA response does not explicitly restrict framing.',
        recommendation: 'Configure X-Frame-Options: DENY or CSP frame-ancestors.',
        status: 'Open',
      })
    }
    const authProbe = await fetchUrl(`${target}/api/v1/dashboard`)
    if (authProbe.status !== 401) {
      findings.push({
        id: 'DAST-03',
        vulnerability: 'Protected dashboard endpoint did not return 401 without token',
        endpoint: `${target}/api/v1/dashboard`,
        severity: 'High',
        evidence: `Returned HTTP ${authProbe.status}`,
        description: 'Unauthenticated request should be rejected with HTTP 401.',
        recommendation: 'Ensure current_user dependency is enforced.',
        status: 'Open',
      })
    }
    const adminProbe = await fetchUrl(`${target}/api/v1/admin/overview`)
    if (adminProbe.status !== 401 && adminProbe.status !== 403) {
      findings.push({
        id: 'DAST-04',
        vulnerability: 'Admin endpoint exposed without auth',
        endpoint: `${target}/api/v1/admin/overview`,
        severity: 'Critical',
        evidence: `Returned HTTP ${adminProbe.status}`,
        description: 'Admin endpoints must reject unauthenticated callers.',
        recommendation: 'Enforce admin_user dependency.',
        status: 'Open',
      })
    }
    fs.writeFileSync(path.join(outDir, 'dast-results.json'), JSON.stringify({ available: true, target, findings }, null, 2))
    console.log(`DAST baseline completed against ${target}: ${findings.length} finding(s)`)
  } catch (err) {
    fs.writeFileSync(path.join(outDir, 'dast-results.json'), JSON.stringify({ available: false, target, error: err.message, findings: [] }, null, 2))
    console.log(`DAST target ${target} unreachable:`, err.message)
  }
}

run()
