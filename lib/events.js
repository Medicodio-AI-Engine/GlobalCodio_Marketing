/** Days before startDate when the home-page event banner becomes visible. */
export const EVENT_BANNER_LEAD_DAYS = 10;

export function isWithinBannerWindow(startDate, now = new Date()) {
  if (!startDate) return false;

  const start = new Date(startDate);
  if (Number.isNaN(start.getTime()) || start < now) return false;

  const msUntilStart = start.getTime() - now.getTime();
  const leadMs = EVENT_BANNER_LEAD_DAYS * 24 * 60 * 60 * 1000;
  return msUntilStart <= leadMs;
}

/* startDate is stored as a UTC timestamp (often midnight UTC), which lands on the
   evening *before* the event in US time zones. Keep an event "upcoming" for a day
   past its start so it never flips to Past while the event is still happening. */
export const EVENT_PAST_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Past once its start date has gone by, or when an editor marks it "past" in
 * Sanity ahead of time. This keeps the list correct without anyone having to
 * flip `status` by hand after each event.
 */
export function isEventPast(event, now = new Date()) {
  if (event.status === 'past') return true;
  const start = new Date(event.startDate);
  if (Number.isNaN(start.getTime())) return false;
  return start.getTime() + EVENT_PAST_GRACE_MS < now.getTime();
}

function byStartDateAsc(a, b) {
  return new Date(a.startDate) - new Date(b.startDate);
}

function byStartDateDesc(a, b) {
  return new Date(b.startDate) - new Date(a.startDate);
}

/**
 * Date order: upcoming events first, soonest first; then past events, most recent
 * first. Each returned event carries its effective `status` (see isEventPast), so
 * the "Past" tag on the card always agrees with where it sits in the list.
 */
export function sortEventsForDisplay(events = [], now = new Date()) {
  const resolved = events.map(e => ({ ...e, status: isEventPast(e, now) ? 'past' : 'upcoming' }));
  const upcoming = resolved.filter(e => e.status === 'upcoming').sort(byStartDateAsc);
  const past = resolved.filter(e => e.status === 'past').sort(byStartDateDesc);
  return [...upcoming, ...past];
}
