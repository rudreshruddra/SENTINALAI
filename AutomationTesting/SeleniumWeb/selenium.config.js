module.exports = {
  baseUrl: (process.env.TEST_BASE_URL || 'http://127.0.0.1:8001').replace(/\/+$/, ''),
  headless: process.env.HEADLESS !== 'false',
  timeoutMs: 15000,
}
