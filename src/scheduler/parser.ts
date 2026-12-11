import { Schedule, RecurrencePattern } from './types';

export interface ParsedSchedule {
  schedule: Schedule;
  isValid: boolean;
  error?: string;
}

/**
 * Parses simple schedule strings into full Schedule objects
 *
 * Supported formats:
 * - 'daily@07:00' → daily at 7 AM
 * - 'weekly@monday@09:00' → weekly on Monday at 9 AM
 * - 'monthly@1@10:00' → monthly on 1st day at 10 AM
 * - 'hourly' → every hour
 * - '@15:30' → once today at 3:30 PM
 * - 'once@2024-12-25@10:00' → once on specific date
 * - 'after:5s' → run after 5 seconds delay
 * - 'after:30m' → run after 30 minutes delay
 * - 'after:2h' → run after 2 hours delay
 *
 * Dates and times are wall-clock values in `timezone` (an IANA name, default 'UTC'),
 * independent of the host machine's timezone. An unknown timezone is rejected.
 */
export function parseScheduleString(scheduleStr: string, timezone: string = 'UTC'): ParsedSchedule {
  try {
    // Check for empty or whitespace-only input first
    if (!scheduleStr || scheduleStr.trim() === '') {
      return {
        schedule: {} as Schedule,
        isValid: false,
        error: 'Empty schedule string',
      };
    }

    if (!isValidTimezone(timezone)) {
      return {
        schedule: {} as Schedule,
        isValid: false,
        error: `Invalid timezone: ${timezone}`,
      };
    }

    const trimmed = scheduleStr.trim().toLowerCase();

    // Handle 'after:Xs/m/h' format for delayed execution
    if (trimmed.startsWith('after:')) {
      return parseAfterDelay(trimmed, timezone);
    }

    const parts = trimmed.split('@');

    if (parts.length === 0) {
      return {
        schedule: {} as Schedule,
        isValid: false,
        error: 'Empty schedule string',
      };
    }

    const pattern = parts[0];

    // Handle different patterns
    switch (pattern) {
      case 'hourly':
        return parseHourly(timezone);

      case 'daily':
        if (parts.length < 2) {
          return {
            schedule: {} as Schedule,
            isValid: false,
            error: 'Daily schedule requires time (e.g., daily@07:00)',
          };
        }
        return parseDaily(parts[1], timezone);

      case 'weekly':
        if (parts.length < 3) {
          return {
            schedule: {} as Schedule,
            isValid: false,
            error: 'Weekly schedule requires day and time (e.g., weekly@monday@09:00)',
          };
        }
        return parseWeekly(parts[1], parts[2], timezone);

      case 'monthly':
        if (parts.length < 3) {
          return {
            schedule: {} as Schedule,
            isValid: false,
            error: 'Monthly schedule requires day and time (e.g., monthly@1@10:00)',
          };
        }
        return parseMonthly(parts[1], parts[2], timezone);

      case 'once':
        if (parts.length < 3) {
          return {
            schedule: {} as Schedule,
            isValid: false,
            error: 'Once schedule requires date and time (e.g., once@2024-12-25@10:00)',
          };
        }
        return parseOnce(parts[1], parts[2], timezone);

      case '':
        // Handle '@15:30' format (once today, where "today" is the date in the schedule's timezone)
        if (parts.length >= 2) {
          const now = zonedParts(new Date(), timezone);
          const today = `${now.year}-${pad2(now.month)}-${pad2(now.day)}`;
          return parseOnce(today, parts[1], timezone);
        }
        return {
          schedule: {} as Schedule,
          isValid: false,
          error: 'Invalid schedule format',
        };

      default:
        return {
          schedule: {} as Schedule,
          isValid: false,
          error: `Unknown schedule pattern: ${pattern}`,
        };
    }
  } catch (error) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Parse error: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

function parseHourly(timezone: string): ParsedSchedule {
  // Top of the next hour on the timezone's clock (matters for zones with a :30 or :45 offset)
  const now = zonedParts(new Date(), timezone);
  const nextHour = zonedTimeToDate(now.year, now.month, now.day, now.hour + 1, 0, timezone);

  return {
    schedule: {
      type: 'recurring',
      executeAt: nextHour,
      recurrence: {
        pattern: 'custom' as RecurrencePattern,
        interval: 1,
        customCron: '0 * * * *', // Every hour
      },
      timezone,
    },
    isValid: true,
  };
}

function parseDaily(timeStr: string, timezone: string): ParsedSchedule {
  const time = parseTime(timeStr);
  if (!time.isValid) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: time.error,
    };
  }

  // Today's date in the timezone at the given wall-clock time
  const today = zonedParts(new Date(), timezone);
  const executeAt = zonedTimeToDate(
    today.year,
    today.month,
    today.day,
    time.hours,
    time.minutes,
    timezone
  );

  return {
    schedule: {
      type: 'recurring',
      executeAt,
      recurrence: {
        pattern: 'daily' as RecurrencePattern,
        interval: 1,
      },
      timezone,
    },
    isValid: true,
  };
}

function parseWeekly(dayStr: string, timeStr: string, timezone: string): ParsedSchedule {
  const dayOfWeek = parseDayOfWeek(dayStr);
  if (dayOfWeek === -1) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Invalid day of week: ${dayStr}`,
    };
  }

  const time = parseTime(timeStr);
  if (!time.isValid) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: time.error,
    };
  }

  // Find next occurrence of this day
  const nextDate = getNextWeekday(dayOfWeek, time, timezone);

  return {
    schedule: {
      type: 'recurring',
      executeAt: nextDate,
      recurrence: {
        pattern: 'weekly' as RecurrencePattern,
        interval: 1,
        daysOfWeek: [dayOfWeek],
      },
      timezone,
    },
    isValid: true,
  };
}

function parseMonthly(dayStr: string, timeStr: string, timezone: string): ParsedSchedule {
  if (!/^\d{1,2}$/.test(dayStr)) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Invalid day of month: ${dayStr}`,
    };
  }

  const dayOfMonth = Number(dayStr);
  if (dayOfMonth < 1 || dayOfMonth > 31) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Invalid day of month: ${dayStr}`,
    };
  }

  const time = parseTime(timeStr);
  if (!time.isValid) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: time.error,
    };
  }

  // Find next occurrence of this day of month
  const nextDate = getNextMonthDay(dayOfMonth, time, timezone);

  return {
    schedule: {
      type: 'recurring',
      executeAt: nextDate,
      recurrence: {
        pattern: 'monthly' as RecurrencePattern,
        interval: 1,
        dayOfMonth,
      },
      timezone,
    },
    isValid: true,
  };
}

function parseOnce(dateStr: string, timeStr: string, timezone: string): ParsedSchedule {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dateMatch) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Invalid date: ${dateStr}`,
    };
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Invalid date: ${dateStr}`,
    };
  }

  const time = parseTime(timeStr);
  if (!time.isValid) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: time.error,
    };
  }

  // The date and time are wall-clock values in the schedule's timezone
  const finalDate = zonedTimeToDate(year, month, day, time.hours, time.minutes, timezone);

  return {
    schedule: {
      type: 'once',
      executeAt: finalDate,
      timezone,
    },
    isValid: true,
  };
}

/** A wall-clock time of day, not tied to any date or timezone yet */
type ParsedTime =
  | { isValid: true; hours: number; minutes: number }
  | { isValid: false; error: string };

function parseTime(timeStr: string): ParsedTime {
  const timeMatch = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  if (!timeMatch) {
    return {
      isValid: false,
      error: `Invalid time format: ${timeStr}. Use HH:MM format.`,
    };
  }

  const hours = parseInt(timeMatch[1]);
  const minutes = parseInt(timeMatch[2]);

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return {
      isValid: false,
      error: `Invalid time: ${timeStr}. Hours must be 0-23, minutes 0-59.`,
    };
  }

  return { isValid: true, hours, minutes };
}

/** Calendar date and wall-clock time as seen in a given timezone */
interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0=Sunday
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Read the calendar date and time that an instant has in the given timezone */
function zonedParts(date: Date, timezone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';

  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
    hour: Number(value('hour')),
    minute: Number(value('minute')),
    weekday: WEEKDAYS[value('weekday')] ?? 0,
  };
}

/** Offset of the timezone from UTC at the given instant, in milliseconds */
function timezoneOffsetMs(instantMs: number, timezone: string): number {
  const p = zonedParts(new Date(instantMs), timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  const truncated = instantMs - (((instantMs % 60000) + 60000) % 60000);
  return asUtc - truncated;
}

/**
 * Convert a wall-clock date and time in a timezone to the instant it names.
 * Fields may overflow (hour 24, day 32): they roll over like Date.UTC.
 * Around a DST change: a repeated time resolves to its first occurrence, and a time the
 * clocks skip resolves to the same distance past the change (02:30 in a 02:00-03:00 gap is 03:30).
 */
function zonedTimeToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string
): Date {
  const wallClockAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const dayMs = 24 * 60 * 60 * 1000;
  // Offsets a day before and after cover any single DST change around this wall-clock time
  const offsetBefore = timezoneOffsetMs(wallClockAsUtc - dayMs, timezone);
  const offsetAfter = timezoneOffsetMs(wallClockAsUtc + dayMs, timezone);

  const matches = (instant: number): boolean =>
    instant + timezoneOffsetMs(instant, timezone) === wallClockAsUtc;
  const candidates = [wallClockAsUtc - offsetBefore, wallClockAsUtc - offsetAfter]
    .filter(matches)
    .sort((a, b) => a - b);

  // No candidate means the clocks skipped this time: apply the offset from before the change
  return new Date(candidates[0] ?? wallClockAsUtc - offsetBefore);
}

function parseDayOfWeek(dayStr: string): number {
  const days: Record<string, number> = {
    sunday: 0,
    sun: 0,
    monday: 1,
    mon: 1,
    tuesday: 2,
    tue: 2,
    tues: 2,
    wednesday: 3,
    wed: 3,
    thursday: 4,
    thu: 4,
    thurs: 4,
    friday: 5,
    fri: 5,
    saturday: 6,
    sat: 6,
  };

  return days[dayStr.toLowerCase()] ?? -1;
}

function getNextWeekday(
  targetDay: number,
  time: { hours: number; minutes: number },
  timezone: string
): Date {
  const nowDate = new Date();
  const now = zonedParts(nowDate, timezone);

  let daysUntilTarget = targetDay - now.weekday;
  if (daysUntilTarget < 0) {
    daysUntilTarget += 7;
  }

  let nextDate = zonedTimeToDate(
    now.year,
    now.month,
    now.day + daysUntilTarget,
    time.hours,
    time.minutes,
    timezone
  );
  // Today is the target day but the time has already passed: go to next week
  if (nextDate <= nowDate) {
    nextDate = zonedTimeToDate(
      now.year,
      now.month,
      now.day + daysUntilTarget + 7,
      time.hours,
      time.minutes,
      timezone
    );
  }

  return nextDate;
}

/**
 * Get the last day of a given month (month is 1-12)
 */
function getLastDayOfMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of this month
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Clamp the target day to the last valid day of the month
 * This handles cases like scheduling for day 31 in months with fewer days
 */
function clampDayToMonth(targetDay: number, year: number, month: number): number {
  const lastDay = getLastDayOfMonth(year, month);
  return Math.min(targetDay, lastDay);
}

function getNextMonthDay(
  targetDay: number,
  time: { hours: number; minutes: number },
  timezone: string
): Date {
  const nowDate = new Date();
  const now = zonedParts(nowDate, timezone);

  // Clamp target day to valid day for current month
  const dayThisMonth = clampDayToMonth(targetDay, now.year, now.month);
  const thisMonth = zonedTimeToDate(
    now.year,
    now.month,
    dayThisMonth,
    time.hours,
    time.minutes,
    timezone
  );
  if (thisMonth > nowDate) {
    return thisMonth;
  }

  // Target day has passed this month, go to next month (clamped to its length)
  const nextYear = now.month === 12 ? now.year + 1 : now.year;
  const nextMonth = now.month === 12 ? 1 : now.month + 1;
  const dayNextMonth = clampDayToMonth(targetDay, nextYear, nextMonth);
  return zonedTimeToDate(nextYear, nextMonth, dayNextMonth, time.hours, time.minutes, timezone);
}

/**
 * Parse 'after:Xs/m/h' format for delayed execution
 * Examples:
 * - 'after:5s' → run after 5 seconds
 * - 'after:30m' → run after 30 minutes
 * - 'after:2h' → run after 2 hours
 */
function parseAfterDelay(delayStr: string, timezone: string): ParsedSchedule {
  // Remove 'after:' prefix
  const delayPart = delayStr.slice(6);

  // Parse number and unit
  const match = delayPart.match(/^(\d+)(s|m|h)$/);
  if (!match) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Invalid delay format: ${delayStr}. Use after:Xs, after:Xm, or after:Xh (e.g., after:5s, after:30m, after:2h)`,
    };
  }

  const value = parseInt(match[1]);
  const unit = match[2];

  if (value <= 0) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Delay value must be positive: ${delayStr}`,
    };
  }

  // Calculate delay in milliseconds
  let delayMs: number;
  switch (unit) {
    case 's':
      delayMs = value * 1000;
      break;
    case 'm':
      delayMs = value * 60 * 1000;
      break;
    case 'h':
      delayMs = value * 60 * 60 * 1000;
      break;
    default:
      return {
        schedule: {} as Schedule,
        isValid: false,
        error: `Unknown time unit: ${unit}`,
      };
  }

  // Calculate execution time
  const executeAt = new Date(Date.now() + delayMs);

  // A huge amount overflows: past Number.MAX_SAFE_INTEGER the delay loses precision (or is
  // Infinity), and past the largest representable date executeAt is an Invalid Date.
  if (!Number.isSafeInteger(delayMs) || isNaN(executeAt.getTime())) {
    return {
      schedule: {} as Schedule,
      isValid: false,
      error: `Delay is too large: ${delayStr}`,
    };
  }

  return {
    schedule: {
      type: 'once',
      executeAt,
      timezone,
      delayMs, // Store delay for reference
    } as Schedule,
    isValid: true,
  };
}
