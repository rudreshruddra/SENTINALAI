const fs = require('fs')
const path = require('path')

const BASE_URL = (process.env.BACKEND_URL || process.env.TEST_BASE_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '')

function createSuiteRecorder(outputRelPath) {
  const results = []
  const outPath = path.resolve(__dirname, '..', 'Test_Results', outputRelPath)

  async function recordCase(meta, fn) {
    const t0 = Date.now()
    try {
      const actual = await fn()
      results.push({
        testId: meta.testId,
        category: meta.category,
        subCategory: meta.subCategory || meta.category,
        testName: meta.testName,
        description: meta.description || meta.testName,
        preconditions: meta.preconditions || 'SentinelAI backend running at ' + BASE_URL,
        testInput: meta.testInput || 'Live request',
        steps: meta.steps || 'Execute API/UI check and assert response',
        expectedResult: meta.expectedResult || 'Assertion succeeds',
        actualResult: typeof actual === 'string' && actual ? actual : (meta.expectedResult || 'Passed'),
        status: 'PASS',
        durationMs: Math.max(1, Date.now() - t0),
        errorInfo: '',
        evidence: meta.evidence || '',
      })
    } catch (err) {
      results.push({
        testId: meta.testId,
        category: meta.category,
        subCategory: meta.subCategory || meta.category,
        testName: meta.testName,
        description: meta.description || meta.testName,
        preconditions: meta.preconditions || 'SentinelAI backend running at ' + BASE_URL,
        testInput: meta.testInput || 'Live request',
        steps: meta.steps || 'Execute API/UI check and assert response',
        expectedResult: meta.expectedResult || 'Assertion succeeds',
        actualResult: err?.message || String(err),
        status: 'FAIL',
        durationMs: Math.max(1, Date.now() - t0),
        errorInfo: err?.stack || err?.message || String(err),
        evidence: meta.evidence || '',
      })
      throw err
    }
  }

  function flush() {
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2))
    return outPath
  }

  return { recordCase, flush, results }
}

async function apiFetch(pathname, options = {}) {
  const headers = { ...(options.headers || {}) }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.json !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, headers: res.headers, data, text }
}

async function registerFreshUser(prefix = 'qa') {
  const email = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}@gmail.com`
  const password = 'StrongPass1!'
  const res = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    json: { email, full_name: `${prefix.toUpperCase()} Tester`, password },
  })
  if (res.status !== 200 || !res.data?.access_token) {
    throw new Error(`Failed to register test user ${email}: status=${res.status} body=${res.text}`)
  }
  return { email, password, token: res.data.access_token, user: res.data.user }
}

module.exports = { BASE_URL, createSuiteRecorder, apiFetch, registerFreshUser }
