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
