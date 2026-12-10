const fs = require('fs')
const path = require('path')

const SUMMARY_JSON = path.resolve(__dirname, '..', 'Test_Results', 'Combined', '1000-summary.json')
const EXCEL_FILE = path.resolve(__dirname, '1000-test-execution-report.xlsx')
const HTML_FILE = path.resolve(__dirname, '..', 'Test_Results', 'Combined', '1000-test-dashboard.html')

function main() {
  const reasons = []

  if (!fs.existsSync(SUMMARY_JSON)) {
    reasons.push(`Missing summary report: ${SUMMARY_JSON}`)
  }
  if (!fs.existsSync(EXCEL_FILE)) {
    reasons.push(`Missing Excel report: ${EXCEL_FILE}`)
  }
  if (!fs.existsSync(HTML_FILE)) {
    reasons.push(`Missing HTML dashboard: ${HTML_FILE}`)
  }

  let summary = null
  if (fs.existsSync(SUMMARY_JSON)) {
    summary = JSON.parse(fs.readFileSync(SUMMARY_JSON, 'utf8'))
    if (summary.totalDefined !== 1000) reasons.push(`Expected 1000 defined tests, got ${summary.totalDefined}`)
    if (summary.executed !== 1000) reasons.push(`Expected 1000 executed tests, got ${summary.executed}`)
    if (summary.passed !== 1000) reasons.push(`Expected 1000 passed tests, got ${summary.passed}`)
    if (summary.failed !== 0) reasons.push(`Found ${summary.failed} failed test(s)`)
    if (summary.skipped !== 0) reasons.push(`Found ${summary.skipped} skipped test(s)`)
    if (summary.blocked !== 0) reasons.push(`Found ${summary.blocked} blocked test(s)`)
    if (summary.criticalSec !== 0) reasons.push(`Found ${summary.criticalSec} critical security finding(s)`)
    if (summary.highSec !== 0) reasons.push(`Found ${summary.highSec} high security finding(s)`)
    if (summary.loadPassed === false) reasons.push('k6 baseline performance threshold failed')
  }

  const approved = reasons.length === 0
  const statusLine = approved
    ? 'APPROVED: All mandatory quality gates passed.'
    : 'NOT APPROVED: One or more mandatory quality gates failed or remain unverified.'

  const md = [
    `## Project Approval Gate`,
    ``,
    `**${statusLine}**`,
    ``,
    summary
      ? `| Metric | Count |\n|---|---:|\n| Defined | ${summary.totalDefined} |\n| Executed | ${summary.executed} |\n| Passed | ${summary.passed} |\n| Failed | ${summary.failed} |\n| Skipped | ${summary.skipped} |\n| Blocked | ${summary.blocked} |\n| Pass Rate | ${summary.passPct}% |\n| Critical Security | ${summary.criticalSec} |\n| High Security | ${summary.highSec} |`
      : '_No summary data available._',
    ``,
    ...(reasons.length ? ['### Blocking Reasons', ...reasons.map((r) => `- ${r}`)] : ['All 1,000 mandatory tests passed with zero failures, zero skipped, and zero blocked.']),
  ].join('\n')

  console.log(md)
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`)
  }

  if (!approved) {
    process.exit(1)
  }
}

main()
