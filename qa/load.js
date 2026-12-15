import http from 'k6/http';
import { check } from 'k6';
import { Rate } from 'k6/metrics';

// Local staging only. The test only reads the catalogue after login.
const origin = __ENV.STOCKGUARD_BASE_URL || 'http://127.0.0.1:8080';
const password = __ENV.STOCK_OPERATOR_PASSWORD;
const logicalFailures = new Rate('stockguard_invalid_response');
export const options = {
  vus: 10,
  duration: '20s',
  thresholds: {
    'http_req_failed{scenario:default}': ['rate<0.01'],
    'http_req_duration{scenario:default}': ['p(95)<500'],
    stockguard_invalid_response: ['rate<0.01'],
  },
};

export function setup() {
  if (!password) throw new Error('Definir STOCK_OPERATOR_PASSWORD');
  const csrf = http.get(`${origin}/api/csrf`).json();
  const login = http.post(`${origin}/api/login`, { username: 'operator', password },
    { headers: { [csrf.headerName]: csrf.token }, redirects: 0 });
  if (login.status !== 204) throw new Error(`Login: ${login.status}`);
  const cookies = http.cookieJar().cookiesForURL(origin);
  const names = Object.keys(cookies);
  if (!names.length) throw new Error('Cookie de session absent');
  return { cookie: names.flatMap(name => cookies[name].map(v => `${name}=${v}`)).join('; ') };
}

export default function ({ cookie }) {
  const response = http.get(`${origin}/api/products`, { headers: { Cookie: cookie } });
  let valid = false;
  try { valid = response.status === 200 && Array.isArray(response.json()); } catch (_) {}
  check(response, { 'catalogue HTTP 200 et JSON valide': () => valid });
  logicalFailures.add(!valid);
}
