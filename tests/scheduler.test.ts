import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScheduleString } from '../src/scheduler/parser';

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
  assert.equal(executeAtIso('monthly@31@09:00'), '2025-02-28T09:00:00.000Z');
  assert.equal(executeAtIso('monthly@5@09:00'), '2025-03-05T09:00:00.000Z');
});
