import { Resend } from 'resend';
import { saveFormSubmission } from '../../../lib/sanity';
import {
  escapeHtml,
  validateContactPayload,
  isHoneypotTripped,
  createRateLimiter,
  clientIpFromHeaders,
} from '../../../lib/contactValidation.js';

const resend = new Resend(process.env.RESEND_API_KEY);

// 5 submissions per IP per 10 minutes. In-memory, so it is per serverless
// instance - a ceiling against scripted abuse, not an exact global quota.
const limiter = createRateLimiter({ max: 5, windowMs: 10 * 60 * 1000 });

// Client-supplied attribution values are free text from the browser: cap their
// length so a hostile client cannot pad the email or the Sanity document.
const META_MAX = 500;
function sanitiseMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  const out = {};
  for (const [key, value] of Object.entries(meta)) {
    if (typeof value === 'string') out[key] = value.slice(0, META_MAX);
  }
  return out;
}

/** HTML-escape every string value of an object (one level deep). */
function escapeAll(obj) {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [k, typeof v === 'string' ? escapeHtml(v) : v]),
  );
}

// ── Branded email template ────────────────────────────────────────────────────
function buildEmailHtml({ fullName, workEmail, orgName, website, howHeard, message, context = {} }) {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const logoUrl = `${siteUrl}/logo.svg`;

  // Compose human-readable lead-context lines, omitting anything blank.
  const locationParts = [context.city, context.region, context.country].filter(Boolean);
  const locationStr = locationParts.join(', ');
  const utmParts = [
    context.utmSource && `source: ${context.utmSource}`,
    context.utmMedium && `medium: ${context.utmMedium}`,
    context.utmCampaign && `campaign: ${context.utmCampaign}`,
    context.utmTerm && `term: ${context.utmTerm}`,
    context.utmContent && `content: ${context.utmContent}`,
  ].filter(Boolean);
  const campaignStr = utmParts.join(' · ');
  const contextRows = [
    ['Location', locationStr],
    ['Time zone', context.timezone],
    ['Referrer', context.referrer ? context.referrer.replace(/^https?:\/\//, '') : ''],
    ['Landing page', context.landingPage],
    ['Submitted from', context.submittedFrom],
    ['Campaign', campaignStr],
  ].filter(([, v]) => v);

  const field = (label, value, isLink = false) => `
    <tr>
      <td style="padding:14px 0;border-bottom:1px solid #e8eefc;vertical-align:top;width:148px;
                 font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;
                 color:#5b616e;white-space:nowrap;">
        ${label}
      </td>
      <td style="padding:14px 0;border-bottom:1px solid #e8eefc;vertical-align:top;
                 font-size:15px;color:#0a0b0d;line-height:1.5;">
        ${isLink
          ? `<a href="${value}" style="color:#1950C6;text-decoration:none;font-weight:500;">${value}</a>`
          : value}
      </td>
    </tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>New enquiry from ${fullName}</title>
</head>
<body style="margin:0;padding:0;background:#f3f6fe;font-family:'Inter',system-ui,-apple-system,sans-serif;">

  <!-- Wrapper -->
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation"
         style="background:#f3f6fe;padding:40px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" role="presentation"
               style="max-width:600px;width:100%;">

          <!-- Logo header -->
          <tr>
            <td align="center"
                style="background:linear-gradient(135deg,#1950C6 0%,#0e266c 100%);
                       border-radius:16px 16px 0 0;padding:32px 40px;">
              <a href="${siteUrl}" style="display:inline-block;text-decoration:none;">
                <img src="${logoUrl}" alt="GlobalCodio" width="160" height="auto"
                     style="display:block;height:auto;max-height:36px;width:auto;" />
              </a>
            </td>
          </tr>

          <!-- Blue accent bar -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#3f74e8 0%,#1950C6 50%,#0e266c 100%);"></td>
          </tr>

          <!-- Card body -->
          <tr>
            <td style="background:#ffffff;padding:40px 40px 32px;border-radius:0 0 16px 16px;
                       box-shadow:0 4px 24px rgba(25,80,198,.08);">

              <!-- Eyebrow -->
              <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:.1em;
                        text-transform:uppercase;color:#1950C6;">
                New Contact Form Submission
              </p>

              <!-- Heading -->
              <h1 style="margin:0 0 4px;font-size:26px;font-weight:700;
                         letter-spacing:-0.02em;line-height:1.15;color:#0a0b0d;">
                ${fullName}
              </h1>
              <p style="margin:0 0 32px;font-size:14px;color:#5b616e;">
                ${orgName}
              </p>

              <!-- Divider -->
              <div style="height:1px;background:#e8eefc;margin-bottom:32px;"></div>

              <!-- Fields table -->
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                ${field('Full Name', fullName)}
                ${field('Work Email', `mailto:${workEmail}`, true)}
                ${field('Organization', orgName)}
                ${field('Website', website, true)}
                ${field('How they heard', howHeard)}
              </table>

              ${message ? `
              <!-- Message block -->
              <div style="margin-top:28px;padding:20px 24px;background:#f3f6fe;
                          border-radius:10px;border-left:3px solid #1950C6;">
                <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:.08em;
                           text-transform:uppercase;color:#1950C6;">Message</p>
                <p style="margin:0;font-size:15px;color:#282b31;line-height:1.65;white-space:pre-wrap;">${message}</p>
              </div>` : ''}

              ${contextRows.length ? `
              <!-- Lead context block -->
              <div style="margin-top:28px;padding:20px 24px;background:#f7f9ff;
                          border-radius:10px;border:1px solid #e8eefc;">
                <p style="margin:0 0 12px;font-size:11px;font-weight:700;letter-spacing:.08em;
                           text-transform:uppercase;color:#5b616e;">Lead context</p>
                <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                  ${contextRows.map(([label, value]) => `
                    <tr>
                      <td style="padding:5px 0;vertical-align:top;width:130px;font-size:12px;
                                 font-weight:600;color:#5b616e;white-space:nowrap;">${label}</td>
                      <td style="padding:5px 0;vertical-align:top;font-size:13px;color:#282b31;
                                 line-height:1.5;word-break:break-word;">${value}</td>
                    </tr>`).join('')}
                </table>
                <p style="margin:12px 0 0;font-size:11px;color:#8a8f99;line-height:1.5;">
                  Location is approximate (derived from IP at the edge). Source is first-touch for this session.
                </p>
              </div>` : ''}

              <!-- CTA -->
              <div style="margin-top:32px;padding-top:28px;border-top:1px solid #e8eefc;
                          display:flex;gap:12px;">
                <a href="mailto:${workEmail}"
                   style="display:inline-block;background:#1950C6;color:#ffffff;
                          font-size:13px;font-weight:600;text-decoration:none;
                          padding:11px 22px;border-radius:8px;letter-spacing:.01em;">
                  Reply to ${fullName.split(' ')[0]}
                </a>
              </div>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 40px;text-align:center;">
              <p style="margin:0 0 4px;font-size:12px;color:#8a8f99;">
                Sent via the contact form at
                <a href="${siteUrl}" style="color:#1950C6;text-decoration:none;">${siteUrl.replace('https://', '')}</a>
              </p>
              <p style="margin:0;font-size:11px;color:#8a8f99;letter-spacing:.04em;">
                GlobalCodio · AI Workforce for Global Immigration
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>

</body>
</html>`;
}

// Build the lead-context record: approximate location (from Vercel edge geo
// headers) + first-touch acquisition source (sent by the client). Both are
// best-effort - fields are simply blank when unavailable (e.g. on localhost).
function buildContext(request, meta = {}) {
  const h = request.headers;
  const decode = (v) => {
    if (!v) return '';
    try { return decodeURIComponent(v); } catch { return v; }
  };
  return {
    // Location (populated in production on Vercel; empty locally)
    city: decode(h.get('x-vercel-ip-city')),
    region: decode(h.get('x-vercel-ip-country-region')),
    country: decode(h.get('x-vercel-ip-country')),
    timezone: decode(h.get('x-vercel-ip-timezone')),
    // Acquisition source (first-touch, from the client)
    utmSource: meta.utmSource || '',
    utmMedium: meta.utmMedium || '',
    utmCampaign: meta.utmCampaign || '',
    utmTerm: meta.utmTerm || '',
    utmContent: meta.utmContent || '',
    referrer: meta.referrer || '',
    landingPage: meta.landingPage || '',
    submittedFrom: meta.submittedFrom || '',
  };
}

export async function POST(request) {
  // Rate limit first so a flood is rejected before any parsing or I/O.
  const ip = clientIpFromHeaders(request.headers);
  const limit = limiter.check(ip);
  if (!limit.allowed) {
    return Response.json(
      { error: 'Too many submissions. Please try again later.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request body' }, { status: 400 });
  }

  // Honeypot: a hidden field only bots fill. Respond as if it succeeded so the
  // bot learns nothing, but send nothing and store nothing.
  if (isHoneypotTripped(body)) {
    console.info('[contact] Honeypot tripped - submission dropped:', ip);
    return Response.json({ ok: true });
  }

  const validation = validateContactPayload(body);
  if (!validation.ok) {
    return Response.json({ error: validation.error }, { status: 400 });
  }
  const { fullName, workEmail, orgName, website, howHeard, message } = validation.data;

  const context = buildContext(request, sanitiseMeta(body.meta));

  // Save to Sanity first (non-blocking on failure - email is the critical path)
  try {
    await saveFormSubmission({ fullName, workEmail, orgName, website, howHeard, message, context });
  } catch (err) {
    console.error('[contact] Sanity write failed (non-fatal):', err.message);
  }

  // Send email notification.
  // Misconfigured env vars are the usual cause of a silent no-send: the write
  // to Sanity succeeds and nothing is delivered. Fail loudly instead.
  const from = process.env.RESEND_FROM_EMAIL;
  const to = process.env.CONTACT_TO_EMAIL;
  if (!process.env.RESEND_API_KEY || !from || !to) {
    console.error('[contact] Email not sent - missing env:', {
      RESEND_API_KEY: Boolean(process.env.RESEND_API_KEY),
      RESEND_FROM_EMAIL: Boolean(from),
      CONTACT_TO_EMAIL: Boolean(to),
    });
    return Response.json({ error: 'Failed to send email' }, { status: 500 });
  }

  try {
    // The Resend SDK resolves with { data, error } - it does not throw on an
    // API error - so the error branch has to be checked explicitly.
    const { data, error } = await resend.emails.send({
      from,
      to,
      replyTo: workEmail,
      subject: `New enquiry from ${fullName} - ${orgName}`,
      // Every interpolated value is HTML-escaped: the submitter controls all of
      // the form fields and the attribution meta, and the geo headers are
      // external input too. The template itself contains no user-controlled markup.
      html: buildEmailHtml({
        ...escapeAll({ fullName, workEmail, orgName, website, howHeard, message }),
        context: escapeAll(context),
      }),
    });
    if (error) {
      console.error('[contact] Resend rejected the send:', {
        name: error.name,
        statusCode: error.statusCode,
        message: error.message,
        from,
        to,
      });
      return Response.json({ error: 'Failed to send email' }, { status: 500 });
    }
    console.log('[contact] Email queued:', data?.id, '->', to);
    return Response.json({ ok: true });
  } catch (err) {
    console.error('[contact] Email send threw:', err.message);
    return Response.json({ error: 'Failed to send email' }, { status: 500 });
  }
}
