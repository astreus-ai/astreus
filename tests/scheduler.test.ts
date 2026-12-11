import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { parseScheduleString } from '../src/scheduler/parser';
import type { ParsedSchedule } from '../src/scheduler/parser';

test('parseScheduleString accepts valid monthly and once schedules', () => {
  const monthly = parseScheduleString('monthly@1@10:00');
  assert.equal(monthly.isValid, true);
  assert.equal(monthly.schedule.type, 'recurring');
  assert.equal(monthly.schedule.recurrence?.dayOfMonth, 1);

  const once = parseScheduleString('once@2024-12-25@10:00');
  assert.equal(once.isValid, true);
  assert.equal(once.schedule.type, 'once');

  const leapDay = parseScheduleString('once@2024-02-29@10:00');
  assert.equal(leapDay.isValid, true);
});

test('parseScheduleString rejects non-numeric and out-of-range month days', () => {
  for (const input of [
    'monthly@1abc@10:00',
    'monthly@2.5@10:00',
    'monthly@0@10:00',
    'monthly@32@10:00',
    'monthly@-1@10:00',
  ]) {
    const parsed = parseScheduleString(input);
    assert.equal(parsed.isValid, false, `Expected ${input} to be invalid`);
    assert.match(parsed.error ?? '', /^Invalid day of month:/);
  }
});

test('parseScheduleString rejects impossible and non-ISO once dates', () => {
  for (const input of [
    'once@2024-02-30@10:00',
    'once@2023-02-29@10:00',
    'once@2024-04-31@10:00',
    'once@2024-13-01@10:00',
    'once@2024-00-10@10:00',
    'once@12/25/2024@10:00',
    'once@2024-2-5@10:00',
  ]) {
    const parsed = parseScheduleString(input);
    assert.equal(parsed.isValid, false, `Expected ${input} to be invalid`);
    assert.match(parsed.error ?? '', /^Invalid date:/);
  }
});

const executeAtIso = (input: string, timezone?: string): string => {
  const parsed = timezone ? parseScheduleString(input, timezone) : parseScheduleString(input);
  assert.equal(parsed.isValid, true, parsed.error);
  return parsed.schedule.executeAt.toISOString();
};

test('once schedules use the given timezone, not the host timezone', () => {
  assert.equal(executeAtIso('once@2024-12-25@10:00'), '2024-12-25T10:00:00.000Z');
  assert.equal(
    executeAtIso('once@2024-12-25@10:00', 'America/New_York'),
    '2024-12-25T15:00:00.000Z'
  );
  assert.equal(
    executeAtIso('once@2024-07-04@10:00', 'America/New_York'),
    '2024-07-04T14:00:00.000Z'
  );
  assert.equal(executeAtIso('once@2024-12-25@10:00', 'Asia/Kolkata'), '2024-12-25T04:30:00.000Z');
  assert.equal(executeAtIso('once@2024-12-25@10:00', 'Asia/Kathmandu'), '2024-12-25T04:15:00.000Z');
});

test('once schedules resolve DST gaps forward and DST overlaps to the first occurrence', () => {
  // 02:30 does not exist in New York on 2024-03-10: it becomes 03:30 EDT
  assert.equal(
    executeAtIso('once@2024-03-10@02:30', 'America/New_York'),
    '2024-03-10T07:30:00.000Z'
  );
  // 01:30 happens twice in New York on 2024-11-03: the first one is 01:30 EDT
  assert.equal(
    executeAtIso('once@2024-11-03@01:30', 'America/New_York'),
    '2024-11-03T05:30:00.000Z'
  );
});

test('parseScheduleString rejects an unknown timezone', () => {
  const parsed = parseScheduleString('daily@07:00', 'Mars/Phobos');
  assert.equal(parsed.isValid, false);
  assert.equal(parsed.error, 'Invalid timezone: Mars/Phobos');
});

test('relative schedules use the date and weekday in the given timezone', (t) => {
  // Wednesday 2024-12-25 03:00 UTC is Tuesday 2024-12-24 22:00 in New York
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2024-12-25T03:00:00.000Z') });
  const ny = 'America/New_York';

  assert.equal(executeAtIso('@10:00'), '2024-12-25T10:00:00.000Z');
  assert.equal(executeAtIso('@10:00', ny), '2024-12-24T15:00:00.000Z');
  assert.equal(executeAtIso('daily@07:00', ny), '2024-12-24T12:00:00.000Z');
  assert.equal(executeAtIso('weekly@wednesday@09:00', ny), '2024-12-25T14:00:00.000Z');
  // Today is Tuesday in New York but 09:00 has passed, so it is next week
  assert.equal(executeAtIso('weekly@tuesday@09:00', ny), '2024-12-31T14:00:00.000Z');
  assert.equal(executeAtIso('monthly@25@09:00', ny), '2024-12-25T14:00:00.000Z');
  assert.equal(executeAtIso('monthly@24@09:00', ny), '2025-01-24T14:00:00.000Z');
  // 08:30 in Kolkata: the next top of the hour there is 09:00 IST
  assert.equal(executeAtIso('hourly', 'Asia/Kolkata'), '2024-12-25T03:30:00.000Z');
});

test('monthly schedules clamp the day to the length of the month', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-02-10T12:00:00.000Z') });
  const parsed = parseScheduleString('monthly@31@09:00');
  assert.equal(parsed.isValid, true, parsed.error);
  assert.equal(parsed.schedule.executeAt.toISOString(), '2025-02-28T09:00:00.000Z');
  assert.deepEqual(parsed.schedule.recurrence, {
    pattern: 'monthly',
    interval: 1,
    dayOfMonth: 31,
  });
  assert.equal(executeAtIso('monthly@5@09:00'), '2025-03-05T09:00:00.000Z');

  // April has 30 days: day 31 lands on the 30th
  t.mock.timers.setTime(Date.parse('2025-04-10T12:00:00.000Z'));
  assert.equal(executeAtIso('monthly@31@09:00'), '2025-04-30T09:00:00.000Z');

  // 09:00 on March 31 has passed, so the next run rolls into April and is clamped there
  t.mock.timers.setTime(Date.parse('2025-03-31T12:00:00.000Z'));
  assert.equal(executeAtIso('monthly@31@09:00'), '2025-04-30T09:00:00.000Z');
});

// Wednesday 2025-04-16 10:30 UTC: every relative schedule below is computed from this instant
const FROZEN_NOW = '2025-04-16T10:30:00.000Z';

const freezeClock = (t: TestContext, iso: string = FROZEN_NOW): void => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) });
};

const assertRejected = (input: string, error: string): void => {
  const expected: ParsedSchedule = {
    schedule: {} as ParsedSchedule['schedule'],
    isValid: false,
    error,
  };
  assert.deepEqual(parseScheduleString(input), expected, `Unexpected result for ${input}`);
};

test('parseScheduleString parses every documented format against a frozen clock', (t) => {
  freezeClock(t);
  const cases: Array<[string, ParsedSchedule['schedule']]> = [
    [
      'daily@18:45',
      {
        type: 'recurring',
        executeAt: new Date('2025-04-16T18:45:00.000Z'),
        recurrence: { pattern: 'daily', interval: 1 },
        timezone: 'UTC',
      },
    ],
    [
      'weekly@friday@09:00',
      {
        type: 'recurring',
        executeAt: new Date('2025-04-18T09:00:00.000Z'),
        recurrence: { pattern: 'weekly', interval: 1, daysOfWeek: [5] },
        timezone: 'UTC',
      },
    ],
    [
      'monthly@20@08:15',
      {
        type: 'recurring',
        executeAt: new Date('2025-04-20T08:15:00.000Z'),
        recurrence: { pattern: 'monthly', interval: 1, dayOfMonth: 20 },
        timezone: 'UTC',
      },
    ],
    [
      'hourly',
      {
        type: 'recurring',
        executeAt: new Date('2025-04-16T11:00:00.000Z'),
        recurrence: { pattern: 'custom', interval: 1, customCron: '0 * * * *' },
        timezone: 'UTC',
      },
    ],
    ['@23:59', { type: 'once', executeAt: new Date('2025-04-16T23:59:00.000Z'), timezone: 'UTC' }],
    [
      'once@2025-12-25@10:00',
      { type: 'once', executeAt: new Date('2025-12-25T10:00:00.000Z'), timezone: 'UTC' },
    ],
    [
      'after:90s',
      {
        type: 'once',
        executeAt: new Date('2025-04-16T10:31:30.000Z'),
        timezone: 'UTC',
        delayMs: 90_000,
      },
    ],
  ];

  for (const [input, schedule] of cases) {
    assert.deepEqual(parseScheduleString(input), { schedule, isValid: true }, input);
  }
});

test('parseScheduleString trims input and ignores case', (t) => {
  freezeClock(t);
  assert.equal(executeAtIso('  Daily@18:45  '), '2025-04-16T18:45:00.000Z');
  assert.equal(executeAtIso('WEEKLY@FRI@09:00'), '2025-04-18T09:00:00.000Z');
  assert.equal(executeAtIso('HOURLY'), '2025-04-16T11:00:00.000Z');
});

test('weekly schedules accept full and short day names', (t) => {
  freezeClock(t);
  // From Wednesday 2025-04-16 10:30 UTC, the next 12:00 UTC on each weekday
  const nextNoon: Array<[number, string, string[]]> = [
    [0, '2025-04-20', ['sunday', 'sun']],
    [1, '2025-04-21', ['monday', 'mon']],
    [2, '2025-04-22', ['tuesday', 'tue', 'tues']],
    [3, '2025-04-16', ['wednesday', 'wed']],
    [4, '2025-04-17', ['thursday', 'thu', 'thurs']],
    [5, '2025-04-18', ['friday', 'fri']],
    [6, '2025-04-19', ['saturday', 'sat']],
  ];

  for (const [dayOfWeek, date, names] of nextNoon) {
    for (const name of names) {
      const parsed = parseScheduleString(`weekly@${name}@12:00`);
      assert.equal(parsed.isValid, true, `${name}: ${parsed.error}`);
      assert.equal(parsed.schedule.executeAt.toISOString(), `${date}T12:00:00.000Z`, name);
      assert.deepEqual(parsed.schedule.recurrence?.daysOfWeek, [dayOfWeek], name);
    }
  }

  assertRejected('weekly@funday@09:00', 'Invalid day of week: funday');
});

test('weekly schedule for today rolls to next week once the time has passed', (t) => {
  freezeClock(t);
  assert.equal(executeAtIso('weekly@wednesday@10:31'), '2025-04-16T10:31:00.000Z');
  // A run at exactly the current instant counts as passed
  assert.equal(executeAtIso('weekly@wednesday@10:30'), '2025-04-23T10:30:00.000Z');
  assert.equal(executeAtIso('weekly@wed@08:00'), '2025-04-23T08:00:00.000Z');
});

test('after: delays compute delayMs and executeAt from the frozen clock', (t) => {
  freezeClock(t);
  const delays: Array<[string, number, string]> = [
    ['after:5s', 5_000, '2025-04-16T10:30:05.000Z'],
    ['after:30m', 1_800_000, '2025-04-16T11:00:00.000Z'],
    ['after:2h', 7_200_000, '2025-04-16T12:30:00.000Z'],
    ['after:36h', 129_600_000, '2025-04-17T22:30:00.000Z'],
  ];

  for (const [input, delayMs, executeAt] of delays) {
    const parsed = parseScheduleString(input);
    assert.equal(parsed.isValid, true, `${input}: ${parsed.error}`);
    assert.equal(parsed.schedule.type, 'once', input);
    assert.equal(parsed.schedule.delayMs, delayMs, input);
    assert.equal(parsed.schedule.executeAt.toISOString(), executeAt, input);
    assert.equal(parsed.schedule.recurrence, undefined, input);
  }
});

test('after: rejects a zero delay, unsupported units and malformed delays', () => {
  assertRejected('after:0s', 'Delay value must be positive: after:0s');
  assertRejected('after:00m', 'Delay value must be positive: after:00m');

  for (const input of ['after:5d', 'after:', 'after:5', 'after:-5s', 'after:1.5h', 'after:5 s']) {
    assertRejected(
      input,
      `Invalid delay format: ${input}. Use after:Xs, after:Xm, or after:Xh (e.g., after:5s, after:30m, after:2h)`
    );
  }
});

test('after: rejects delays past the largest date in every unit', (t) => {
  freezeClock(t);
  // The largest Date is +275760-09-13T00:00:00.000Z, 8638255200600000 ms after FROZEN_NOW
  const lastValid: Array<[string, string]> = [
    ['after:8638255200600s', '+275760-09-13T00:00:00.000Z'],
    ['after:143970920010m', '+275760-09-13T00:00:00.000Z'],
    ['after:2399515333h', '+275760-09-12T23:30:00.000Z'],
  ];
  for (const [input, executeAt] of lastValid) {
    const parsed = parseScheduleString(input);
    assert.equal(parsed.isValid, true, `${input}: ${parsed.error}`);
    assert.equal(parsed.schedule.executeAt.toISOString(), executeAt, input);
  }

  for (const input of [
    'after:8638255200601s',
    'after:143970920011m',
    'after:2399515334h',
    'after:99999999999h',
    // Past Number.MAX_SAFE_INTEGER milliseconds, and an amount that parses to Infinity
    'after:9007199254740993s',
    `after:${'9'.repeat(400)}s`,
  ]) {
    assertRejected(input, `Delay is too large: ${input}`);
  }
});

test('parseScheduleString reports empty, unknown and incomplete schedules', () => {
  assertRejected('', 'Empty schedule string');
  assertRejected('   ', 'Empty schedule string');
  assertRejected('yearly@01-01@10:00', 'Unknown schedule pattern: yearly');
  assertRejected('every day', 'Unknown schedule pattern: every day');

  assertRejected('daily', 'Daily schedule requires time (e.g., daily@07:00)');
  assertRejected(
    'weekly@monday',
    'Weekly schedule requires day and time (e.g., weekly@monday@09:00)'
  );
  assertRejected('monthly@1', 'Monthly schedule requires day and time (e.g., monthly@1@10:00)');
  assertRejected(
    'once@2025-12-25',
    'Once schedule requires date and time (e.g., once@2024-12-25@10:00)'
  );
});

test('parseScheduleString rejects out-of-range and malformed times', (t) => {
  freezeClock(t);
  for (const [input, time] of [
    ['daily@24:00', '24:00'],
    ['daily@23:60', '23:60'],
    ['weekly@monday@25:00', '25:00'],
    ['monthly@1@12:99', '12:99'],
    ['once@2025-12-25@24:00', '24:00'],
    ['@24:00', '24:00'],
  ]) {
    assertRejected(input, `Invalid time: ${time}. Hours must be 0-23, minutes 0-59.`);
  }

  for (const [input, time] of [
    ['daily@7am', '7am'],
    ['daily@07:5', '07:5'],
    ['daily@0700', '0700'],
    ['daily@', ''],
  ]) {
    assertRejected(input, `Invalid time format: ${time}. Use HH:MM format.`);
  }

  // The edges of the valid range and a single-digit hour are accepted
  assert.equal(executeAtIso('daily@23:59'), '2025-04-16T23:59:00.000Z');
  assert.equal(executeAtIso('@7:05'), '2025-04-16T07:05:00.000Z');
  assert.equal(executeAtIso('once@2025-12-25@00:00'), '2025-12-25T00:00:00.000Z');
});

test('recurring schedules return recurrence metadata and a UTC execution time', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-02-14T09:17:23.250Z') });

  const cases = [
    ['daily@10:30', '2025-02-14T10:30:00.000Z', { pattern: 'daily', interval: 1 }],
    [
      'weekly@fri@10:30',
      '2025-02-14T10:30:00.000Z',
      { pattern: 'weekly', interval: 1, daysOfWeek: [5] },
    ],
    [
      'weekly@friday@09:00',
      '2025-02-21T09:00:00.000Z',
      { pattern: 'weekly', interval: 1, daysOfWeek: [5] },
    ],
    [
      'hourly',
      '2025-02-14T10:00:00.000Z',
      { pattern: 'custom', interval: 1, customCron: '0 * * * *' },
    ],
  ] as const;

  for (const [input, executeAt, recurrence] of cases) {
    const parsed = parseScheduleString(input);
    assert.equal(parsed.isValid, true, parsed.error);
    assert.equal(parsed.schedule.type, 'recurring', input);
    assert.equal(parsed.schedule.timezone, 'UTC', input);
    assert.equal(parsed.schedule.executeAt.toISOString(), executeAt, input);
    assert.deepEqual(parsed.schedule.recurrence, recurrence, input);
  }
});

test('a bare time is a one-time schedule without recurrence', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-02-14T09:17:23.250Z') });

  const parsed = parseScheduleString('@10:30');
  assert.equal(parsed.isValid, true, parsed.error);
  assert.deepEqual(parsed.schedule, {
    type: 'once',
    executeAt: new Date('2025-02-14T10:30:00.000Z'),
    timezone: 'UTC',
  });
});

test('after schedules are one-time delays in seconds, minutes, or hours', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-02-14T09:17:23.250Z') });

  for (const [input, delayMs, executeAt] of [
    ['after:5s', 5_000, '2025-02-14T09:17:28.250Z'],
    ['after:30m', 1_800_000, '2025-02-14T09:47:23.250Z'],
    ['after:2h', 7_200_000, '2025-02-14T11:17:23.250Z'],
  ] as const) {
    const parsed = parseScheduleString(input, 'Asia/Kathmandu');
    assert.equal(parsed.isValid, true, parsed.error);
    assert.deepEqual(
      parsed.schedule,
      { type: 'once', executeAt: new Date(executeAt), timezone: 'Asia/Kathmandu', delayMs },
      input
    );
  }
});

test('parseScheduleString rejects malformed times, weekdays, and delays', () => {
  for (const [input, error] of [
    ['  ', /^Empty schedule string$/],
    ['yearly@09:00', /^Unknown schedule pattern: yearly$/],
    ['daily', /^Daily schedule requires time/],
    ['daily@7:5', /^Invalid time format:/],
    ['daily@24:00', /^Invalid time:/],
    ['@12:60', /^Invalid time:/],
    ['weekly@funday@09:00', /^Invalid day of week:/],
    ['after:2d', /^Invalid delay format:/],
    ['after:0s', /^Delay value must be positive:/],
  ] as const) {
    const parsed = parseScheduleString(input);
    assert.equal(parsed.isValid, false, input);
    assert.match(parsed.error ?? '', error, input);
  }
});
