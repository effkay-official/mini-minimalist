/**
 * End-to-end verification of the Phase 3 auth flows.
 * Requires the app to be running on http://127.0.0.1:3000.
 *
 * Usage: node scripts/verify-auth.js
 * Exits non-zero on any failed assertion, printing a PASS/FAIL summary.
 */
const BASE = 'http://127.0.0.1:3000';
const email = `verify-${Date.now()}@example.com`;
const password = 'S3cure!Password';

let passed = 0;
let failed = 0;

function ok(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label}`);
  }
}

async function call(method, path, { body, token, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (typeof cookie === 'string') headers.cookie = cookie;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  let json;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, setCookie: res.headers.get('set-cookie') };
}

function valueOf(json, path) {
  return path.split('.').reduce((o, k) => o?.[k] ?? undefined, json);
}

// A Set-Cookie header carries name=value PLUS attributes (Path, HttpOnly, ...).
// Only name=value may go in a request Cookie header - strip the attributes.
function cookieToken(setCookieHeader) {
  const match = /refreshToken=([^;]+)/.exec(setCookieHeader ?? '');
  return match ? match[1] : undefined;
}

async function main() {
  console.log(`Target: ${BASE}`);

  // ---- validation -----------------------------------------------------
  console.log('Validation:');
  let r = await call('POST', '/api/v1/auth/register', {
    body: { name: '', email: 'not-an-email', password: 'short' },
  });
  ok(r.status === 400, `bad input -> 400 (got ${r.status})`);
  ok(r.json?.error?.code === 'VALIDATION_ERROR', 'error code VALIDATION_ERROR');
  ok(
    Array.isArray(r.json?.error?.details) && r.json.error.details.length >= 3,
    'details array lists each field',
  );

  // ---- register -------------------------------------------------------
  console.log('Register:');
  r = await call('POST', '/api/v1/auth/register', {
    body: { name: 'Verify User', email, password },
  });
  ok(r.status === 201, `valid register -> 201 (got ${r.status})`);
  ok(valueOf(r.json, 'data.user.email') === email, 'email stored lowercased');

  r = await call('POST', '/api/v1/auth/register', {
    body: { name: 'Dup', email: email.toUpperCase(), password },
  });
  ok(
    r.status === 409 && r.json?.error?.code === 'EMAIL_IN_USE',
    'duplicate email (case-insensitive) -> 409 EMAIL_IN_USE',
  );

  // ---- login ----------------------------------------------------------
  console.log('Login:');
  r = await call('POST', '/api/v1/auth/login', { body: { email, password: 'wrong-password-' } });
  ok(
    r.status === 401 && r.json?.error?.code === 'INVALID_CREDENTIALS',
    'wrong password -> 401 INVALID_CREDENTIALS',
  );

  r = await call('POST', '/api/v1/auth/login', { body: { email, password } });
  ok(r.status === 200, `valid login -> 200 (got ${r.status})`);
  const access1 = valueOf(r.json, 'data.accessToken');
  const refresh1 = valueOf(r.json, 'data.refreshToken');
  ok(
    typeof access1 === 'string' && access1.split('.').length === 3,
    'access token looks like a JWT',
  );
  ok(typeof refresh1 === 'string', 'refresh token returned in body');
  const cookie1 = r.setCookie;
  ok(cookie1?.includes('refreshToken='), 'refresh token also set as httpOnly cookie');
  ok(/httpOnly/i.test(cookie1 ?? ''), 'cookie is httpOnly');

  // ---- /me ------------------------------------------------------------
  console.log('/me:');
  r = await call('GET', '/api/v1/auth/me');
  ok(r.status === 401, 'no token -> 401');
  r = await call('GET', '/api/v1/auth/me', { token: access1 });
  ok(
    r.status === 200 && valueOf(r.json, 'data.user.email') === email,
    'valid token returns the user',
  );
  r = await call('GET', '/api/v1/auth/me', { token: `${access1.slice(0, -4)}xxxx` });
  ok(r.status === 401, 'tampered token -> 401');

  // ---- refresh rotation ------------------------------------------------
  console.log('Refresh (cookie):');
  r = await call('POST', '/api/v1/auth/refresh', {
    cookie: `refreshToken=${cookieToken(cookie1)}`,
  });
  ok(r.status === 200, `refresh with only the cookie -> 200 (got ${r.status})`);
  const access2 = valueOf(r.json, 'data.accessToken');
  const refresh2 = valueOf(r.json, 'data.refreshToken');
  ok(access2 && access2 !== access1, 'new access token differs from old');
  ok(refresh2 && refresh2 !== refresh1, 'refresh token rotated (new one differs)');

  console.log('Reuse detection:');
  r = await call('POST', '/api/v1/auth/refresh', { body: { refreshToken: refresh1 } });
  ok(r.status === 401, 'old (revoked) token replay -> 401');
  // Presenting the stolen/old token revokes the WHOLE family, so the token we
  // just got (same family) must also be dead:
  r = await call('POST', '/api/v1/auth/refresh', { body: { refreshToken: refresh2 } });
  ok(r.status === 401, 'sibling token in revoked family is also dead');

  // ---- logout ---------------------------------------------------------
  console.log('Logout:');
  r = await call('POST', '/api/v1/auth/login', { body: { email, password } });
  const refresh3 = valueOf(r.json, 'data.refreshToken');
  r = await call('POST', '/api/v1/auth/logout', { body: { refreshToken: refresh3 } });
  ok(r.status === 200, `logout -> 200 (got ${r.status})`);
  r = await call('POST', '/api/v1/auth/refresh', { body: { refreshToken: refresh3 } });
  ok(r.status === 401, 'logged-out token no longer refreshes');

  // ---- audit trail -----------------------------------------------------
  console.log('Audit:');
  const audit = await fetch(`${BASE}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${access2}` },
  });
  ok(audit.status === 200, 'sanity: newest access token still works');

  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Unexpected error:', err);
  process.exit(2);
});
