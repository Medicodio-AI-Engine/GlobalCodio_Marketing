import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isEventPast, sortEventsForDisplay } from '../lib/events.js';

// "Today" in the real data that prompted this: Dec 2, 2026.
const NOW = new Date('2026-12-02T15:00:00.000Z');

const ev = (name, startDate, status = 'upcoming') => ({ name, startDate, status });

describe('isEventPast', () => {
  test('a start date that has gone by is past, even if Sanity still says upcoming', () => {
    assert.equal(isEventPast(ev('CA', '2026-11-05T00:00:00.000Z'), NOW), true);
  });

  test('a future start date is upcoming', () => {
    assert.equal(isEventPast(ev('NY', '2026-12-07T02:30:00.000Z'), NOW), false);
  });

  test('an editor can mark an event past before its date', () => {
    assert.equal(isEventPast(ev('Early', '2027-01-10T00:00:00.000Z', 'past'), NOW), true);
  });

  test('stays upcoming for a day after the start so it never flips mid-event', () => {
    const start = '2026-12-02T02:30:00.000Z'; // 12h before NOW
    assert.equal(isEventPast(ev('Today', start), NOW), false);
    assert.equal(isEventPast(ev('Today', start), new Date('2026-12-03T03:00:00.000Z')), true);
  });

  test('an unparseable date is not treated as past', () => {
    assert.equal(isEventPast(ev('Bad', 'nope'), NOW), false);
  });
});

describe('sortEventsForDisplay', () => {
  const events = [
    ev('June', '2026-06-15T00:00:00.000Z', 'past'),
    ev('CA', '2026-11-05T00:00:00.000Z'),
    ev('NY', '2026-12-07T02:30:00.000Z'),
    ev('Jan', '2027-01-20T00:00:00.000Z'),
  ];

  test('upcoming soonest first, then past most recent first', () => {
    assert.deepEqual(sortEventsForDisplay(events, NOW).map(e => e.name), ['NY', 'Jan', 'CA', 'June']);
  });

  test('returned status matches the date, so the Past tag agrees with the order', () => {
    const byName = Object.fromEntries(sortEventsForDisplay(events, NOW).map(e => [e.name, e.status]));
    assert.deepEqual(byName, { NY: 'upcoming', Jan: 'upcoming', CA: 'past', June: 'past' });
  });

  test('does not mutate its input and tolerates no input', () => {
    const copy = JSON.parse(JSON.stringify(events));
    sortEventsForDisplay(events, NOW);
    assert.deepEqual(events, copy);
    assert.deepEqual(sortEventsForDisplay(undefined, NOW), []);
  });
});
