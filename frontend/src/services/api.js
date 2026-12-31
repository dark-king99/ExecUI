/**
 * Central API Service Layer
 * All frontend API calls go through this module.
 * Base URL is configured via VITE_API_BASE_URL environment variable.
 */

// Default to "/api" even if the env var is missing, so requests still hit the
// backend (vite proxies /api in dev; same-origin in prod) instead of falling
// through to the SPA and returning index.html.
const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
export const WS_URL = import.meta.env.VITE_WS_URL ?? '';

// ── Token management ───────────────────────────────────────────────────────
// Simple: always write to / read from a dedicated localStorage key.
// No module-level state = no timing bugs, no HMR issues, no race conditions.

const TOKEN_KEY = 'auth_token';

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

// ── Body reader – tolerant of non-JSON bodies (never throws) ───────────────
// Returns { json, isJson }. A non-JSON body (HTML error page, proxy page, etc.)
// yields { json: null, isJson: false } rather than blowing up the caller.
async function readBody(response) {
  const text = await response.text();
  if (!text) return { json: null, isJson: true };
  try {
    return { json: JSON.parse(text), isJson: true };
  } catch {
    return { json: null, isJson: false };
  }
}

// Clean, human-readable message for responses we couldn't parse as JSON
// (server down, proxy error, gateway timeout, HTML error page, …).
function friendlyError(status) {
  if (status === 0 || status >= 502) return "Can't reach the server — it may be offline or restarting. Please try again in a moment.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You don't have access to that.";
  if (status === 404) return "Not found.";
  if (status >= 500) return "The server ran into an error. Please try again.";
  return `Request failed (${status}).`;
}

// Endpoints used by people who have no ExecUI account: the customer support
// portal and the e-signature portal. Their auth is a visitor token in the URL or
// header, entirely separate from the employee session.
const VISITOR_PATHS = /^\/(portal|sign)\//;

// ── Write notification ────────────────────────────────────────────────────
// Any successful write invalidates the query cache, so every mounted view
// refreshes — not just the one that made the call. This is what keeps related
// screens in step with each other: sending a contract for signature updates the
// contract register, the document hub's envelope count and the approvals inbox
// without any of them knowing the others exist.
//
// It lives here, at the single door every request goes through, rather than in
// each page's save handler. Pages that remembered to broadcast stayed in sync
// and pages that forgot silently went stale, which is exactly the kind of
// inconsistency you can't fix by being careful.
const QUIET_PATHS = [
  '/rewards/track',   // fires on every navigation; nothing else depends on it
];

function notifyWrite(path, method) {
  if (!method || method === 'GET' || method === 'HEAD') return;
  if (QUIET_PATHS.some((p) => path.startsWith(p))) return;
  // Imported lazily so the API layer stays usable outside React (and so this
  // module has no import-time dependency on the hook layer).
  import('../hooks/useApi.js')
    .then((m) => m.invalidateQueries())
    .catch(() => { /* sync is a convenience, never a failure mode */ });
}

// ── Core request ──────────────────────────────────────────────────────────
async function request(path, options = {}) {
  const token = getToken();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    // Let the browser set multipart boundaries for FormData uploads.
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: "Bearer " + token } : {}),
    ...options.headers,
  };
  if (isFormData) delete headers['Content-Type'];

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  } catch {
    // Network-level failure (server unreachable, DNS, CORS, aborted).
    throw new Error("Can't reach the server. Check your connection and try again.");
  }

  // 204 No Content is still a completed write (a DELETE, typically).
  if (response.status === 204) {
    notifyWrite(path, options.method);
    return null;
  }

  const { json, isJson } = await readBody(response);

  if (!response.ok) {
    // Auto-logout on invalid/expired token — but NOT for the visitor-facing
    // portals. A 401 from /portal or /sign means "this customer isn't signed
    // in", which is a normal state there and says nothing about the employee
    // session; treating it as an expiry would log a staff member out of ExecUI
    // just for opening the support portal.
    if (response.status === 401 && !VISITOR_PATHS.test(path)) {
      clearToken();
      localStorage.removeItem('user');
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    if (response.status === 403 && json?.code === 'TRIAL_EXPIRED') {
      window.dispatchEvent(new CustomEvent('trial:expired'));
    }
    if (response.status === 403 && json?.code === 'SUBSCRIPTION_REQUIRED') {
      window.dispatchEvent(new CustomEvent('subscription:required'));
    }
    // Prefer the API's own message; otherwise a clean status-based message
    // (never surface a raw HTML body).
    const message = (isJson && (json?.message ?? json?.error)) || friendlyError(response.status);
    throw Object.assign(new Error(message), { status: response.status });
  }

  // 2xx but not JSON usually means the request didn't reach the API at all
  // (e.g. it hit the SPA fallback and got index.html back).
  if (!isJson) {
    throw new Error("Unexpected response from the server. Please refresh and try again.");
  }

  notifyWrite(path, options.method);
  return json;
}

// SSE stream URL for live notifications (EventSource can't set headers,
// so the JWT rides as a query parameter — verified server-side).
export const notificationsStreamUrl = () =>
  `${BASE_URL}/notifications/stream?token=${encodeURIComponent(localStorage.getItem(TOKEN_KEY) ?? '')}`;

const get    = (path, params) => {
  // Drop absent params: URLSearchParams would serialise them as the *string*
  // "undefined", which the API then treats as a real filter value (a search for
  // the word "undefined" matches nothing).
  const entries = Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  const qs = entries.length ? `?${new URLSearchParams(entries)}` : '';
  return request(`${path}${qs}`);
};
const post   = (path, body)   => request(path, { method: 'POST',   body: JSON.stringify(body) });
// Multipart upload: one file in "file" plus plain string fields.
const upload = (path, file, fields = {}) => {
  const form = new FormData();
  form.append('file', file);
  for (const [k, v] of Object.entries(fields)) if (v != null) form.append(k, v);
  return request(path, { method: 'POST', body: form, headers: {} });
};
const put    = (path, body)   => request(path, { method: 'PUT',    body: JSON.stringify(body) });
const patch  = (path, body)   => request(path, { method: 'PATCH',  body: JSON.stringify(body) });
const del    = (path)         => request(path, { method: 'DELETE' });

async function postEventStream(path, body, onEvent) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers[['Auth', 'orization'].join('')] = ['Bea', 'rer'].join('') + ' ' + token;

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    if (response.status === 401) {
      clearToken();
      localStorage.removeItem('user');
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    const { json, isJson } = await readBody(response);
    throw new Error((isJson && (json?.message ?? json?.error)) || friendlyError(response.status));
  }
  if (!response.body) throw new Error('The server did not provide a workflow event stream.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result = null;
  const dispatch = (block) => {
    const data = block.split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    if (!data) return;
    const event = JSON.parse(data);
    onEvent?.(event);
    if (event.type === 'error' || event.type === 'failed') {
      throw new Error(event.message || 'ExecAI could not complete this run.');
    }
    if (event.type === 'completed') result = event.result;
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';
    for (const block of blocks) dispatch(block);
    if (done) break;
  }
  if (buffer.trim()) dispatch(buffer);
  if (!result) throw new Error("ExecAI's workflow stream ended without a final result.");
  return result;
}

/**
 * Stream a file response straight into a browser download.
 * Binary bodies (PDF, CSV, XLSX) can't go through the JSON request helper, so
 * this is the one place that handles them — with the auth header attached and
 * the server's own filename honoured when it sends one.
 */
async function downloadFile(path, fallbackName) {
  const token = getToken();
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message || friendlyError(res.status));
  const blob = await res.blob();
  const filename = /filename="?([^"]+)"?/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  return { filename, size: blob.size };
}

// ── Auth ──────────────────────────────────────────────────────────────────
/** "Stay in the loop" on the website. */
export const newsletter = {
  subscribe: (email) => post('/public/newsletter', { email }),
};

export const auth = {
  login:          (credentials) => post('/auth/login', credentials),
  // Enterprise sign-up is two steps: signup() emails a code (nothing is created
  // yet); verifySignup() checks it and creates the enterprise + admin session.
  signup:         (data)        => post('/auth/signup', data),
  verifySignup:   (email, code) => post('/auth/signup/verify', { email, code }),
  resendSignupCode: (email)     => post('/auth/signup/resend', { email }),
  // Cross-domain sign-in: the website asks for a one-time code; the workspace
  // domain redeems it for its own session.
  handoff:        ()            => post('/auth/handoff', {}),
  redeemHandoff:  (code)        => post('/auth/handoff/redeem', { code }),
  // { show } — true once ever, for the person who created the enterprise.
  claimIntro:     ()            => post('/auth/intro/claim', {}),
  employeeSignup: (data)        => post('/auth/employee-signup', data),   // employee joins existing enterprise
  logout:         ()            => post('/auth/logout'),
  // Emails a reset link and the employee ID. The answer is the same whether or
  // not the address has an account.
  forgotPassword: (email)       => post('/auth/forgot-password', { email }),
  resetPassword:  (token, password) => post('/auth/reset-password', { token, password }),
  me:             ()            => get('/auth/me'),
  refresh:        ()            => post('/auth/refresh'),
};

// ── Enterprise / Admin ────────────────────────────────────────────────────
export const enterprise = {
  organization: {
    get:    ()      => get('/users/admin/organization'),
    update: (data)  => put('/users/admin/organization', data),
  },
  // Per-tenant configuration. `settings` is the general store; `branding` is the
  // resolved view any signed-in user may read, already narrowed by plan.
  settings: {
    get:    ()      => get('/organization/settings'),
    update: (data)  => put('/organization/settings', data),
  },
  // Where and what this customer is — the two axes of the regional price book.
  // `setSegment` exists for completeness but the API restricts it to
  // system_admin: a tenant able to set its own segment would discount itself.
  market: {
    get:        ()   => get('/organization/market'),
    setCountry: (c)  => put('/organization/market/country', { country: c }),
    setSegment: (s)  => put('/organization/market/segment', { segment: s }),
  },
  branding: {
    get:    ()      => get('/organization/branding'),
    uploadLogo: (file) => {
      const form = new FormData();
      form.append('image', file);
      return request('/organization/branding/logo', { method: 'POST', body: form, headers: {} });
    },
  },
  // Deleting the organization. Nothing here destroys data — `request` only
  // schedules it, and the purge runs from the server's own timer.
  deletion: {
    status:  ()      => get('/organization/deletion'),
    preview: ()      => get('/organization/deletion/preview'),
    request: (data)  => post('/organization/deletion', data),
    cancel:  ()      => del('/organization/deletion'),
    download: ()     => downloadFile('/organization/deletion/export', 'organization-export.json'),
  },
  workspace: {
    stats:    ()           => get('/users/admin/workspace/stats'),
    sessions: ()           => get('/users/admin/workspace/sessions'),
    audit:    (params)     => get('/users/admin/workspace/audit', params),
  },
  users: {
    list:         ()           => get('/users/admin/users'),
    get:          (id)         => get(`/users/admin/users/${id}`),
    invite:       (data)       => post('/users/admin/invite', data),
    update:       (id, data)   => put(`/users/admin/users/${id}`, data),
    delete:       (id)         => del(`/users/admin/users/${id}`),
    toggleStatus: (id)         => post(`/users/admin/users/${id}/toggle-status`),
    resetMfa:     (id)         => post(`/users/admin/users/${id}/reset-mfa`),
    sendAccess:   (id)         => post(`/users/admin/users/${id}/send-access`),
  },
  roles: {
    list: () => get('/users/admin/roles'),
  },
};

// ── CRM ───────────────────────────────────────────────────────────────────
export const crm = {
  customers: {
    list:   (params) => get('/crm/customers', params),
    get:    (id)     => get(`/crm/customers/${id}`),
    create: (data)   => post('/crm/customers', data),
    update: (id, d)  => put(`/crm/customers/${id}`, d),
    delete: (id)     => del(`/crm/customers/${id}`),
  },
  deals: {
    list:           (params) => get('/crm/deals', params),
    get:            (id)     => get(`/crm/deals/${id}`),
    create:         (data)   => post('/crm/deals', data),
    update:         (id, d)  => put(`/crm/deals/${id}`, d),
    delete:         (id)     => del(`/crm/deals/${id}`),
    timeline:       (id)     => get(`/crm/deals/${id}/timeline`),
    tasks:          (id)     => get(`/crm/deals/${id}/tasks`),
    createTask:     (id, d)  => post(`/crm/deals/${id}/tasks`, d),
    updateTask:     (dealId, taskId, d) => put(`/crm/deals/${dealId}/tasks/${taskId}`, d),
    auditTrail:     (id)     => get(`/crm/deals/${id}/audit`),
  },
  leads: {
    list:     (params) => get('/crm/leads', params),
    get:      (id)     => get(`/crm/leads/${id}`),
    create:   (data)   => post('/crm/leads', data),
    update:   (id, d)  => put(`/crm/leads/${id}`, d),
    convert:  (id)     => post(`/crm/leads/${id}/convert`, {}),
    activity: (params) => get('/crm/leads/activity', params),
    scoring:  ()       => get('/crm/leads/scoring'),
  },
  tasks: {
    list:   (params) => get('/crm/tasks', params),
    create: (data)   => post('/crm/tasks', data),
    update: (id, d)  => put(`/crm/tasks/${id}`, d),
    complete:(id)    => post(`/crm/tasks/${id}/complete`),
    delete: (id)     => del(`/crm/tasks/${id}`),
  },
  sequences: {
    list:   ()     => get('/crm/sequences'),
    create: (data) => post('/crm/sequences', data),
    update: (id, d) => put(`/crm/sequences/${id}`, d),
    delete: (id)   => del(`/crm/sequences/${id}`),
    enroll: (id, opportunityId) => post(`/crm/sequences/${id}/enroll`, { opportunityId }),
  },
  forecast: {
    summary:    () => get('/crm/forecast/summary'),
    byRep:      () => get('/crm/forecast/by-rep'),
    categories: () => get('/crm/forecast/categories'),
    targets:    () => get('/crm/forecast/targets'),
    setTargets: (data) => put('/crm/forecast/targets', data),
  },
  pipeline: {
    summary: (params) => get('/crm/pipeline/summary', params),
    owners:  ()       => get('/crm/pipeline/owners'),
  },
  ai: {
    chat:      (body) => post('/crm/ai/chat', body),
    summaries: (body) => post('/crm/ai/summaries', body),
    action:    (body) => post('/crm/ai/action', body),
  },
  accounts: {
    list:     (params) => get('/crm/accounts', params),
    get:      (id)     => get(`/crm/accounts/${id}`),
    deals:    (id)     => get(`/crm/accounts/${id}/deals`),
    timeline: (id)     => get(`/crm/accounts/${id}/timeline`),
    addNote:  (id, d)  => post(`/crm/accounts/${id}/notes`, d),
  },
  resolutions: {
    list: ()           => get('/crm/resolutions'),
    vote: (id, vote)   => post(`/crm/resolutions/${id}/vote`, { vote }),
    create: (data)     => post('/crm/resolutions', data),
    delete: (id)       => del(`/crm/resolutions/${id}`),
  },
  analytics: {
    summary:  ()       => get('/crm/analytics/summary'),
    funnel:   ()       => get('/crm/analytics/funnel'),
    velocity: ()       => get('/crm/analytics/velocity'),
    winLoss:  ()       => get('/crm/analytics/win-loss'),
  },
  opportunities: {
    summary: ()        => get('/crm/opportunities/summary'),
    list:    (params)  => get('/crm/opportunities', params),
    create:  (data)    => post('/crm/opportunities', data),
  },
  renewals: {
    list:    (params)  => get('/crm/renewals', params),
    summary: ()        => get('/crm/renewals/summary'),
  },
  cases: {
    list:    (params)  => get('/crm/cases', params),
    get:     (id)      => get(`/crm/cases/${id}`),
    update:  (id, d)   => put(`/crm/cases/${id}`, d),
    addNote: (id, d)   => post(`/crm/cases/${id}/notes`, d),
    approve: (id)      => post(`/crm/cases/${id}/approve`),
    lock:    (id)      => post(`/crm/cases/${id}/lock`),
    unlock:  (id)      => post(`/crm/cases/${id}/unlock`),
  },
  playbooks: {
    list:   ()         => get('/crm/playbooks'),
    get:    (id)       => get(`/crm/playbooks/${id}`),
    run:    (id, opportunityId) => post(`/crm/playbooks/${id}/run`, opportunityId ? { opportunityId } : {}),
    create: (data)     => post('/crm/playbooks', data),
    update: (id, d)    => put(`/crm/playbooks/${id}`, d),
    delete: (id)       => del(`/crm/playbooks/${id}`),
  },
  partners: {
    list:    ()        => get('/crm/partners'),
    get:     (id)      => get(`/crm/partners/${id}`),
  },
  meetings: {
    list:    (params)  => get('/crm/meetings', params),
    create:  (data)    => post('/crm/meetings', data),
    update:  (id, d)   => put(`/crm/meetings/${id}`, d),
  },
  reps: {
    list:    (params)  => get('/crm/reps', params),
    summary: ()        => get('/crm/reps/summary'),
  },
  integrations: {
    list:       ()     => get('/crm/integrations'),
    timeline:   (params) => get('/crm/integrations/timeline', params),
    leadSources:()     => get('/crm/integrations/lead-sources'),
    syncHealth: ()     => get('/crm/integrations/sync-health'),
    sync:       ()     => post('/crm/integrations/sync'),
  },
  database: {
    records: (params)  => get('/crm/database/records', params),
    usage:   ()        => get('/crm/database/usage'),
    auditTrail: (params) => get('/crm/database/audit', params),
  },
  teams: {
    list:   ()         => get('/crm/teams'),
  },


  // Industry modules (additive vertical layer)
  industry: {
    get:      ()               => get('/crm/industry'),
    catalog:  ()               => get('/crm/industry/catalog'),
    set:      (industry)       => put('/crm/industry', { industry }),
    records:  (objectType, params) => get(`/crm/industry/records/${objectType}`, params),
    create:   (objectType, data)   => post(`/crm/industry/records/${objectType}`, data),
    stats:    (objectType)     => get(`/crm/industry/stats/${objectType}`),
    update:   (id, data)       => patch(`/crm/industry/records/${id}`, data),
    remove:   (id)             => del(`/crm/industry/records/${id}`),
  },

};

// ── Marketing ─────────────────────────────────────────────────────────────
export const marketing = {
  social: {
    platforms: ()               => get('/marketing/social/platforms'),
    accounts:  ()               => get('/marketing/social/accounts'),
    addAccount:    (data)       => post('/marketing/social/accounts', data),
    updateAccount: (id, data)   => patch(`/marketing/social/accounts/${id}`, data),
    removeAccount: (id)         => del(`/marketing/social/accounts/${id}`),
    posts:     (params)         => get('/marketing/social/posts', params),
    post:      (id)             => get(`/marketing/social/posts/${id}`),
    createPost:(data)           => post('/marketing/social/posts', data),
    updatePost:(id, data)       => patch(`/marketing/social/posts/${id}`, data),
    deletePost:(id)             => del(`/marketing/social/posts/${id}`),
    markPosted:(id, platform, url) => post(`/marketing/social/posts/${id}/posted`, { platform, url }),
    saveMetrics:(id, metrics)   => put(`/marketing/social/posts/${id}/metrics`, { metrics }),
    improve:   (data)           => post('/marketing/social/improve', data),
    hashtags:  (topic)          => post('/marketing/social/hashtags', { topic }),
    analytics: ()               => get('/marketing/social/analytics'),
    growth:    ()               => get('/marketing/social/growth'),
    // Comments, messages and reviews someone logged so they get an answer.
    engagements:    (params)    => get('/marketing/social/engagements', params),
    engagementStats:()          => get('/marketing/social/engagements/stats'),
    addEngagement:  (data)      => post('/marketing/social/engagements', data),
    reply:          (id, text)  => post(`/marketing/social/engagements/${id}/reply`, { text }),
    archive:        (id)        => post(`/marketing/social/engagements/${id}/archive`),
    restore:        (id)        => post(`/marketing/social/engagements/${id}/restore`),
    draftReply:     (id)        => post(`/marketing/social/engagements/${id}/draft`),
  },
  // All campaigns with their results. Email ones are made in Email Studio.
  campaigns: {
    list:    (params) => get('/marketing/campaigns', params),
    create:  (data)   => post('/marketing/campaigns', data),
    update:  (id, d)  => put(`/marketing/campaigns/${id}`, d),
    delete:  (id)     => del(`/marketing/campaigns/${id}`),
    summary: ()       => get('/marketing/campaigns/summary'),
  },
  attribution: {
    summary:  ()       => get('/marketing/attribution/summary'),
    models:   ()       => get('/marketing/attribution/models'),
    ltvCac:   ()       => get('/marketing/attribution/ltv-cac'),
  },
  // Email Studio engine (real sending through the marketing provider).
  email: {
    settings:       ()          => get('/marketing/email/settings'),
    saveSettings:   (data)      => put('/marketing/email/settings', data),
    domains:        ()          => get('/marketing/email/domains'),
    addDomain:      (domain)    => post('/marketing/email/domains', { domain }),
    checkDomain:    (id)        => post(`/marketing/email/domains/${id}/check`, {}),
    removeDomain:   (id)        => del(`/marketing/email/domains/${id}`),
    campaigns:      ()          => get('/marketing/email/campaigns'),
    campaign:       (id)        => get(`/marketing/email/campaigns/${id}`),
    create:         (data)      => post('/marketing/email/campaigns', data),
    update:         (id, data)  => put(`/marketing/email/campaigns/${id}`, data),
    remove:         (id)        => del(`/marketing/email/campaigns/${id}`),
    duplicate:      (id)        => post(`/marketing/email/campaigns/${id}/duplicate`, {}),
    readiness:      (id)        => get(`/marketing/email/campaigns/${id}/readiness`),
    stats:          (id)        => get(`/marketing/email/campaigns/${id}/stats`),
    deliveries:     (id, p)     => get(`/marketing/email/campaigns/${id}/deliveries`, p),
    test:           (id, to)    => post(`/marketing/email/campaigns/${id}/test`, to ? { to } : {}),
    schedule:       (id, at)    => post(`/marketing/email/campaigns/${id}/schedule`, { at }),
    unschedule:     (id)        => post(`/marketing/email/campaigns/${id}/unschedule`, {}),
    send:           (id)        => post(`/marketing/email/campaigns/${id}/send`, {}),
    pause:          (id)        => post(`/marketing/email/campaigns/${id}/pause`, {}),
    resume:         (id)        => post(`/marketing/email/campaigns/${id}/resume`, {}),
    activate:       (id)        => post(`/marketing/email/campaigns/${id}/activate`, {}),
    cancel:         (id)        => post(`/marketing/email/campaigns/${id}/cancel`, {}),
  },
  consent: {
    summary:   ()               => get('/marketing/consent/summary'),
    set:       (contactId, d)   => put(`/marketing/consent/contacts/${contactId}`, d),
    import:    (data)           => post('/marketing/consent/import', data),
    suppress:  (email, detail)  => post('/marketing/consent/suppressions', { email, detail }),
  },
  audiences: {
    list:            (params) => get('/marketing/audiences', params),
    create:          (data)   => post('/marketing/audiences', data),
    delete:          (id)     => del(`/marketing/audiences/${id}`),
    setDefinition:   (id, d)  => put(`/marketing/audiences/${id}/definition`, d),
    preview:         (id)     => get(`/marketing/audiences/${id}/preview`),
    members:         (id)     => get(`/marketing/audiences/${id}/members`),
    addMembers:      (id, ids)=> post(`/marketing/audiences/${id}/members`, { contactIds: ids }),
    removeMember:    (id, contactId) => del(`/marketing/audiences/${id}/members/${contactId}`),
    activation:      ()       => get('/marketing/audiences/activation'),
    exportCsv:       (id)     => downloadFile(`/marketing/audiences/${id}/export`, 'audience.csv'),
  },
  analytics: {
    summary:     ()       => get('/marketing/analytics/summary'),
    trend:       ()       => get('/marketing/analytics/trend'),
    channelPerf: ()       => get('/marketing/analytics/channel-performance'),
  },
  experiments: {
    list:   (params) => get('/marketing/experiments', params),
    create: (data)   => post('/marketing/experiments', data),
    update: (id, d)  => put(`/marketing/experiments/${id}`, d),
    delete: (id)     => del(`/marketing/experiments/${id}`),
    start:  (id)     => post(`/marketing/experiments/${id}/start`),
    pause:  (id)     => post(`/marketing/experiments/${id}/pause`),
    finish: (id)     => post(`/marketing/experiments/${id}/finish`),
  },
  // Everyone in the CRM with their engagement score and the reasons for it.
  people: {
    list:    () => get('/marketing/people'),
    signals: () => get('/marketing/people/signals'),
  },
  profiles: {
    search: (params) => get('/marketing/profiles/search', params),
    get:    (id)     => get(`/marketing/profiles/${id}`),
  },
  content: {
    assets: {
      list:    (params)       => get('/marketing/content/assets', params),
      summary: ()             => get('/marketing/content/assets/summary'),
      get:     (id)           => get(`/marketing/content/assets/${id}`),
      // upload(file, { name, tags, altText }) — multipart; the server checks the file's bytes.
      upload:  (file, fields = {}) => upload('/marketing/content/assets', file, fields),
      newVersion: (id, file, note) => upload(`/marketing/content/assets/${id}/versions`, file, note ? { note } : {}),
      update:  (id, data)     => put(`/marketing/content/assets/${id}`, data),
      approve: (id)           => post(`/marketing/content/assets/${id}/approve`, {}),
      unapprove: (id)         => post(`/marketing/content/assets/${id}/unapprove`, {}),
      archive: (id)           => post(`/marketing/content/assets/${id}/archive`, {}),
      restore: (id)           => post(`/marketing/content/assets/${id}/restore`, {}),
      delete:  (id)           => del(`/marketing/content/assets/${id}`),
    },
  },
  streams: {
    list:      ()          => get('/marketing/streams'),
    overview:  ()          => get('/marketing/streams/overview'),
    customEvents: ()       => get('/marketing/streams/custom-events'),
    get:       (id)        => get(`/marketing/streams/${id}`),
    create:    (data)      => post('/marketing/streams', data),
    update:    (id, data)  => put(`/marketing/streams/${id}`, data),
    remove:    (id)        => del(`/marketing/streams/${id}`),
    rotateKey: (id)        => post(`/marketing/streams/${id}/rotate-key`, {}),
    runs:      (id)        => get(`/marketing/streams/${id}/runs`),
    recent:    (id)        => get(`/marketing/streams/${id}/recent`),
    previewCsv: (file)     => upload('/marketing/streams/csv/preview', file),
    // importCsv(id, file, { mapping, consentEvidence?, attested? })
    importCsv: (id, file, { mapping, consentEvidence, attested } = {}) =>
      upload(`/marketing/streams/${id}/import`, file, { mapping: JSON.stringify(mapping ?? {}), ...(consentEvidence ? { consentEvidence, attested: attested ? '1' : '0' } : {}) }),
  },
  commerce: {
    orders:    () => get('/marketing/commerce/orders'),
    metrics:   () => get('/marketing/commerce/metrics'),
    audiences: () => get('/marketing/commerce/audiences'),
  },
  // Banners and popups on the organization's own website.
  web: {
    list:    ()       => get('/marketing/personalization'),
    metrics: ()       => get('/marketing/personalization/metrics'),
    snippet: ()       => get('/marketing/personalization/snippet'),
    create:  (data)   => post('/marketing/personalization', data),
    update:  (id, d)  => put(`/marketing/personalization/${id}`, d),
    start:   (id)     => post(`/marketing/personalization/${id}/start`),
    pause:   (id)     => post(`/marketing/personalization/${id}/pause`),
    delete:  (id)     => del(`/marketing/personalization/${id}`),
  },
  cdp: {
    metrics:  () => get('/marketing/cdp/metrics'),
  },
  journeys: {
    catalog:     ()            => get('/marketing/journeys/catalog'),
    pickers:     ()            => get('/marketing/journeys/pickers'),
    contacts:    (q)           => get('/marketing/journeys/contacts', { q }),
    list:        (kind)        => get('/marketing/journeys', kind ? { kind } : undefined),
    get:         (id)          => get(`/marketing/journeys/${id}`),
    create:      (data)        => post('/marketing/journeys', data),
    update:      (id, data)    => put(`/marketing/journeys/${id}`, data),
    remove:      (id)          => del(`/marketing/journeys/${id}`),
    check:       (id)          => get(`/marketing/journeys/${id}/check`),
    simulate:    (id, data)    => post(`/marketing/journeys/${id}/simulate`, data),
    duplicate:   (id)          => post(`/marketing/journeys/${id}/duplicate`, {}),
    stats:       (id)          => get(`/marketing/journeys/${id}/stats`),
    enrollments: (id, p)       => get(`/marketing/journeys/${id}/enrollments`, p),
    history:     (id, eid)     => get(`/marketing/journeys/${id}/enrollments/${eid}/history`),
    publish:     (id, note)    => post(`/marketing/journeys/${id}/publish`, note ? { note } : {}),
    pause:       (id)          => post(`/marketing/journeys/${id}/pause`, {}),
    resume:      (id)          => post(`/marketing/journeys/${id}/resume`, {}),
    archive:     (id)          => post(`/marketing/journeys/${id}/archive`, {}),
    enroll:      (id, contactIds) => post(`/marketing/journeys/${id}/enroll`, { contactIds }),
    removeEnrollment: (id, eid) => del(`/marketing/journeys/${id}/enrollments/${eid}`),
  },
  ai: {
    generate: (body) => post('/marketing/ai/generate', body),
  },
};

// ── Network ───────────────────────────────────────────────────────────────
export const network = {
  // Small-office layer: scale profile + internet/WAN connections
  profile:  {
    get: ()          => get('/network/profile'),
    set: (profile)   => put('/network/profile', { profile }),
  },
  connectivity: {
    summary: ()      => get('/network/connectivity/summary'),
  },
  connections: {
    list:   ()       => get('/network/connections'),
    create: (data)   => post('/network/connections', data),
    update: (id, d)  => patch(`/network/connections/${id}`, d),
    remove: (id)     => del(`/network/connections/${id}`),
  },
  devices: {
    list:   (params) => get('/network/devices', params),
    get:    (id)     => get(`/network/devices/${id}`),
    update: (id, d)  => put(`/network/devices/${id}`, d),
  },
  alerts: {
    list:         (params) => get('/network/alerts', params),
    acknowledge:  (id)     => post(`/network/alerts/${id}/acknowledge`),
    resolve:      (id)     => post(`/network/alerts/${id}/resolve`),
  },
  traffic: {
    overview:    () => get('/network/traffic/overview'),
    topTalkers:  () => get('/network/traffic/top-talkers'),
    protocols: (params) => get('/network/traffic/protocols', params),
    conversations: (params) => get('/network/traffic/conversations', params),
    anomalies:   () => get('/network/traffic/anomalies'),
  },
  topology: {
    regions: () => get('/network/topology/regions'),
    nodes:   () => get('/network/topology/nodes'),
    links:   () => get('/network/topology/links'),
    // Nodes + real links + layout in one call.
    map:     () => get('/network/topology/map'),
  },
  incidents: {
    list:     (params) => get('/network/incidents', params),
    get:      (id)     => get(`/network/incidents/${id}`),
    create:   (data)   => post('/network/incidents', data),
    update:   (id, d)  => put(`/network/incidents/${id}`, d),
    timeline: (id)     => get(`/network/incidents/${id}/timeline`),
    resolve:  (id)     => post(`/network/incidents/${id}/resolve`),
    escalate: (id)     => post(`/network/incidents/${id}/escalate`),
  },
  serviceHealth: {
    list:    ()        => get('/network/service-health'),
    create:  (data)     => post('/network/service-health', data),
    update:  (id, data) => put(`/network/service-health/${id}`, data),
    delete:  (id)       => del(`/network/service-health/${id}`),
  },
  capacity: {
    links:   ()        => get('/network/capacity/links'),
    summary: ()        => get('/network/capacity/summary'),
  },
  automation: {
    jobs:      (params) => get('/network/automation/jobs', params),
    templates: ()       => get('/network/automation/templates'),
    run:       (id)     => post(`/network/automation/jobs/${id}/run`),
    create:    (data)   => post('/network/automation/jobs', data),
    remove:    (id)     => del(`/network/automation/jobs/${id}`),
  },
  changes: {
    list:    (params) => get('/network/changes', params),
    get:     (id)     => get(`/network/changes/${id}`),
    create:  (data)   => post('/network/changes', data),
    approve: (id)     => post(`/network/changes/${id}/approve`),
    reject:  (id)     => post(`/network/changes/${id}/reject`),
  },
  docs: {
    list: ()   => get('/network/docs'),
    create: (data)     => post('/network/docs', data),
    update: (id, data) => put(`/network/docs/${id}`, data),
    delete: (id)       => del(`/network/docs/${id}`),
  },
  policies: {
    list:  ()   => get('/network/policies'),
  },
  // On-site collectors. create() returns { collector, token } — the token once.
  collectors: {
    list:   ()     => get('/network/collectors'),
    create: (data) => post('/network/collectors', data),
    revoke: (id)   => post(`/network/collectors/${id}/revoke`, {}),
  },
  monitoring: {
    sync: () => post('/network/monitoring/sync', {}),
  },
  // Device configuration backups (need "Manage network collection").
  configs: {
    versions: (deviceId) => get(`/network/devices/${deviceId}/configs`),
    get:      (id)       => get(`/network/configs/${id}`),
    diff:     (id)       => get(`/network/configs/${id}/diff`),
  },
  settings: {
    get:      ()     => get('/network/settings'),
    update:   (data) => put('/network/settings', data),
    profiles: {
      list:   ()     => get('/network/settings/profiles'),
      get:    (id)   => get(`/network/settings/profiles/${id}`),
      update: (id,d) => put(`/network/settings/profiles/${id}`, d),
    },
  },
  servers: {
    list:    (params) => get('/network/servers', params),
    get:     (id)     => get(`/network/servers/${id}`),
    metrics: ()       => get('/network/servers/metrics'),
    create:  (data)   => post('/network/servers', data),
    update:  (id, d)  => put(`/network/servers/${id}`, d),
    delete:  (id)     => del(`/network/servers/${id}`),
    restart: (id)     => post(`/network/servers/${id}/restart`),
    sync:    (id)     => post(`/network/servers/${id}/sync`),
  },
  monitor: {
    overview: () => get('/network/monitor/overview'),
    metrics:  () => get('/network/monitor/metrics'),
    events:   () => get('/network/monitor/events'),
  },
  restrictions: {
    list:   (params) => get('/network/restrictions', params),
    get:    (id)     => get(`/network/restrictions/${id}`),
    create: (data)   => post('/network/restrictions', data),
    update: (id, d)  => put(`/network/restrictions/${id}`, d),
    delete: (id)     => del(`/network/restrictions/${id}`),
    toggle: (id)     => post(`/network/restrictions/${id}/toggle`),
  },
  firewall: {
    rules:  {
      list:   (params) => get('/network/firewall/rules', params),
      get:    (id)     => get(`/network/firewall/rules/${id}`),
      create: (data)   => post('/network/firewall/rules', data),
      update: (id, d)  => put(`/network/firewall/rules/${id}`, d),
      delete: (id)     => del(`/network/firewall/rules/${id}`),
      toggle: (id)     => post(`/network/firewall/rules/${id}/toggle`),
    },
    zones: () => get('/network/firewall/zones'),
  },
  sync: () => post('/network/sync'),
};

// ── Notifications ─────────────────────────────────────────────────────────
export const notifications = {
  list:        (params) => get('/notifications', params),
  unreadCount: ()       => get('/notifications/unread-count'),
  markRead:    (id)     => post(`/notifications/${id}/read`),
  markAllRead: ()       => post('/notifications/read-all'),
};

// ── Messaging (in-app: direct messages + department channel) ───────────────
export const messaging = {
  conversations: ()              => get('/messaging/conversations'),
  directory:     ()              => get('/messaging/directory'),
  dmThread:      (userId)        => get(`/messaging/dm/${userId}`),
  sendDm:        (data)          => post('/messaging/dm', data),
  deptThread:    ()              => get('/messaging/dept'),
  sendDept:      (data)          => post('/messaging/dept', data),
};

// ── Email (Resend) ─────────────────────────────────────────────────────────
export const email = {
  status: ()      => get('/email/status'),
  send:   (data)  => post('/email/send', data),
  logs:   (params) => get('/email/logs', params),
};

// ── Executive Overview ────────────────────────────────────────────────────
export const overview = {
  dashboard:   ()     => get('/overview/dashboard'),
  departments: ()     => get('/overview/departments'),
  sendMessage: (data) => post('/overview/messages', data),
  emailReport: ()     => post('/overview/report/email', {}),
};

// ── Enterprise Single Sign-On (OIDC / SAML) + SCIM provisioning ────────────
export const sso = {
  // Public (pre-login)
  discover: (payload)  => post('/auth/sso/discover', payload),
  startUrl: (tenantId, redirectTo = '/overview') =>
    `${BASE_URL}/auth/sso/start?tenant=${encodeURIComponent(tenantId)}&redirectTo=${encodeURIComponent(redirectTo)}`,
  exchange: (code)     => post('/auth/sso/exchange', { code }),
  // Admin console
  config: {
    get:    ()     => get('/auth/sso/config'),
    save:   (data) => put('/auth/sso/config', data),
    remove: ()     => del('/auth/sso/config'),
    test:   ()     => post('/auth/sso/config/test', {}),
  },
  scimTokens: {
    list:   ()     => get('/auth/sso/scim/tokens'),
    create: (data) => post('/auth/sso/scim/tokens', data),
    revoke: (id)   => del(`/auth/sso/scim/tokens/${id}`),
  },
};

// ── Compliance & data governance (admin) ───────────────────────────────────
export const governance = {
  catalog: ()        => get('/governance/catalog'),
  subject: (email)   => get('/governance/subject', { email }),
  requests: (params) => get('/governance/requests', params),
  request:  (id)     => get(`/governance/requests/${id}`),
  export:   (email)  => post('/governance/export', { email }),
  erase:    (email, note) => post('/governance/erase', { email, note }),

  /** Download an export bundle as a JSON file. */
  download: async (id) => {
    const token = getToken();
    const res = await fetch(`${BASE_URL}/governance/requests/${id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message || friendlyError(res.status));
    const blob = await res.blob();
    const filename = /filename="?([^"]+)"?/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'data-export.json';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    return { filename };
  },

  retention: {
    list:    ()     => get('/governance/retention'),
    save:    (data) => put('/governance/retention', data),
    remove:  (id)   => del(`/governance/retention/${id}`),
    preview: ()     => get('/governance/retention/preview'),
    run:     ()     => post('/governance/retention/run'),
  },
  holds: {
    list:    ()     => get('/governance/holds'),
    place:   (data) => post('/governance/holds', data),
    release: (id)   => post(`/governance/holds/${id}/release`),
  },
};

// ── Workflow automation (admin, in the ExecAI workbench) + approvals (everyone)
export const workflows = {
  catalog: ()          => get('/workflows/catalog'),
  list:    ()          => get('/workflows'),
  get:     (id)        => get(`/workflows/${id}`),
  create:  (data)      => post('/workflows', data),
  update:  (id, data)  => put(`/workflows/${id}`, data),
  remove:  (id)        => del(`/workflows/${id}`),
  test:    (id, body)  => post(`/workflows/${id}/test`, body || {}),
  runs:    (params)    => get('/workflows/runs', params),
};

export const approvals = {
  list:         (params) => get('/approvals', params),
  pendingCount: ()       => get('/approvals/pending-count'),
  get:          (id)     => get(`/approvals/${id}`),
  create:       (data)   => post('/approvals', data),
  decide:       (id, d)  => post(`/approvals/${id}/decide`, d),
  cancel:       (id)     => post(`/approvals/${id}/cancel`),
};

// ── Reports (custom BI: build, save, export, schedule) ─────────────────────
export const reports = {
  datasets: ()          => get('/reports/datasets'),
  preview:  (body)      => post('/reports/preview', body),
  list:     ()          => get('/reports'),
  get:      (id)        => get(`/reports/${id}`),
  create:   (data)      => post('/reports', data),
  update:   (id, data)  => put(`/reports/${id}`, data),
  remove:   (id)        => del(`/reports/${id}`),
  run:      (id, over)  => post(`/reports/${id}/run`, over || {}),

  /**
   * Download an export. The API returns a binary body (not JSON), so this
   * bypasses the JSON request helper and streams it into a browser download.
   */
  download: async (body) => {
    const token = getToken();
    const res = await fetch(`${BASE_URL}/reports/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let message = friendlyError(res.status);
      try { message = (await res.json())?.message || message; } catch { /* binary/none */ }
      throw new Error(message);
    }
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const filename = /filename="?([^"]+)"?/.exec(disp)?.[1] || 'report';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { filename, size: blob.size };
  },

  schedules: {
    list:   ()         => get('/reports/schedules'),
    create: (data)     => post('/reports/schedules', data),
    update: (id, data) => put(`/reports/schedules/${id}`, data),
    remove: (id)       => del(`/reports/schedules/${id}`),
    runNow: (id)       => post(`/reports/schedules/${id}/run`),
  },
};

// ── Rewards (org-wide recognition: navigation, usage & performance) ─────────
export const rewards = {
  config:      ()       => get('/rewards/config'),
  leaderboard: (range)  => get('/rewards/leaderboard', range ? { range } : undefined),
  me:          ()       => get('/rewards/me'),
  user:        (id)     => get(`/rewards/user/${id}`),
  // Fire-and-forget navigation ping; never surface errors to the UI.
  track:       (path)   => post('/rewards/track', { path }).catch(() => {}),
};

// ── Documents, e-signature & contracts (CLM) ──────────────────────────────
export const documents = {
  catalog: ()        => get('/documents/catalog'),
  stats:   ()        => get('/documents/stats'),
  list:    (params)  => get('/documents', params),
  get:     (id)      => get(`/documents/${id}`),
  create:  (data)    => post('/documents', data),
  update:  (id, data) => put(`/documents/${id}`, data),
  archive: (id)      => post(`/documents/${id}/archive`),
  remove:  (id)      => del(`/documents/${id}`),

  /** Upload a new version of a document (multipart). */
  addVersion: (id, file, notes) => {
    const form = new FormData();
    form.append('file', file);
    if (notes) form.append('notes', notes);
    return request(`/documents/${id}/versions`, { method: 'POST', body: form, headers: {} });
  },

  templates: {
    list:     (all)       => get('/documents/templates', all ? { all: 'true' } : undefined),
    get:      (id)        => get(`/documents/templates/${id}`),
    create:   (data)      => post('/documents/templates', data),
    update:   (id, data)  => put(`/documents/templates/${id}`, data),
    remove:   (id)        => del(`/documents/templates/${id}`),
    preview:  (id, values) => post(`/documents/templates/${id}/preview`, { values }),
    generate: (id, data)  => post(`/documents/templates/${id}/generate`, data),
  },

  signatures: {
    list:    (params)   => get('/documents/signatures', params),
    get:     (id)       => get(`/documents/signatures/${id}`),
    create:  (data)     => post('/documents/signatures', data),
    send:    (id, body) => post(`/documents/signatures/${id}/send`, body || {}),
    cancel:  (id, reason) => post(`/documents/signatures/${id}/cancel`, { reason }),
    certificate: (id)   => get(`/documents/signatures/${id}/certificate`),

    /** Download the completion certificate as a PDF. */
    certificatePdf: async (id) => {
      const token = getToken();
      const res = await fetch(`${BASE_URL}/documents/signatures/${id}/certificate.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message || friendlyError(res.status));
      const blob = await res.blob();
      const filename = /filename="?([^"]+)"?/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'certificate.pdf';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      return { filename };
    },
  },
};

export const contracts = {
  list:      (params)   => get('/contracts', params),
  portfolio: ()         => get('/contracts/portfolio'),
  get:       (id)       => get(`/contracts/${id}`),
  create:    (data)     => post('/contracts', data),
  update:    (id, data) => put(`/contracts/${id}`, data),
  remove:    (id)       => del(`/contracts/${id}`),
  setStatus: (id, status, note) => post(`/contracts/${id}/status`, { status, note }),
  addNote:   (id, note) => post(`/contracts/${id}/note`, { note }),
  approval:  (id, body) => post(`/contracts/${id}/approval`, body || {}),
  signature: (id, body) => post(`/contracts/${id}/signature`, body),
  renew:     (id, body) => post(`/contracts/${id}/renew`, body || {}),
};

// ── Public signing portal ─────────────────────────────────────────────────
// No session: the token in the URL is the entire credential, so these calls
// deliberately don't carry (or need) the Authorization header.
export const signing = {
  view:    (token)         => get(`/sign/${encodeURIComponent(token)}`),
  sign:    (token, body)   => post(`/sign/${encodeURIComponent(token)}/sign`, body),
  decline: (token, reason) => post(`/sign/${encodeURIComponent(token)}/decline`, { reason }),
};

// ── Global search ─────────────────────────────────────────────────────────
export const search = {
  catalog: ()               => get('/search/catalog'),
  query:   (q, params)      => get('/search', { q, ...(params || {}) }),
  suggest: (q, limit)       => get('/search/suggest', { q, limit }),
};

// ── Helpdesk & knowledge base (staff side) ────────────────────────────────
export const helpdesk = {
  stats: () => get('/helpdesk/stats'),
  tickets: {
    list:    (params)     => get('/helpdesk/tickets', params),
    get:     (id)         => get(`/helpdesk/tickets/${id}`),
    create:  (data)       => post('/helpdesk/tickets', data),
    update:  (id, data)   => put(`/helpdesk/tickets/${id}`, data),
    reply:   (id, data)   => post(`/helpdesk/tickets/${id}/messages`, data),
  },
  suggestArticles: (text) => post('/helpdesk/suggest-articles', { text }),
  kb: {
    stats:          ()          => get('/helpdesk/kb/stats'),
    categories:     (all)       => get('/helpdesk/kb/categories', all ? { all: 'true' } : undefined),
    createCategory: (data)      => post('/helpdesk/kb/categories', data),
    updateCategory: (id, data)  => put(`/helpdesk/kb/categories/${id}`, data),
    deleteCategory: (id)        => del(`/helpdesk/kb/categories/${id}`),
    articles:       (params)    => get('/helpdesk/kb/articles', params),
    article:        (id)        => get(`/helpdesk/kb/articles/${id}`),
    create:         (data)      => post('/helpdesk/kb/articles', data),
    update:         (id, data)  => put(`/helpdesk/kb/articles/${id}`, data),
    remove:         (id)        => del(`/helpdesk/kb/articles/${id}`),
  },
  portal: {
    info:      ()      => get('/helpdesk/portal'),
    issueLink: (email) => post('/helpdesk/portal/link', { email }),
  },
};

// ── Customer support portal (public — no employee session) ────────────────
// The organization slug comes from the URL, and the customer's own session
// token is passed explicitly: it belongs to a visitor, not to an ExecUI user,
// so it deliberately never touches the shared auth_token storage.
export const portal = {
  landing:     (slug)               => request(`/portal/${encodeURIComponent(slug)}`),
  help:        (slug)               => request(`/portal/${encodeURIComponent(slug)}/help`),
  helpSearch:  (slug, q)            => request(`/portal/${encodeURIComponent(slug)}/help/search?q=${encodeURIComponent(q)}`),
  article:     (slug, key)          => request(`/portal/${encodeURIComponent(slug)}/help/${encodeURIComponent(key)}`),
  suggest:     (slug, text)         => request(`/portal/${encodeURIComponent(slug)}/help/suggest`, { method: 'POST', body: JSON.stringify({ text }) }),
  feedback:    (slug, id, body)     => request(`/portal/${encodeURIComponent(slug)}/help/${encodeURIComponent(id)}/feedback`, { method: 'POST', body: JSON.stringify(body) }),

  requestLink: (slug, email)        => request(`/portal/${encodeURIComponent(slug)}/auth/request`, { method: 'POST', body: JSON.stringify({ email }) }),
  verifyLink:  (slug, token)        => request(`/portal/${encodeURIComponent(slug)}/auth/verify`, { method: 'POST', body: JSON.stringify({ token }) }),

  me:          (slug, session)      => request(`/portal/${encodeURIComponent(slug)}/auth/me`, { headers: { Authorization: `Bearer ${session}` } }),
  signOut:     (slug, session)      => request(`/portal/${encodeURIComponent(slug)}/auth/signout`, { method: 'POST', headers: { Authorization: `Bearer ${session}` } }),
  tickets:     (slug, session)      => request(`/portal/${encodeURIComponent(slug)}/tickets`, { headers: { Authorization: `Bearer ${session}` } }),
  ticket:      (slug, session, id)  => request(`/portal/${encodeURIComponent(slug)}/tickets/${id}`, { headers: { Authorization: `Bearer ${session}` } }),
  submit:      (slug, session, body) => request(`/portal/${encodeURIComponent(slug)}/tickets`, { method: 'POST', headers: { Authorization: `Bearer ${session}` }, body: JSON.stringify(body) }),
  reply:       (slug, session, id, body) => request(`/portal/${encodeURIComponent(slug)}/tickets/${id}/reply`, { method: 'POST', headers: { Authorization: `Bearer ${session}` }, body: JSON.stringify(body) }),
  rate:        (slug, session, id, body) => request(`/portal/${encodeURIComponent(slug)}/tickets/${id}/rate`, { method: 'POST', headers: { Authorization: `Bearer ${session}` }, body: JSON.stringify(body) }),
};

// ── HR / People Ops ───────────────────────────────────────────────────────
// `me.*` is self-service and always about the signed-in person — the user id
// comes from the token, never from the request.
export const hr = {
  catalog: () => get('/hr/catalog'),
  stats:   () => get('/hr/stats'),
  orgChart: () => get('/hr/org-chart'),

  me: {
    get:        ()      => get('/hr/me'),
    update:     (data)  => put('/hr/me', data),
    leave:      (year)  => get('/hr/me/leave', { year }),
    requestLeave: (data) => post('/hr/me/leave', data),
    cancelLeave: (id)   => post(`/hr/me/leave/${id}/cancel`),
    time:       (params) => get('/hr/me/time', params),
    logTime:    (data)  => post('/hr/me/time', data),
    updateTime: (id, data) => put(`/hr/me/time/${id}`, data),
    deleteTime: (id)    => del(`/hr/me/time/${id}`),
    submitTime: (data)  => post('/hr/me/time/submit', data),
    payslips:   ()      => get('/hr/me/payslips'),
    ytd:        (year)  => get('/hr/me/payslips/ytd', { year }),
    payslip:    (id)    => get(`/hr/me/payslips/${id}`),
    payslipPdf: (id)    => downloadFile(`/hr/me/payslips/${id}/pdf`, `payslip-${id.slice(0, 8)}.pdf`),
  },

  people: {
    list:   (params)      => get('/hr/people', params),
    get:    (userId)      => get(`/hr/people/${userId}`),
    save:   (userId, data) => put(`/hr/people/${userId}`, data),
    note:   (userId, note) => post(`/hr/people/${userId}/note`, { note }),
    reveal: (userId, field) => post(`/hr/people/${userId}/reveal`, { field }),
    compensation: {
      list:   (userId)      => get(`/hr/people/${userId}/compensation`),
      add:    (userId, data) => post(`/hr/people/${userId}/compensation`, data),
      update: (id, data)    => put(`/hr/compensation/${id}`, data),
      remove: (id)          => del(`/hr/compensation/${id}`),
    },
    components: (userId) => get(`/hr/people/${userId}/components`),
  },

  leave: {
    types:      (all)   => get('/hr/leave/types', all ? { all: 'true' } : undefined),
    createType: (data)  => post('/hr/leave/types', data),
    updateType: (id, data) => put(`/hr/leave/types/${id}`, data),
    deleteType: (id)    => del(`/hr/leave/types/${id}`),
    seedTypes:  ()      => post('/hr/leave/types/seed'),
    requests:   (params) => get('/hr/leave/requests', params),
    book:       (data)  => post('/hr/leave/requests', data),
    decide:     (id, data) => post(`/hr/leave/requests/${id}/decide`, data),
    balances:   (params) => get('/hr/leave/balances', params),
    adjust:     (data)  => post('/hr/leave/balances', data),
    rollover:   (data)  => post('/hr/leave/rollover', data || {}),
    calendar:   (params) => get('/hr/leave/calendar', params),
    team:       (params) => get('/hr/team/leave', params),
  },

  time: {
    list:    (params) => get('/hr/time', params),
    team:    (params) => get('/hr/team/time', params),
    log:     (data)   => post('/hr/time', data),
    decide:  (data)   => post('/hr/time/decide', data),
    reopen:  (id)     => post(`/hr/time/${id}/reopen`),
  },
};

export const payroll = {
  stats: () => get('/payroll/stats'),

  components: {
    list:     (all)      => get('/payroll/components', all ? { all: 'true' } : undefined),
    create:   (data)     => post('/payroll/components', data),
    update:   (id, data) => put(`/payroll/components/${id}`, data),
    remove:   (id)       => del(`/payroll/components/${id}`),
    assign:   (data)     => post('/payroll/components/assign', data),
    unassign: (id)       => del(`/payroll/components/assign/${id}`),
  },

  taxTables: {
    list:    ()       => get('/payroll/tax-tables'),
    save:    (data)   => put('/payroll/tax-tables', data),
    remove:  (id)     => del(`/payroll/tax-tables/${id}`),
    preview: (id, annualIncome) => post(`/payroll/tax-tables/${id}/preview`, { annualIncome }),
  },

  runs: {
    list:      (params)   => get('/payroll/runs', params),
    get:       (id)       => get(`/payroll/runs/${id}`),
    create:    (data)     => post('/payroll/runs', data),
    update:    (id, data) => put(`/payroll/runs/${id}`, data),
    remove:    (id)       => del(`/payroll/runs/${id}`),
    calculate: (id)       => post(`/payroll/runs/${id}/calculate`),
    approval:  (id, data) => post(`/payroll/runs/${id}/approval`, data || {}),
    setStatus: (id, status, extra) => post(`/payroll/runs/${id}/status`, { status, ...(extra || {}) }),
    bankFile:  (id)       => get(`/payroll/runs/${id}/bank-file`),
    downloadBankFile: (id) => downloadFile(`/payroll/runs/${id}/bank-file?download=true`, `payment-file-${id.slice(0, 8)}.csv`),
  },

  payslips: {
    get: (id)    => get(`/payroll/payslips/${id}`),
    pdf: (id)    => downloadFile(`/payroll/payslips/${id}/pdf`, `payslip-${id.slice(0, 8)}.pdf`),
  },
};

// ── Attachments (generic, cross-module files) ─────────────────────────────
export const attachments = {
  list:   (entityType, entityId) => get(`/attachments/${entityType}/${entityId}`),
  upload: (entityType, entityId, file) => {
    const form = new FormData();
    form.append('file', file);
    return request(`/attachments/${entityType}/${entityId}`, {
      method: 'POST',
      body: form,
      headers: {},           // let the browser set the multipart boundary
    });
  },
  remove: (id) => del(`/attachments/${id}`),
};

// ── Account ───────────────────────────────────────────────────────────────
// ── Connected accounts (Google / Microsoft) ───────────────────────────────
export const connections = {
  list:   ()                    => get('/connections'),
  // Returns { url } — the browser is sent to the provider to sign in.
  start:  (provider, purpose)   => post(`/connections/oauth/${provider}/start`, { purpose }),
  update: (id, data)            => patch(`/connections/${id}`, data),
  remove: (id)                  => del(`/connections/${id}`),
  sync:   (id)                  => post(`/connections/${id}/sync`, {}),
  // start(provider, purpose, features) — e.g. features ["files"] adds Drive/OneDrive search.
  startWith: (provider, purpose, features) => post(`/connections/oauth/${provider}/start`, { purpose, features }),
  // Slack / Teams channel routing (admins).
  chat: {
    get:          ()          => get('/connections/chat'),
    slackChannels: ()         => get('/connections/chat/slack/channels'),
    addRoute:     (data)      => post('/connections/chat/routes', data),
    toggleRoute:  (id, enabled) => patch(`/connections/chat/routes/${id}`, { enabled }),
    removeRoute:  (id)        => del(`/connections/chat/routes/${id}`),
    testRoute:    (id)        => post(`/connections/chat/routes/${id}/test`, {}),
  },
  files: {
    search: (q)    => get('/connections/files/search', { q }),
    attach: (data) => post('/connections/files/attach', data),
  },
  zoom: {
    createMeeting: (followUpId) => post(`/connections/zoom/meetings`, { followUpId }),
  },
};

export const account = {
  profile: {
    get:    ()     => get('/account/profile'),
    update: (data) => put('/account/profile', data),
    avatar: (file) => {
      const form = new FormData();
      form.append('avatar', file);
      return request('/account/profile/avatar', {
        method: 'POST',
        body: form,
        headers: {},           // let browser set multipart boundary
      });
    },
    removeAvatar: () => request('/account/profile/avatar', { method: 'DELETE' }),
  },
  security: {
    get:            ()     => get('/account/security'),
    changePassword: (data) => post('/account/security/password', data),
    mfa:            {
      enable:  ()     => post('/account/security/mfa/enable'),
      disable: (code) => post('/account/security/mfa/disable', { code }),
      verify:  (data) => post('/account/security/mfa/verify', data),
      recoveryCodes: (code) => post('/account/security/mfa/recovery-codes', { code }),
    },
    sessions: {
      list:   ()   => get('/account/security/sessions'),
      revoke: (id) => del(`/account/security/sessions/${id}`),
    },
  },
  // Outbound integration secret store (ExecUI -> external services)
  integrations: {
    list:   ()        => get('/integrations'),
    create: (data)    => post('/integrations', data),
    update: (id, data) => patch(`/integrations/${id}`, data),
    delete: (id)      => del(`/integrations/${id}`),
    test:   (id)      => post(`/integrations/${id}/test`),
  },
  notifications: {
    preferences:       ()     => get('/account/notifications/preferences'),
    updatePreferences: (data) => put('/account/notifications/preferences', data),
  },
  team: {
    list:   ()         => get('/account/team/members'),
    invite: (data)     => post('/account/team/invite', data),
    update: (id, data) => put(`/account/team/members/${id}`, data),
    remove: (id)       => del(`/account/team/members/${id}`),
    roles:  ()         => get('/account/team/roles'),
    // Roles & permissions — admin-only on the server; employees get 403.
    access: {
      get:        ()                => get('/account/team/access'),
      createRole: (name)            => post('/account/team/access/roles', { name }),
      grant:      (roleId, key)     => put(`/account/team/access/roles/${roleId}/permissions/${encodeURIComponent(key)}`),
      revoke:     (roleId, key)     => del(`/account/team/access/roles/${roleId}/permissions/${encodeURIComponent(key)}`),
      assign:     (userId, roleId)  => put(`/account/team/access/members/${userId}/role`, { roleId }),
    },
  },
  billing: {
    get:             ()          => get('/account/billing'),
    plans:           ()          => get('/account/billing/plans'),
    select:          (data)      => post('/account/billing/select', data),
    invoices:        ()          => get('/account/billing/invoices'),
    invoicePdf:      (id)        => get(`/account/billing/invoices/${encodeURIComponent(id)}/pdf`),
    refundRequests:  ()          => get('/account/billing/refund-requests'),
    submitRefundRequest: (data)  => post('/account/billing/refund-requests', data),
    updateRefundRequest: (id, data) => patch(`/account/billing/refund-requests/${encodeURIComponent(id)}`, data),
    portal:          (data)      => post('/account/billing/portal', data),
    cancel:          (data)      => post('/account/billing/cancel', data),
    pause:           (paused)    => post('/account/billing/pause', { paused }),
    adminMetrics:    ()          => get('/account/billing/admin-metrics'),
  },
  auditLogs: {
    list: (params) => get('/account/audit-logs', params),
    exportCsv: () => downloadFile('/account/audit-logs/export', 'audit-log.csv'),
  },
};

// ── SUL TECH's own infrastructure (staff only) ───────────────────────────────
export const infrastructure = {
  get: () => get('/platform/infrastructure'),
  act: (action) => post(`/platform/infrastructure/actions/${action}`, { confirm: true }),
};

// ── Services ──────────────────────────────────────────────────────────────────
// ExecAI governance: what it may do for me, its execution ledger, and the
// organization's policy and kill switch (administrators).
export const execai = {
  actions:    ()       => get('/execai/actions'),
  executions: (params) => get('/execai/executions', params),
  policy:     ()       => get('/execai/policy'),
  savePolicy: (data)   => put('/execai/policy', data),
  suspend:    (reason) => post('/execai/policy/suspend', { reason }),
  resume:     ()       => post('/execai/policy/resume', {}),
};

export const assistant = {
  chat: (data) => post('/assistant/chat', data),
  stream: (data, onEvent) => postEventStream('/assistant/chat/stream', data, onEvent),
  runs: (params) => get('/assistant/runs', params),
  run: (id) => get(`/assistant/runs/${encodeURIComponent(id)}`),
};

export const services = {
  dashboard: {
    stats: () => get('/services/dashboard/stats'),
  },
  financial: {
    transactions: {
      list:   ()     => get('/services/financial/transactions'),
      create: (data) => post('/services/financial/transactions', data),
      delete: (id)   => del(`/services/financial/transactions/${id}`),
    },
    taxPlans: {
      list:   ()     => get('/services/financial/tax-plans'),
      create: (data) => post('/services/financial/tax-plans', data),
      delete: (id)   => del(`/services/financial/tax-plans/${id}`),
    },
    investments: {
      list:   ()     => get('/services/financial/investments'),
      create: (data) => post('/services/financial/investments', data),
      delete: (id)   => del(`/services/financial/investments/${id}`),
    },
  },
  operations: {
    sops: {
      list:   ()         => get('/services/operations/sops'),
      create: (data)     => post('/services/operations/sops', data),
      update: (id, data) => put(`/services/operations/sops/${id}`, data),
      delete: (id)       => del(`/services/operations/sops/${id}`),
    },
  },
  strategic: {
    goals: {
      list:   ()         => get('/services/strategic/goals'),
      create: (data)     => post('/services/strategic/goals', data),
      update: (id, data) => put(`/services/strategic/goals/${id}`, data),
      delete: (id)       => del(`/services/strategic/goals/${id}`),
    },
    marketAnalysis: {
      list:   ()     => get('/services/strategic/market-analysis'),
      create: (data) => post('/services/strategic/market-analysis', data),
      delete: (id)   => del(`/services/strategic/market-analysis/${id}`),
    },
  },
  team: {
    // The workspace's own members, with open/overdue task counts. Read-only.
    members: {
      list:   ()         => get('/services/team/members'),
    },
    projects: {
      list:   ()         => get('/services/team/projects'),
      create: (data)     => post('/services/team/projects', data),
      update: (id, data) => put(`/services/team/projects/${id}`, data),
      delete: (id)       => del(`/services/team/projects/${id}`),
    },
    tasks: {
      list:   ()         => get('/services/team/tasks'),
      create: (data)     => post('/services/team/tasks', data),
      update: (id, data) => put(`/services/team/tasks/${id}`, data),
      delete: (id)       => del(`/services/team/tasks/${id}`),
    },
  },
  ai: {
    insights:    (body) => post('/services/ai/insights', body),
    generateSOP: (body) => post('/services/ai/generate-sop', body),
  },
};
