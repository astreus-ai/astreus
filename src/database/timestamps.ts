import type { Knex } from 'knex';

const UTC_TEXT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/;

/**
 * Read a timestamp column. PostgreSQL returns a Date. SQLite returns the UTC text it stored,
 * without a timezone, and Date would read that as local time.
 */
export function parseTimestamp(value: string | number | Date): Date {
  if (typeof value === 'string' && UTC_TEXT.test(value)) {
    return new Date(`${value.replace(' ', 'T')}Z`);
  }
  return new Date(value);
}

/**
 * A timestamp to write or to compare with. SQLite compares it as text, so it has to look like
 * the values of CURRENT_TIMESTAMP; milliseconds keep rows of the same second in order.
 */
export function toTimestamp(knex: Knex, date: Date = new Date()): string | Date {
  if (knex.client.dialect !== 'sqlite3') return date;
  return date.toISOString().replace('T', ' ').replace('Z', '');
}
