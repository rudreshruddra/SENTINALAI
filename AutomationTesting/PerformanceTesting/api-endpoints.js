module.exports = [
  { method: 'GET', path: '/health', auth: false },
  { method: 'GET', path: '/api/v1/public/status', auth: false },
  { method: 'GET', path: '/api/v1/auth/config', auth: false },
  { method: 'GET', path: '/api/v1/dashboard', auth: true },
  { method: 'GET', path: '/api/v1/guard', auth: true },
]
