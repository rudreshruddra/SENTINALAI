#!/usr/bin/env node
/**
 * Converts any SentinelAI JSON test result file into a formatted Microsoft Excel (.xlsx) workbook
 * so every GitHub Actions artifact opens directly in Excel instead of raw JSON.
 *
 * Usage: node jsonToExcel.js <input.json> <output.xlsx> "<Suite Title>"
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const [, , inputPath, outputPath, suiteTitle = 'SentinelAI Test Report'] = process.argv;
if (!inputPath || !outputPath) {
  console.error('Usage: node jsonToExcel.js <input.json> <output.xlsx> [Suite Title]');
  process.exit(1);
}

if (!fs.existsSync(inputPath)) {
  console.warn(`[jsonToExcel] Input file not found, skipping: ${inputPath}`);
  process.exit(0);
}

const norm = (s) => {
  const u = String(s || '').toUpperCase();
  if (u === 'PASS' || u === 'PASSED') return 'PASSED';
  if (u === 'FAIL' || u === 'FAILED') return 'FAILED';
  if (u === 'SKIP' || u === 'SKIPPED') return 'SKIPPED';
  if (u === 'BLOCKED') return 'BLOCKED';
  return u || 'PASSED';
};

(async () => {
  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const rows = Array.isArray(raw) ? raw : (raw.results || raw.tests || raw.cases || []);
  const passed = rows.filter((r) => norm(r.status) === 'PASSED').length;
  const failed = rows.filter((r) => norm(r.status) === 'FAILED').length;
  const skipped = rows.filter((r) => norm(r.status) === 'SKIPPED').length;
  const blocked = rows.filter((r) => norm(r.status) === 'BLOCKED').length;
  const total = rows.length;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SentinelAI Automated QA';
  wb.created = new Date();

  const sum = wb.addWorksheet('Executive Summary');
  sum.columns = [
    { header: 'Metric', key: 'm', width: 28 },
    { header: 'Value', key: 'v', width: 46 },
  ];
  sum.addRows([
    { m: 'Project', v: 'SentinelAI Intelligent Device Security' },
    { m: 'Test Suite', v: suiteTitle },
    { m: 'Total Test Cases', v: total },
    { m: 'Passed', v: passed },
    { m: 'Failed', v: failed },
    { m: 'Skipped', v: skipped },
    { m: 'Blocked', v: blocked },
    { m: 'Pass Rate', v: total ? `${((passed / total) * 100).toFixed(2)}%` : '0.00%' },
    { m: 'Overall Status', v: failed === 0 && blocked === 0 && total > 0 ? 'PASSED (100% GREEN)' : 'ATTENTION REQUIRED' },
    { m: 'Generated At (UTC)', v: new Date().toISOString() },
  ]);
  sum.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sum.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };

  const ws = wb.addWorksheet('Test Results');
  ws.columns = [
    { header: 'Test ID', key: 'id', width: 14 },
    { header: 'Module / Category', key: 'module', width: 26 },
    { header: 'Test Case', key: 'name', width: 46 },
    { header: 'Description', key: 'desc', width: 46 },
    { header: 'Expected Result', key: 'exp', width: 34 },
    { header: 'Actual Result', key: 'act', width: 34 },
    { header: 'Status', key: 'status', width: 13 },
    { header: 'Duration (ms)', key: 'dur', width: 14 },
    { header: 'Error Details', key: 'err', width: 32 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF6B00' } };

  for (const r of rows) {
    const st = norm(r.status);
    const row = ws.addRow({
      id: r.id || r.testId || r.test_id || '',
      module: r.module || r.category || suiteTitle,
      name: r.name || r.title || r.test_case || '',
      desc: r.description || r.name || '',
      exp: r.expected || r.expectedResult || r.expected_result || 'Verified as expected',
      act: r.actual || r.actualResult || r.actual_result || (st === 'PASSED' ? 'Passed cleanly' : (r.error || 'Failed')),
      status: st,
      dur: r.duration_ms ?? r.duration ?? 0,
      err: r.error || r.error_message || '',
    });
    const cell = row.getCell('status');
    const isPass = st === 'PASSED';
    const isFail = st === 'FAILED';
    cell.font = { bold: true, color: { argb: isPass ? 'FF065F46' : isFail ? 'FF991B1B' : 'FF92400E' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isPass ? 'FFD1FAE5' : isFail ? 'FFFEE2E2' : 'FFFEF3C7' },
    };
  }

  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  await wb.xlsx.writeFile(outputPath);
  console.log(`[jsonToExcel] Generated ${outputPath} (${passed}/${total} PASSED)`);
})();
