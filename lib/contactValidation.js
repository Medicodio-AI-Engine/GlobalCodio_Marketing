/**
 * Pure helpers for the /api/contact endpoint: input validation, HTML escaping,
 * honeypot detection and an in-memory rate limiter.
 *
 * Kept free of Next.js / Resend / Sanity imports so it can be unit-tested with
 * the plain Node test runner (`npm test`).
 */

/* ── Field limits ────────────────────────────────────────────────────────────
   `message` is deliberately generous: prospects paste RFP excerpts, current
   stack descriptions and multi-paragraph context. 5,000 characters is roughly
   two A4 pages. The client-side counter uses the same constant. */
export const LIMITS = Object.freeze({
  fullName: 120,
  workEmail: 254,   // RFC 5321 maximum mailbox length
  orgName: 160,
  website: 2048,
  howHeard: 120,
  message: 5000,
});

/** Options rendered by the "How did you hear about us?" select. */
export const HOW_HEARD_OPTIONS = Object.freeze([
  'LinkedIn',
  'Google',
  'Email',
  'Webinar',
  'Conference',
  'Referral',
  'Other',
]);

/** Name of the honeypot field. Humans never see or fill it; bots autofill it. */
export const HONEYPOT_FIELD = 'companyFax';

/* ── Escaping ──────────────────────────────────────────────────────────────── */

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/** Escape a value for safe interpolation into an HTML body or attribute. */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"'`]/g, (ch) => HTML_ESCAPES[ch]);
}

/* ── Validation ────────────────────────────────────────────────────────────── */

// Pragmatic email check: one @, no whitespace, a dot in the domain part.
// Full RFC 5322 is not the goal; blocking obvious junk and header-injection is.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function asTrimmedString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** Normalise a website value and confirm it is an http(s) URL. */
export function normaliseWebsite(value) {
  const raw = asTrimmedString(value);
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname.includes('.')) return null;
  return parsed.href;
}

/**
 * Validate and sanitise a contact submission.
 * Returns `{ ok: true, data }` with trimmed, length-checked values, or
 * `{ ok: false, error }` with a message safe to return to the client.
 */
export function validateContactPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid request body' };
  }

  const fullName = asTrimmedString(body.fullName);
  const workEmail = asTrimmedString(body.workEmail);
  const orgName = asTrimmedString(body.orgName);
  const howHeard = asTrimmedString(body.howHeard);
  const message = typeof body.message === 'string' ? body.message.trim() : '';

  if (!fullName || !workEmail || !orgName || !asTrimmedString(body.website) || !howHeard) {
    return { ok: false, error: 'Missing required fields' };
  }

  const tooLong = Object.entries({ fullName, workEmail, orgName, howHeard, message })
    .find(([key, value]) => value.length > LIMITS[key]);
  if (tooLong) {
    return { ok: false, error: `${tooLong[0]} exceeds ${LIMITS[tooLong[0]]} characters` };
  }
  if (asTrimmedString(body.website).length > LIMITS.website) {
    return { ok: false, error: `website exceeds ${LIMITS.website} characters` };
  }

  if (!EMAIL_RE.test(workEmail) || /[\r\n]/.test(workEmail)) {
    return { ok: false, error: 'Invalid email address' };
  }

  const website = normaliseWebsite(body.website);
  if (!website) {
    return { ok: false, error: 'Invalid website URL' };
  }

  if (!HOW_HEARD_OPTIONS.includes(howHeard)) {
    return { ok: false, error: 'Invalid "how did you hear" option' };
  }

  // Control characters (other than tab / newline) have no place in any field.
  const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
  if ([fullName, orgName, message].some((v) => CONTROL_RE.test(v))) {
    return { ok: false, error: 'Invalid characters in submission' };
  }
  // Single-line fields feed the email subject line - never allow line breaks.
  if ([fullName, orgName].some((v) => /[\r\n]/.test(v))) {
    return { ok: false, error: 'Invalid characters in submission' };
  }

  return { ok: true, data: { fullName, workEmail, orgName, website, howHeard, message } };
}

/** True when the hidden honeypot field was filled - i.e. a bot submitted the form. */
export function isHoneypotTripped(body) {
  const value = body && body[HONEYPOT_FIELD];
  return typeof value === 'string' ? value.trim().length > 0 : Boolean(value);
}

/* ── Rate limiting ─────────────────────────────────────────────────────────── */

/**
 * Fixed-window, in-memory limiter. On Vercel each serverless instance keeps its
 * own map, so the effective ceiling is `max` per instance per window - enough
 * to stop a naive script hammering the endpoint, without any extra infra.
 */
export function createRateLimiter({ max = 5, windowMs = 10 * 60 * 1000, now = Date.now } = {}) {
  const hits = new Map();

  function prune(current) {
    for (const [key, entry] of hits) {
      if (entry.resetAt <= current) hits.delete(key);
    }
  }

  return {
    /** Returns `{ allowed, remaining, retryAfterSeconds }` for the given key. */
    check(key) {
      const current = now();
      if (hits.size > 1000) prune(current);
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= current) {
        hits.set(key, { count: 1, resetAt: current + windowMs });
        return { allowed: true, remaining: max - 1, retryAfterSeconds: 0 };
      }
      if (entry.count >= max) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - current) / 1000)),
        };
      }
      entry.count += 1;
      return { allowed: true, remaining: max - entry.count, retryAfterSeconds: 0 };
    },
    reset() {
      hits.clear();
    },
  };
}

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for). */
export function clientIpFromHeaders(headers) {
  const forwarded = headers.get('x-forwarded-for') || '';
  const first = forwarded.split(',')[0].trim();
  return first || headers.get('x-real-ip') || 'unknown';
}
