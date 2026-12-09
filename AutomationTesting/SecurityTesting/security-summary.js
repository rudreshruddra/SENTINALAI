const fs = require('fs')
const path = require('path')

const outDir = path.resolve(__dirname, '..', 'Test_Results', 'Security')
const dastPath = path.join(outDir, 'dast-results.json')
const depPath = path.join(outDir, 'dependency-results.json')

const dast = fs.existsSync(dastPath) ? JSON.parse(fs.readFileSync(dastPath, 'utf8')) : { available: false, findings: [] }
const dep = fs.existsSync(depPath) ? JSON.parse(fs.readFileSync(depPath, 'utf8')) : { available: false, findings: [] }
const findings = [...(dast.findings || []), ...(dep.findings || [])]

const counts = { Critical: 0, High: 0, Medium: 0, Low: 0, Informational: 0 }
findings.forEach((f) => { counts[f.severity] = (counts[f.severity] || 0) + 1 })

const summary = {
  available: dast.available || dep.available,
  counts,
  findings,
  gatePassed: counts.Critical === 0,
}

fs.writeFileSync(path.join(outDir, 'security-summary.json'), JSON.stringify(summary, null, 2))
console.log('Security gate:', summary.gatePassed ? 'PASS' : 'FAIL', counts)
if (!summary.gatePassed) process.exit(1)
