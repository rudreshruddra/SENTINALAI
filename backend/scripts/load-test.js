import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  vus: 100,
  duration: '1m',
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<2500'],
  },
}

const baseUrl = (__ENV.BACKEND_URL || 'http://127.0.0.1:8001').replace(/\/$/, '')

export default function () {
  const health = http.get(`${baseUrl}/health`)
  check(health, { 'health status is 200': (r) => r.status === 200 })

  const status = http.get(`${baseUrl}/api/v1/public/status`)
  check(status, { 'public status is 200': (r) => r.status === 200 })

  sleep(0.2)
}
