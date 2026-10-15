import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  HONEYPOT_FIELD,
  HOW_HEARD_OPTIONS,
  escapeHtml,
  normaliseWebsite,
  validateContactPayload,
  isHoneypotTripped,
  createRateLimiter,
  clientIpFromHeaders,
} from '../lib/contactValidation.js';

const valid = () => ({
  fullName: 'Jane Smith',
  workEmail: 'jane@smithlaw.com',
  orgName: 'Smith Immigration Law',
  website: 'https://smithlaw.com',
  howHeard: HOW_HEARD_OPTIONS[0],
  message: 'We run a 12-attorney practice and want to automate renewals.',
});

describe('escapeHtml', () => {
  test('escapes every HTML-significant character', () => {
    assert.equal(escapeHtml(`<img src=x onerror="alert('1')">&\``), '&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;&#96;');
  });
  test('coerces null / undefined / numbers safely', () => {
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
  });
});

describe('normaliseWebsite', () => {
  test('adds https:// when the scheme is missing', () => {
    assert.equal(normaliseWebsite('smithlaw.com'), 'https://smithlaw.com/');
  });
  test('keeps an explicit http(s) scheme', () => {
    assert.equal(normaliseWebsite('http://smithlaw.com/team'), 'http://smithlaw.com/team');
  });
  test('rejects non-http schemes and bare words', () => {
    assert.equal(normaliseWebsite('javascript:alert(1)'), null);
    assert.equal(normaliseWebsite('ftp://files.example.com'), null);
    assert.equal(normaliseWebsite('localhost'), null);
    assert.equal(normaliseWebsite(''), null);
  });
});

describe('validateContactPayload', () => {
  test('accepts a well-formed submission and trims values', () => {
    const res = validateContactPayload({ ...valid(), fullName: '  Jane Smith  ' });
    assert.equal(res.ok, true);
    assert.equal(res.data.fullName, 'Jane Smith');
    assert.equal(res.data.website, 'https://smithlaw.com/');
  });

  test('rejects non-object bodies', () => {
    assert.equal(validateContactPayload(null).ok, false);
    assert.equal(validateContactPayload('x').ok, false);
    assert.equal(validateContactPayload([]).ok, false);
  });

  test('rejects missing required fields', () => {
    for (const key of ['fullName', 'workEmail', 'orgName', 'website', 'howHeard']) {
      const body = valid();
      delete body[key];
      const res = validateContactPayload(body);
      assert.equal(res.ok, false, `expected failure when ${key} missing`);
      assert.equal(res.error, 'Missing required fields');
    }
  });

  test('message is optional', () => {
    const body = valid();
    delete body.message;
    assert.equal(validateContactPayload(body).ok, true);
  });

  test('rejects malformed emails and header injection', () => {
    for (const bad of ['jane', 'jane@', '@smithlaw.com', 'jane smith@x.com', 'jane@x', 'a@b.c\r\nBcc: x@y.com']) {
      const res = validateContactPayload({ ...valid(), workEmail: bad });
      assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
    }
  });

  test('rejects a howHeard value that is not one of the select options', () => {
    const res = validateContactPayload({ ...valid(), howHeard: '<script>' });
    assert.equal(res.ok, false);
  });

  test('allows a long message up to the limit and rejects beyond it', () => {
    const atLimit = 'x'.repeat(LIMITS.message);
    assert.equal(validateContactPayload({ ...valid(), message: atLimit }).ok, true);
    const over = validateContactPayload({ ...valid(), message: `${atLimit}y` });
    assert.equal(over.ok, false);
    assert.match(over.error, /message exceeds/);
  });

  test('message limit is large enough for multi-paragraph input', () => {
    assert.ok(LIMITS.message >= 5000);
  });

  test('enforces per-field length limits', () => {
    const res = validateContactPayload({ ...valid(), fullName: 'J'.repeat(LIMITS.fullName + 1) });
    assert.equal(res.ok, false);
    assert.match(res.error, /fullName exceeds/);
  });

  test('rejects control characters', () => {
    const res = validateContactPayload({ ...valid(), orgName: 'Smith\u0000Law' });
    assert.equal(res.ok, false);
  });

  test('rejects line breaks in single-line fields (subject-line safety)', () => {
    assert.equal(validateContactPayload({ ...valid(), fullName: 'Jane\nSmith' }).ok, false);
    assert.equal(validateContactPayload({ ...valid(), orgName: 'Smith\r\nLaw' }).ok, false);
  });

  test('keeps newlines inside the message', () => {
    const res = validateContactPayload({ ...valid(), message: 'line one\nline two' });
    assert.equal(res.ok, true);
    assert.equal(res.data.message, 'line one\nline two');
  });
});

describe('isHoneypotTripped', () => {
  test('is false when the field is absent or blank', () => {
    assert.equal(isHoneypotTripped(valid()), false);
    assert.equal(isHoneypotTripped({ ...valid(), [HONEYPOT_FIELD]: '   ' }), false);
  });
  test('is true when a bot fills it', () => {
    assert.equal(isHoneypotTripped({ ...valid(), [HONEYPOT_FIELD]: '555-0100' }), true);
  });
});

describe('createRateLimiter', () => {
  test('allows up to max hits then blocks until the window resets', () => {
    let t = 1_000_000;
    const limiter = createRateLimiter({ max: 3, windowMs: 60_000, now: () => t });
    assert.equal(limiter.check('ip-1').allowed, true);
    assert.equal(limiter.check('ip-1').allowed, true);
    assert.equal(limiter.check('ip-1').allowed, true);
    const blocked = limiter.check('ip-1');
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds > 0 && blocked.retryAfterSeconds <= 60);
    // A different key is unaffected
    assert.equal(limiter.check('ip-2').allowed, true);
    // Window elapses
    t += 60_001;
    assert.equal(limiter.check('ip-1').allowed, true);
  });
});

describe('clientIpFromHeaders', () => {
  test('takes the first x-forwarded-for entry', () => {
    const h = new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' });
    assert.equal(clientIpFromHeaders(h), '203.0.113.9');
  });
  test('falls back to x-real-ip then "unknown"', () => {
    assert.equal(clientIpFromHeaders(new Headers({ 'x-real-ip': '198.51.100.4' })), '198.51.100.4');
    assert.equal(clientIpFromHeaders(new Headers()), 'unknown');
  });
});
