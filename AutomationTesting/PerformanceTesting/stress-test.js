import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [
    { duration: '20s', target: 50 },
    { duration: '30s', target: 150 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.08'],
    http_req_duration: ['p(95)<2500'],
  },
}

const baseUrl = (__ENV.BACKEND_URL || 'http://127.0.0.1:8001').replace(/\/$/, '')

export default function () {
  const res = http.get(`${baseUrl}/health`)
  check(res, { 'status 200': (r) => r.status === 200 })
  sleep(0.1)
}
