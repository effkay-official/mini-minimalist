/**
 * API client.
 *
 * The server contract this is built against (see the API's src/utils/response.js):
 *
 *   success  { success: true,  data: {...} }
 *   error    { success: false, error: { code, message, details? } }  4xx/5xx
 *   list     { success: true,  data: { users: [...] }, meta: { page, limit, total, totalPages } }
 *
 * Note the list shape: collections are NAMED, not bare arrays. A users endpoint
 * returns data.users, a jobs endpoint data.jobs. The domain layer
 * (api-domains.js) unwraps these so pages never touch the envelope, and
 * `unpack` below is the single place that knows about `meta`.
 *
 * Two things here are not boilerplate and are the reason this is its own module:
 *
 * 1. TOKEN ROTATION WITH REUSE DETECTION.
 *    The API rotates the refresh token on every use and, if it ever sees a token
 *    it has already rotated away, it assumes the token was stolen and revokes the
 *    WHOLE family. That means a client that fires two requests in parallel and
 *    both try to refresh will make the second one look exactly like an attacker.
 *    So refreshes are single-flighted here: concurrent 401s share one refresh
 *    call and all replay once it lands.
 *
 * 2. THE REFRESH TOKEN IS A COOKIE, NOT A STRING.
 *    The API sets it httpOnly (auth.controller.js refreshCookieOptions), so JS
 *    cannot read it and we never store it. The controller also accepts it from
 *    the body as a fallback for cookie-less clients, but taking that copy in a
 *    browser would reintroduce precisely the XSS-token-theft risk httpOnly exists
 *    to prevent, so we deliberately depend on the cookie.
 */
const BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

const ACCESS_TOKEN_KEY = 'pc.accessToken';

/** In-memory, not persisted. Survives navigation, dies with the tab. */
let accessToken = null;
let currentUser = null;
const listeners = new Set();

/** The single in-flight refresh, if any. The whole point of #1 above. */
let refreshInFlight = null;

function readStoredToken() {
  try {
    return window.localStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    // Private browsing / disabled storage: fall back to memory only.
    return null;
  }
}

/**
 * Persists the access token. Deliberately does NOT notify listeners: callers
 * pair this with setUser(), and notifying from both would fire every subscriber
 * twice per login.
 */
function writeStoredToken(token) {
  accessToken = token;
  try {
    if (token) window.localStorage.setItem(ACCESS_TOKEN_KEY, token);
    else window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  } catch {
    /* memory-only session is still a valid session */
  }
}

export function getAccessToken() {
  return accessToken ?? readStoredToken();
}

export function getCurrentUser() {
  return currentUser;
}

export function onAuthChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setUser(user) {
  currentUser = user;
  for (const listener of listeners) listener(currentUser);
}

/** Thrown by every failed call, carrying the server's machine-readable code. */
export class ApiError extends Error {
  constructor({ status, code, message, details }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** True when the user did something wrong, so the UI can show it inline. */
  get isValidation() {
    return this.status === 400 || this.status === 422;
  }

  get isAuth() {
    return this.status === 401;
  }

  get isForbidden() {
    return this.status === 403;
  }

  get isNotFound() {
    return this.status === 404;
  }

  get isConflict() {
    return this.status === 409;
  }
}

/** Turns a validation failure's details into { field: message } for form display. */
export function fieldErrors(error) {
  if (!error?.details || !Array.isArray(error.details)) return {};
  const out = {};
  for (const item of error.details) {
    if (item?.field) out[item.field] = item.message;
  }
  return out;
}

async function parseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function rawRequest(path, { method = 'GET', body, signal, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    // The refresh cookie is scoped to /api/v1/auth, so this must ride along.
    credentials: 'include',
    signal,
  });

  const payload = await parseBody(response);

  if (!response.ok) {
    throw new ApiError({
      status: response.status,
      code: payload?.error?.code ?? 'NETWORK_ERROR',
      message: payload?.error?.message ?? `Request failed (${response.status}).`,
      details: payload?.error?.details,
    });
  }

  return payload;
}

/**
 * Refreshes the access token. Single-flighted: concurrent callers await the
 * same promise, so N parallel 401s produce exactly one refresh call and the
 * server never sees a token replayed back at it.
 */
function refreshAccessToken() {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const payload = await rawRequest('/api/v1/auth/refresh', {
        method: 'POST',
        // No Authorization header and no body: the cookie identifies the session.
        auth: false,
      });
      writeStoredToken(payload.data.accessToken);
      setUser(payload.data.user ?? currentUser);
      return payload.data.accessToken;
    } catch (error) {
      // Refresh is impossible: the session is genuinely over. Clear it so the
      // router sends the user to the login screen rather than retrying forever.
      writeStoredToken(null);
      setUser(null);
      throw error;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/**
 * The call every page uses. On a 401 it refreshes once and replays the original
 * request, but only for the original call - a retry that 401s again surfaces as
 * an error instead of looping.
 */
export async function request(path, options = {}) {
  try {
    return await rawRequest(path, options);
  } catch (error) {
    const isExpiredAccessToken =
      error instanceof ApiError &&
      error.status === 401 &&
      options.auth !== false &&
      // The auth endpoints manage their own errors; auto-refreshing them would
      // turn a wrong password into a confusing session error.
      !path.startsWith('/api/v1/auth/login') &&
      !path.startsWith('/api/v1/auth/register');

    if (!isExpiredAccessToken) throw error;

    await refreshAccessToken();
    return rawRequest(path, options);
  }
}

/* ------------------------------------------------------------------ auth */

export async function login(email, password) {
  const payload = await request('/api/v1/auth/login', {
    method: 'POST',
    auth: false,
    body: { email, password },
  });
  writeStoredToken(payload.data.accessToken);
  setUser(payload.data.user);
  return payload.data.user;
}

export async function register(details) {
  const payload = await request('/api/v1/auth/register', {
    method: 'POST',
    auth: false,
    body: details,
  });
  return payload.data;
}

export async function logout() {
  try {
    // rawRequest, not request: this must never auto-refresh. The access token is
    // routinely expired by the time a user clicks sign out, and going through
    // request() would spend a refresh (rotating the cookie) only to discard the
    // session we are trying to end. The refresh cookie alone identifies it.
    await rawRequest('/api/v1/auth/logout', { method: 'POST', auth: false });
  } finally {
    // Local state is cleared even if the server call failed, otherwise a network
    // blip would leave the user staring at a signed-in shell they cannot use.
    writeStoredToken(null);
    setUser(null);
  }
}

/** Restores the session on a hard refresh. Returns the user, or null. */
export async function restoreSession() {
  if (!getAccessToken()) {
    setUser(null);
    return null;
  }
  try {
    const payload = await request('/api/v1/auth/me');
    setUser(payload.data.user);
    return payload.data.user;
  } catch {
    writeStoredToken(null);
    setUser(null);
    return null;
  }
}

/* ----------------------------------------------------------------- verbs */

function queryString(params) {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export const api = {
  get: (path, params, options) => request(`${path}${queryString(params)}`, { ...options }),
  post: (path, body, options) => request(path, { method: 'POST', body, ...options }),
  patch: (path, body, options) => request(path, { method: 'PATCH', body, ...options }),
  put: (path, body, options) => request(path, { method: 'PUT', body, ...options }),
  del: (path, options) => request(path, { method: 'DELETE', ...options }),
};

/**
 * Unwraps the response envelope.
 *
 * `collection` is the named array inside `data` - 'users', 'jobs', and so on
 * (every list controller sends `{ <resource>: items }` alongside `meta`). Returns
 * the array plus pagination, so a list page gets everything it needs from one
 * call instead of reaching into the envelope itself.
 *
 * @returns {{ items: any[], meta: object }}
 */
export function unpack(payload, collection) {
  const data = payload?.data ?? {};
  return {
    items: Array.isArray(data[collection]) ? data[collection] : [],
    meta: payload?.meta ?? { page: 1, limit: 20, total: 0, totalPages: 0 },
  };
}

/** Unwraps a single resource: `{ data: { job } }` -> the job itself. */
export function unwrap(payload, key) {
  const data = payload?.data ?? {};
  return key ? data[key] : data;
}

export const ApiClient = {
  login,
  register,
  logout,
  restoreSession,
  getAccessToken,
  getCurrentUser,
  onAuthChange,
  refreshAccessToken,
  ...api,
};
