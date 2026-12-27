import { and, asc, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  automationExecutionLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  organizations,
} from './schema.ts';
import { sanitizeText } from '../lib/validation.ts';

export const SUPPORTED_SCHEDULE_TYPES = new Set([
  'datetime',
  'once',
  'daily',
  'weekly',
  'monthly',
]);

export const DEFAULT_SCHEDULE_EVAL_BATCH_LIMIT = 15;
export const HARD_SCHEDULE_EVAL_BATCH_LIMIT = 50;
export const DEFAULT_SCHEDULE_EVAL_BUDGET_MS = 2_500;
export const HARD_SCHEDULE_EVAL_BUDGET_MS = 5_000;
export const DEFAULT_SCHEDULE_ORG_HOURLY_QUOTA = 250;

export type NormalizedScheduleType = 'datetime' | 'daily' | 'weekly' | 'monthly';

export type ParsedScheduleSpec =
  | {
      valid: true;
      scheduleType: NormalizedScheduleType;
      timeZone: string;
      // For datetime
      runAtDate?: Date;
      // For recurring
      hour?: number;
      minute?: number;
      second?: number;
      daysOfWeek?: number[]; // 0 (Sun) .. 6 (Sat)
      dayOfMonth?: number | 'last';
      monthEndPolicy?: 'clamp' | 'skip';
    }
  | {
      valid: false;
      reason: string;
      message: string;
    };

export interface ScheduleEvaluationSummary {
  evaluatedCount: number;
  enqueuedCount: number;
  duplicateSkippedCount: number;
  invalidCount: number;
  inactiveSkippedCount: number;
  quotaSkippedCount: number;
  lockedSkippedCount: number;
  budgetExhausted: boolean;
  durationMs: number;
}

const WEEKDAY_NAME_MAP: Readonly<Record<string, number>> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const WEEKDAY_SHORT_EN_MAP: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function validateIanaTimezone(
  rawTz: unknown
): { valid: true; timeZone: string } | { valid: false; message: string } {
  if (typeof rawTz !== 'string' || !rawTz.trim()) {
    return { valid: false, message: 'Timezone must be a non-empty IANA timezone string.' };
  }
  const cleanTz = rawTz.trim();
  if (cleanTz.length > 64) {
    return { valid: false, message: 'Timezone identifier exceeds 64 characters.' };
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: cleanTz });
    return { valid: true, timeZone: cleanTz };
  } catch {
    return { valid: false, message: `Invalid IANA timezone '${cleanTz}'.` };
  }
}

export function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number;
}

export function getZonedParts(utcMs: number, timeZone: string): ZonedParts {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let dayOfWeek = 0;

  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value);
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
    else if (part.type === 'weekday') {
      dayOfWeek = WEEKDAY_SHORT_EN_MAP[part.value] ?? 0;
    }
  }
  if (hour === 24) hour = 0;
  return { year, month, day, hour, minute, second, dayOfWeek };
}

function getTimezoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = getZonedParts(utcMs, timeZone);
  const wallAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const baseUtcSecMs = Math.floor(utcMs / 1000) * 1000;
  return wallAsUtcMs - baseUtcSecMs;
}

export function zonedWallClockToUtcDate(
  wall: { year: number; month: number; day: number; hour: number; minute: number; second?: number },
  timeZone: string
): Date {
  const second = wall.second ?? 0;
  const naiveUtcMs = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, second, 0);
  if (timeZone === 'UTC' || timeZone === 'Etc/UTC' || timeZone === 'GMT') {
    return new Date(naiveUtcMs);
  }
  const offset1 = getTimezoneOffsetMs(naiveUtcMs, timeZone);
  const candidate1 = naiveUtcMs - offset1;
  const offset2 = getTimezoneOffsetMs(candidate1, timeZone);
  const candidate2 = naiveUtcMs - offset2;
  const offset3 = getTimezoneOffsetMs(candidate2, timeZone);
  return new Date(naiveUtcMs - offset3);
}

function addCalendarDays(year: number, month: number, day: number, deltaDays: number) {
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function addCalendarMonths(year: number, month: number, deltaMonths: number) {
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  return {
    year: Math.floor(totalMonths / 12),
    month: (totalMonths % 12) + 1,
  };
}

function parseStrictNonNegativeInt(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function parseTimeString(raw: string): { hour: number; minute: number; second: number } | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] !== undefined ? Number(match[3]) : 0;
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  return { hour, minute, second };
}

function parseDayOfWeekToken(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0 || raw > 7) return null;
    return raw === 7 ? 0 : raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n < 0 || n > 7) return null;
      return n === 7 ? 0 : n;
    }
    if (trimmed in WEEKDAY_NAME_MAP) {
      return WEEKDAY_NAME_MAP[trimmed];
    }
  }
  return null;
}

function parseCronDowField(dowField: string): number[] | null {
  const trimmed = dowField.trim();
  if (!trimmed || trimmed === '*') return null;
  const result = new Set<number>();

  for (const segment of trimmed.split(',')) {
    const cleanSeg = segment.trim();
    if (!cleanSeg) return null;
    if (cleanSeg.includes('-')) {
      const bounds = cleanSeg.split('-');
      if (bounds.length !== 2) return null;
      const start = parseDayOfWeekToken(bounds[0]);
      const end = parseDayOfWeekToken(bounds[1]);
      if (start === null || end === null || start > end) return null;
      for (let d = start; d <= end; d++) {
        result.add(d === 7 ? 0 : d);
      }
    } else {
      const d = parseDayOfWeekToken(cleanSeg);
      if (d === null) return null;
      result.add(d);
    }
  }

  return result.size > 0 ? Array.from(result).sort((a, b) => a - b) : null;
}

function parseExplicitDatetimeInput(raw: unknown, timeZone: string): Date | null {
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? new Date(raw.getTime()) : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Explicit UTC or numeric offset ISO string
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const datePartMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(
      trimmed
    );
    if (!datePartMatch) return null;
    const y = Number(datePartMatch[1]);
    const m = Number(datePartMatch[2]);
    const d = Number(datePartMatch[3]);
    const hh = Number(datePartMatch[4]);
    const mm = Number(datePartMatch[5]);
    const ss = datePartMatch[6] !== undefined ? Number(datePartMatch[6]) : 0;
    if (!isValidCalendarDate(y, m, d) || hh > 23 || mm > 59 || ss > 59) {
      return null;
    }
    const parsed = new Date(trimmed);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }

  // Naive local datetime in the organization/trigger IANA timezone: YYYY-MM-DD[T ]HH:MM[:SS]
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!localMatch) return null;
  const year = Number(localMatch[1]);
  const month = Number(localMatch[2]);
  const day = Number(localMatch[3]);
  const hour = Number(localMatch[4]);
  const minute = Number(localMatch[5]);
  const second = localMatch[6] !== undefined ? Number(localMatch[6]) : 0;
  if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  return zonedWallClockToUtcDate({ year, month, day, hour, minute, second }, timeZone);
}

export function normalizeScheduleType(
  rawScheduleType: unknown,
  rawEventType?: unknown
): NormalizedScheduleType | null {
  const candidate =
    typeof rawScheduleType === 'string' && rawScheduleType.trim()
      ? rawScheduleType.trim().toLowerCase()
      : typeof rawEventType === 'string' && rawEventType.trim()
        ? rawEventType.trim().toLowerCase()
        : '';

  const stripped = candidate.startsWith('schedule.') ? candidate.slice('schedule.'.length) : candidate;
  if (stripped === 'once' || stripped === 'datetime') return 'datetime';
  if (stripped === 'daily') return 'daily';
  if (stripped === 'weekly') return 'weekly';
  if (stripped === 'monthly') return 'monthly';
  return null;
}

export function parseTriggerScheduleSpec(params: {
  scheduleType?: unknown;
  eventType?: unknown;
  cronExpression?: unknown;
  configJson?: unknown;
  existingNextRunAt?: Date | null;
  lastTriggeredAt?: Date | null;
  organizationTimezone?: unknown;
}): ParsedScheduleSpec {
  const normalizedType = normalizeScheduleType(params.scheduleType, params.eventType);
  if (!normalizedType) {
    return {
      valid: false,
      reason: 'UNSUPPORTED_SCHEDULE_TYPE',
      message: 'Trigger scheduleType is missing or not one of datetime, daily, weekly, or monthly.',
    };
  }

  let config: Record<string, any> = {};
  if (typeof params.configJson === 'string') {
    try {
      const parsed = JSON.parse(params.configJson || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          valid: false,
          reason: 'INVALID_CONFIG_JSON',
          message: 'Trigger configJson must be a JSON object.',
        };
      }
      config = parsed;
    } catch {
      return {
        valid: false,
        reason: 'INVALID_CONFIG_JSON',
        message: 'Trigger configJson contains malformed JSON.',
      };
    }
  } else if (params.configJson && typeof params.configJson === 'object' && !Array.isArray(params.configJson)) {
    config = params.configJson as Record<string, any>;
  }

  // Validate timezone explicitly without silent fallback to UTC when an invalid timezone is provided
  const rawTriggerTz = config.timezone ?? config.timeZone;
  let resolvedTimeZone: string;
  if (rawTriggerTz !== undefined && rawTriggerTz !== null) {
    const tzCheck = validateIanaTimezone(rawTriggerTz);
    if (!tzCheck.valid) {
      return {
        valid: false,
        reason: 'INVALID_TIMEZONE',
        message: tzCheck.message,
      };
    }
    resolvedTimeZone = tzCheck.timeZone;
  } else {
    const orgTzCheck = validateIanaTimezone(params.organizationTimezone);
    if (!orgTzCheck.valid) {
      return {
        valid: false,
        reason: 'INVALID_ORGANIZATION_TIMEZONE',
        message: orgTzCheck.message,
      };
    }
    resolvedTimeZone = orgTzCheck.timeZone;
  }

  const rawCron =
    typeof params.cronExpression === 'string' && params.cronExpression.trim()
      ? params.cronExpression.trim()
      : typeof config.scheduleCron === 'string' && config.scheduleCron.trim()
        ? config.scheduleCron.trim()
        : null;

  // 1. One-time specific date/time schedule
  if (normalizedType === 'datetime') {
    const explicitDtRaw = config.runAt ?? config.datetime ?? config.scheduledAt ?? config.dateTime;
    if (explicitDtRaw !== undefined && explicitDtRaw !== null && explicitDtRaw !== '') {
      const dt = parseExplicitDatetimeInput(explicitDtRaw, resolvedTimeZone);
      if (!dt) {
        return {
          valid: false,
          reason: 'INVALID_DATETIME',
          message: 'Invalid datetime format or non-existent calendar date in trigger config.',
        };
      }
      return {
        valid: true,
        scheduleType: 'datetime',
        timeZone: resolvedTimeZone,
        runAtDate: dt,
      };
    }

    if (rawCron) {
      const dtFromCron = parseExplicitDatetimeInput(rawCron, resolvedTimeZone);
      if (!dtFromCron) {
        return {
          valid: false,
          reason: 'INVALID_DATETIME',
          message: 'Invalid datetime cronExpression for schedule.datetime trigger.',
        };
      }
      return {
        valid: true,
        scheduleType: 'datetime',
        timeZone: resolvedTimeZone,
        runAtDate: dtFromCron,
      };
    }

    if (
      params.existingNextRunAt instanceof Date &&
      Number.isFinite(params.existingNextRunAt.getTime()) &&
      !params.lastTriggeredAt
    ) {
      return {
        valid: true,
        scheduleType: 'datetime',
        timeZone: resolvedTimeZone,
        runAtDate: new Date(params.existingNextRunAt.getTime()),
      };
    }

    return {
      valid: false,
      reason: 'MISSING_DATETIME',
      message: 'schedule.datetime trigger is missing a valid target datetime.',
    };
  }

  // Helper to resolve explicit time of day from config (strict: never invent a default hour/minute)
  const parseConfigTimeOfDay = (): { hour: number; minute: number; second: number } | null => {
    const rawTime = config.time ?? config.at;
    if (typeof rawTime === 'string' && rawTime.trim()) {
      return parseTimeString(rawTime);
    }
    if (rawTime !== undefined && rawTime !== null) {
      return null;
    }
    if (config.hour !== undefined) {
      if (typeof config.hour !== 'number' || !Number.isInteger(config.hour) || config.hour < 0 || config.hour > 23) {
        return null;
      }
      const minute = config.minute === undefined ? 0 : config.minute;
      const second = config.second === undefined ? 0 : config.second;
      if (
        typeof minute !== 'number' ||
        !Number.isInteger(minute) ||
        minute < 0 ||
        minute > 59 ||
        typeof second !== 'number' ||
        !Number.isInteger(second) ||
        second < 0 ||
        second > 59
      ) {
        return null;
      }
      return { hour: config.hour, minute, second };
    }
    return null;
  };

  // 2. Recurring Daily Schedule
  if (normalizedType === 'daily') {
    if (rawCron) {
      const fields = rawCron.split(/\s+/);
      if (fields.length !== 5) {
        return {
          valid: false,
          reason: 'INVALID_CRON_EXPRESSION',
          message: 'Daily cronExpression must have 5 space-separated fields (min hour * * *).',
        };
      }
      const [minStr, hourStr, domStr, monStr, dowStr] = fields;
      const minute = parseStrictNonNegativeInt(minStr, 0, 59);
      const hour = parseStrictNonNegativeInt(hourStr, 0, 23);
      if (minute === null || hour === null || domStr !== '*' || monStr !== '*' || dowStr !== '*') {
        return {
          valid: false,
          reason: 'INVALID_DAILY_CRON',
          message: 'Daily cronExpression must specify exact integer minute/hour and wildcard date fields (* * *).',
        };
      }
      return {
        valid: true,
        scheduleType: 'daily',
        timeZone: resolvedTimeZone,
        hour,
        minute,
        second: 0,
      };
    }

    const tod = parseConfigTimeOfDay();
    if (!tod) {
      return {
        valid: false,
        reason: 'MISSING_OR_INVALID_DAILY_TIME',
        message: 'Daily schedule requires an explicit valid time (HH:MM) or integer hour/minute or 5-field cron.',
      };
    }
    return {
      valid: true,
      scheduleType: 'daily',
      timeZone: resolvedTimeZone,
      hour: tod.hour,
      minute: tod.minute,
      second: tod.second,
    };
  }

  // 3. Recurring Weekly Schedule
  if (normalizedType === 'weekly') {
    if (rawCron) {
      const fields = rawCron.split(/\s+/);
      if (fields.length !== 5) {
        return {
          valid: false,
          reason: 'INVALID_CRON_EXPRESSION',
          message: 'Weekly cronExpression must have 5 space-separated fields (min hour * * dow).',
        };
      }
      const [minStr, hourStr, domStr, monStr, dowStr] = fields;
      const minute = parseStrictNonNegativeInt(minStr, 0, 59);
      const hour = parseStrictNonNegativeInt(hourStr, 0, 23);
      const daysOfWeek = parseCronDowField(dowStr);
      if (minute === null || hour === null || domStr !== '*' || monStr !== '*' || !daysOfWeek) {
        return {
          valid: false,
          reason: 'INVALID_WEEKLY_CRON',
          message: 'Weekly cronExpression must specify exact minute/hour, *, *, and valid day-of-week field.',
        };
      }
      return {
        valid: true,
        scheduleType: 'weekly',
        timeZone: resolvedTimeZone,
        hour,
        minute,
        second: 0,
        daysOfWeek,
      };
    }

    const tod = parseConfigTimeOfDay();
    if (!tod) {
      return {
        valid: false,
        reason: 'MISSING_OR_INVALID_WEEKLY_TIME',
        message: 'Weekly schedule requires an explicit valid time (HH:MM) or hour/minute.',
      };
    }

    const rawDays = config.daysOfWeek ?? config.weekdays ?? config.dayOfWeek ?? config.weekday;
    const rawList = Array.isArray(rawDays) ? rawDays : rawDays !== undefined && rawDays !== null ? [rawDays] : [];
    if (rawList.length === 0) {
      return {
        valid: false,
        reason: 'MISSING_WEEKLY_DAY',
        message: 'Weekly schedule requires at least one valid dayOfWeek or daysOfWeek.',
      };
    }
    const daySet = new Set<number>();
    for (const item of rawList) {
      const parsed = parseDayOfWeekToken(item);
      if (parsed === null) {
        return {
          valid: false,
          reason: 'INVALID_WEEKLY_DAY',
          message: `Invalid weekly day specifier '${String(item)}'.`,
        };
      }
      daySet.add(parsed);
    }

    return {
      valid: true,
      scheduleType: 'weekly',
      timeZone: resolvedTimeZone,
      hour: tod.hour,
      minute: tod.minute,
      second: tod.second,
      daysOfWeek: Array.from(daySet).sort((a, b) => a - b),
    };
  }

  // 4. Recurring Monthly Schedule
  const monthEndPolicy: 'clamp' | 'skip' =
    config.monthEndPolicy === 'skip' ? 'skip' : 'clamp';

  if (rawCron) {
    const fields = rawCron.split(/\s+/);
    if (fields.length !== 5) {
      return {
        valid: false,
        reason: 'INVALID_CRON_EXPRESSION',
        message: 'Monthly cronExpression must have 5 space-separated fields (min hour dom * *).',
      };
    }
    const [minStr, hourStr, domStr, monStr, dowStr] = fields;
    const minute = parseStrictNonNegativeInt(minStr, 0, 59);
    const hour = parseStrictNonNegativeInt(hourStr, 0, 23);
    const cleanDom = domStr.trim().toUpperCase();
    const dayOfMonth: number | 'last' | null =
      cleanDom === 'L' ? 'last' : parseStrictNonNegativeInt(cleanDom, 1, 31);

    if (minute === null || hour === null || dayOfMonth === null || monStr !== '*' || dowStr !== '*') {
      return {
        valid: false,
        reason: 'INVALID_MONTHLY_CRON',
        message: 'Monthly cronExpression must specify exact minute/hour, valid day-of-month (1-31 or L), *, *.',
      };
    }
    return {
      valid: true,
      scheduleType: 'monthly',
      timeZone: resolvedTimeZone,
      hour,
      minute,
      second: 0,
      dayOfMonth,
      monthEndPolicy,
    };
  }

  const tod = parseConfigTimeOfDay();
  if (!tod) {
    return {
      valid: false,
      reason: 'MISSING_OR_INVALID_MONTHLY_TIME',
      message: 'Monthly schedule requires an explicit valid time (HH:MM) or hour/minute.',
    };
  }

  const rawDom = config.dayOfMonth ?? config.day;
  let dayOfMonth: number | 'last' | null = null;
  if (typeof rawDom === 'string' && (rawDom.trim().toLowerCase() === 'last' || rawDom.trim().toUpperCase() === 'L')) {
    dayOfMonth = 'last';
  } else if (typeof rawDom === 'number' && Number.isInteger(rawDom) && rawDom >= 1 && rawDom <= 31) {
    dayOfMonth = rawDom;
  } else if (typeof rawDom === 'string' && /^\d+$/.test(rawDom.trim())) {
    dayOfMonth = parseStrictNonNegativeInt(rawDom.trim(), 1, 31);
  }

  if (dayOfMonth === null) {
    return {
      valid: false,
      reason: 'INVALID_MONTHLY_DAY',
      message: 'Monthly schedule requires dayOfMonth (integer 1-31 or "last").',
    };
  }

  return {
    valid: true,
    scheduleType: 'monthly',
    timeZone: resolvedTimeZone,
    hour: tod.hour,
    minute: tod.minute,
    second: tod.second,
    dayOfMonth,
    monthEndPolicy,
  };
}

/**
 * Calculates the next scheduled UTC Date strictly after `afterMs` (guaranteeing conservative
 * progression across missed runs without catch-up storms).
 * For `datetime`, returns `runAtDate` for initial registration if `!hasAlreadyTriggered`, or `null` after firing.
 */
export function computeNextOccurrenceAfter(
  spec: Extract<ParsedScheduleSpec, { valid: true }>,
  afterDate: Date,
  options?: { isInitialRegistration?: boolean; hasAlreadyTriggered?: boolean }
): Date | null {
  const afterMs = afterDate.getTime();

  if (spec.scheduleType === 'datetime') {
    if (!spec.runAtDate) return null;
    if (options?.isInitialRegistration && !options?.hasAlreadyTriggered) {
      return new Date(spec.runAtDate.getTime());
    }
    return null;
  }

  const hour = spec.hour ?? 0;
  const minute = spec.minute ?? 0;
  const second = spec.second ?? 0;
  const startParts = getZonedParts(afterMs, spec.timeZone);

  if (spec.scheduleType === 'daily') {
    for (let offset = 0; offset <= 3; offset++) {
      const cal = addCalendarDays(startParts.year, startParts.month, startParts.day, offset);
      const candidate = zonedWallClockToUtcDate(
        { year: cal.year, month: cal.month, day: cal.day, hour, minute, second },
        spec.timeZone
      );
      if (candidate.getTime() > afterMs) {
        return candidate;
      }
    }
    return null;
  }

  if (spec.scheduleType === 'weekly') {
    const allowedDays = new Set(spec.daysOfWeek || []);
    if (allowedDays.size === 0) return null;
    for (let offset = 0; offset <= 14; offset++) {
      const cal = addCalendarDays(startParts.year, startParts.month, startParts.day, offset);
      const candidate = zonedWallClockToUtcDate(
        { year: cal.year, month: cal.month, day: cal.day, hour, minute, second },
        spec.timeZone
      );
      const candidateParts = getZonedParts(candidate.getTime(), spec.timeZone);
      if (allowedDays.has(candidateParts.dayOfWeek) && candidate.getTime() > afterMs) {
        return candidate;
      }
    }
    return null;
  }

  // Monthly
  const targetDay = spec.dayOfMonth ?? 1;
  const policy = spec.monthEndPolicy ?? 'clamp';
  for (let monthOffset = 0; monthOffset <= 60; monthOffset++) {
    const ym = addCalendarMonths(startParts.year, startParts.month, monthOffset);
    const dim = daysInCalendarMonth(ym.year, ym.month);
    let resolvedDay: number;
    if (targetDay === 'last') {
      resolvedDay = dim;
    } else if (policy === 'skip') {
      if (targetDay > dim) continue;
      resolvedDay = targetDay;
    } else {
      resolvedDay = Math.min(targetDay, dim);
    }

    const candidate = zonedWallClockToUtcDate(
      { year: ym.year, month: ym.month, day: resolvedDay, hour, minute, second },
      spec.timeZone
    );
    if (candidate.getTime() > afterMs) {
      return candidate;
    }
  }
  return null;
}

export function computeInitialScheduleNextRunAt(params: {
  scheduleType?: unknown;
  eventType?: unknown;
  cronExpression?: unknown;
  configJson?: unknown;
  organizationTimezone?: unknown;
  isActive: boolean;
  lastTriggeredAt?: Date | null;
  existingNextRunAt?: Date | null;
  now?: Date;
}): { valid: boolean; nextRunAt: Date | null; reason?: string } {
  if (!params.isActive) {
    return { valid: true, nextRunAt: null };
  }

  const normalizedType = normalizeScheduleType(params.scheduleType, params.eventType);
  if (!normalizedType) {
    return { valid: false, nextRunAt: null, reason: 'UNSUPPORTED_SCHEDULE_TYPE' };
  }

  const parsed = parseTriggerScheduleSpec({
    scheduleType: normalizedType,
    eventType: params.eventType,
    cronExpression: params.cronExpression,
    configJson: params.configJson,
    organizationTimezone: params.organizationTimezone,
    existingNextRunAt: params.existingNextRunAt,
    lastTriggeredAt: params.lastTriggeredAt,
  });

  if (!parsed.valid) {
    return { valid: false, nextRunAt: null, reason: parsed.reason };
  }

  const now = params.now ?? new Date();
  const nextRunAt = computeNextOccurrenceAfter(parsed, now, {
    isInitialRegistration: true,
    hasAlreadyTriggered: Boolean(params.lastTriggeredAt),
  });
  return { valid: true, nextRunAt };
}

function parseRawDbTimestamp(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const normalized =
      !trimmed.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(trimmed)
        ? `${trimmed.replace(' ', 'T')}Z`
        : trimmed;
    const d = new Date(normalized);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

function mapRawTriggerRow(row: Record<string, any>): typeof automationTriggers.$inferSelect {
  return {
    id: Number(row.id),
    organizationId: Number(row.organization_id),
    workflowId: Number(row.workflow_id),
    triggerType: String(row.trigger_type),
    eventType: String(row.event_type),
    scheduleType: row.schedule_type ? String(row.schedule_type) : null,
    cronExpression: row.cron_expression ? String(row.cron_expression) : null,
    nextRunAt: parseRawDbTimestamp(row.next_run_at),
    lastTriggeredAt: parseRawDbTimestamp(row.last_triggered_at),
    configJson: String(row.config_json ?? '{}'),
    isActive: Boolean(row.is_active),
    createdAt: parseRawDbTimestamp(row.created_at) ?? new Date(),
  };
}

export function buildLockDueTriggerSql(params: { triggerId: number; cutoffRunAt: Date }) {
  const cutoffIso = params.cutoffRunAt.toISOString();
  return sql`
    SELECT
      id,
      organization_id,
      workflow_id,
      trigger_type,
      event_type,
      schedule_type,
      cron_expression,
      next_run_at,
      last_triggered_at,
      config_json,
      is_active,
      created_at
    FROM automation_triggers
    WHERE id = ${params.triggerId}
      AND trigger_type = 'schedule'
      AND is_active = true
      AND next_run_at IS NOT NULL
      AND next_run_at <= ${cutoffIso}::timestamp
    FOR UPDATE SKIP LOCKED
  `;
}

/**
 * Bounded, duplicate-safe evaluator for due automation_triggers (`schedule.*`).
 * Designed to run inside runBoundedWorkerTick() without any autonomous polling loop.
 */
export async function evaluateDueScheduleTriggers(options?: {
  maxTriggers?: number;
  maxDurationMs?: number;
  nowFn?: () => number;
  shouldStop?: () => boolean;
  afterEnqueueBeforeTriggerUpdateHook?: (ctx: {
    triggerId: number;
    executionId: number;
    jobId: number;
    occurrenceKey: string;
  }) => Promise<void>;
}): Promise<ScheduleEvaluationSummary> {
  const nowFn = options?.nowFn || Date.now;
  const startMs = nowFn();
  const maxTriggers = Math.max(
    1,
    Math.min(
      Math.floor(options?.maxTriggers ?? DEFAULT_SCHEDULE_EVAL_BATCH_LIMIT),
      HARD_SCHEDULE_EVAL_BATCH_LIMIT
    )
  );
  const maxDurationMs = Math.max(
    1,
    Math.min(
      Math.floor(options?.maxDurationMs ?? DEFAULT_SCHEDULE_EVAL_BUDGET_MS),
      HARD_SCHEDULE_EVAL_BUDGET_MS
    )
  );

  const summary: ScheduleEvaluationSummary = {
    evaluatedCount: 0,
    enqueuedCount: 0,
    duplicateSkippedCount: 0,
    invalidCount: 0,
    inactiveSkippedCount: 0,
    quotaSkippedCount: 0,
    lockedSkippedCount: 0,
    budgetExhausted: false,
    durationMs: 0,
  };

  if (options?.shouldStop?.()) {
    summary.durationMs = Math.max(0, nowFn() - startMs);
    return summary;
  }

  const cutoffNow = new Date(nowFn());

  // Snapshot bounded batch of due active schedule trigger candidates
  const candidateTriggers = await db
    .select({ id: automationTriggers.id })
    .from(automationTriggers)
    .where(
      and(
        eq(automationTriggers.triggerType, 'schedule'),
        eq(automationTriggers.isActive, true),
        isNotNull(automationTriggers.nextRunAt),
        lte(automationTriggers.nextRunAt, cutoffNow)
      )
    )
    .orderBy(asc(automationTriggers.nextRunAt), asc(automationTriggers.id))
    .limit(maxTriggers);

  for (const candidate of candidateTriggers) {
    if (options?.shouldStop?.()) {
      break;
    }
    if (nowFn() - startMs >= maxDurationMs) {
      summary.budgetExhausted = true;
      break;
    }

    const evalNowMs = nowFn();
    const evalNow = new Date(evalNowMs);

    const outcome = await db.transaction(async (tx) => {
      const lockRes = (await tx.execute(
        buildLockDueTriggerSql({
          triggerId: candidate.id,
          cutoffRunAt: evalNow,
        })
      )) as { rows?: Array<Record<string, any>> };

      const rawRow = lockRes?.rows?.[0];
      if (!rawRow) {
        return { kind: 'locked_or_advanced' as const };
      }

      const trigger = mapRawTriggerRow(rawRow);
      const occurrenceAt = trigger.nextRunAt;
      if (!occurrenceAt) {
        return { kind: 'locked_or_advanced' as const };
      }

      // Check workflow ownership and active status
      const [workflow] = await tx
        .select()
        .from(automationWorkflows)
        .where(
          and(
            eq(automationWorkflows.id, trigger.workflowId),
            eq(automationWorkflows.organizationId, trigger.organizationId)
          )
        );

      if (!workflow || !workflow.isActive || workflow.status !== 'active') {
        await tx
          .update(automationTriggers)
          .set({ isActive: false })
          .where(eq(automationTriggers.id, trigger.id));
        return { kind: 'inactive_workflow' as const };
      }

      // Verify organization exists & is not suspended
      const [org] = await tx
        .select({
          id: organizations.id,
          timezone: organizations.timezone,
          isSuspended: organizations.isSuspended,
        })
        .from(organizations)
        .where(eq(organizations.id, trigger.organizationId));

      if (!org || org.isSuspended) {
        return { kind: 'suspended_org' as const };
      }

      // Safely neutralize and deactivate out-of-scope schedule trigger subtypes without errors or tight loops
      const rawType = String(trigger.scheduleType || trigger.eventType || '').toLowerCase();
      const strippedType = rawType.startsWith('schedule.') ? rawType.slice('schedule.'.length) : rawType;
      if (!SUPPORTED_SCHEDULE_TYPES.has(strippedType)) {
        await tx
          .update(automationTriggers)
          .set({
            isActive: false,
            nextRunAt: null,
          })
          .where(eq(automationTriggers.id, trigger.id));

        await tx.insert(auditLogs).values({
          organizationId: trigger.organizationId,
          actorEmail: 'automation-scheduler@nexora.ai',
          action: 'automation.schedule.unsupported_deactivated',
          entityType: 'automation_trigger',
          entityId: String(trigger.id),
          metadataJson: JSON.stringify({
            workflowId: trigger.workflowId,
            scheduleType: trigger.scheduleType,
            eventType: trigger.eventType,
            reason: 'UNSUPPORTED_SCHEDULE_TYPE',
          }),
        });

        return { kind: 'unsupported_subtype' as const };
      }

      const parsedSpec = parseTriggerScheduleSpec({
        scheduleType: trigger.scheduleType,
        eventType: trigger.eventType,
        cronExpression: trigger.cronExpression,
        configJson: trigger.configJson,
        existingNextRunAt: trigger.nextRunAt,
        lastTriggeredAt: trigger.lastTriggeredAt,
        organizationTimezone: org.timezone,
      });

      if (!parsedSpec.valid) {
        // Disable & clear nextRunAt so invalid schedules cannot spin on subsequent ticks
        await tx
          .update(automationTriggers)
          .set({
            isActive: false,
            nextRunAt: null,
          })
          .where(eq(automationTriggers.id, trigger.id));

        await tx.insert(auditLogs).values({
          organizationId: trigger.organizationId,
          actorEmail: 'automation-scheduler@nexora.ai',
          action: 'automation.schedule.invalid',
          entityType: 'automation_trigger',
          entityId: String(trigger.id),
          metadataJson: JSON.stringify({
            workflowId: workflow.id,
            reason: parsedSpec.reason,
            message: sanitizeText(parsedSpec.message, 300),
          }),
        });

        return { kind: 'invalid' as const };
      }

      // Compute next occurrence conservatively strictly after max(evalNow, occurrenceAt)
      const advanceAnchorMs = Math.max(evalNowMs, occurrenceAt.getTime());
      const nextOccurrence = computeNextOccurrenceAfter(
        parsedSpec,
        new Date(advanceAnchorMs),
        {
          isInitialRegistration: false,
          hasAlreadyTriggered: true,
        }
      );

      // Hourly org & workflow quota checks (match publishBusinessEvent protections)
      const oneHourAgo = new Date(evalNowMs - 3600_000);
      const recentExecs = await tx
        .select({ id: automationExecutions.id, workflowId: automationExecutions.workflowId })
        .from(automationExecutions)
        .where(
          and(
            eq(automationExecutions.organizationId, trigger.organizationId),
            gte(automationExecutions.createdAt, oneHourAgo)
          )
        );

      const wfRecentCount = recentExecs.filter((e) => e.workflowId === workflow.id).length;
      const wfHourlyLimit = Math.max(1, workflow.maxExecutionsPerHour || 100);
      if (recentExecs.length >= DEFAULT_SCHEDULE_ORG_HOURLY_QUOTA || wfRecentCount >= wfHourlyLimit) {
        await tx
          .update(automationTriggers)
          .set({
            nextRunAt: parsedSpec.scheduleType === 'datetime' ? null : nextOccurrence,
            isActive: parsedSpec.scheduleType === 'datetime' ? false : true,
          })
          .where(eq(automationTriggers.id, trigger.id));
        return { kind: 'quota_exceeded' as const };
      }

      // Deterministic occurrence key protected by unique index (organization_id, idempotency_key)
      const occurrenceKey = `sched:trig:${trigger.id}:at:${occurrenceAt.toISOString()}`;
      const payloadJson = JSON.stringify({
        scheduleType: parsedSpec.scheduleType,
        triggerId: trigger.id,
        scheduledFor: occurrenceAt.toISOString(),
        triggeredAt: evalNow.toISOString(),
        timezone: parsedSpec.timeZone,
        _organizationId: trigger.organizationId,
        _triggerEvent: trigger.eventType,
        _recursionDepth: 0,
      });

      const insertedExecs = await tx
        .insert(automationExecutions)
        .values({
          organizationId: trigger.organizationId,
          workflowId: workflow.id,
          workflowVersion: workflow.currentVersion || 1,
          triggerEvent: trigger.eventType,
          triggerSourceId: `schedule:${trigger.id}:${occurrenceAt.toISOString()}`,
          status: 'pending',
          idempotencyKey: occurrenceKey,
          recursionDepth: 0,
          payloadJson,
        })
        .onConflictDoNothing({
          target: [automationExecutions.organizationId, automationExecutions.idempotencyKey],
        })
        .returning();

      if (insertedExecs.length === 0) {
        // Occurrence already recorded earlier (e.g. previous partial state or overlapping tick):
        // advance nextRunAt without creating a second execution or job.
        await tx
          .update(automationTriggers)
          .set({
            nextRunAt: parsedSpec.scheduleType === 'datetime' ? null : nextOccurrence,
            isActive: parsedSpec.scheduleType === 'datetime' ? false : true,
          })
          .where(eq(automationTriggers.id, trigger.id));

        return { kind: 'duplicate' as const };
      }

      const createdExec = insertedExecs[0];
      const [createdJob] = await tx
        .insert(automationJobs)
        .values({
          organizationId: trigger.organizationId,
          executionId: createdExec.id,
          workflowId: workflow.id,
          jobType: 'scheduled_trigger',
          status: 'queued',
          idempotencyKey: `job:${occurrenceKey}`,
          payloadJson,
          runAt: evalNow,
          maxAttempts: workflow.retryLimit || 3,
          timeoutSeconds: workflow.timeoutSeconds || 60,
        })
        .returning();

      await tx.insert(automationExecutionLogs).values({
        organizationId: trigger.organizationId,
        executionId: createdExec.id,
        level: 'info',
        message: `Scheduled workflow '${workflow.name}' (${parsedSpec.scheduleType}) enqueued for ${occurrenceAt.toISOString()}.`,
        metadataJson: JSON.stringify({
          triggerId: trigger.id,
          scheduleType: parsedSpec.scheduleType,
          timezone: parsedSpec.timeZone,
          nextRunAt: nextOccurrence ? nextOccurrence.toISOString() : null,
        }),
      });

      if (options?.afterEnqueueBeforeTriggerUpdateHook) {
        await options.afterEnqueueBeforeTriggerUpdateHook({
          triggerId: trigger.id,
          executionId: createdExec.id,
          jobId: createdJob.id,
          occurrenceKey,
        });
      }

      await tx
        .update(automationTriggers)
        .set({
          lastTriggeredAt: evalNow,
          nextRunAt: parsedSpec.scheduleType === 'datetime' ? null : nextOccurrence,
          isActive: parsedSpec.scheduleType === 'datetime' ? false : true,
        })
        .where(eq(automationTriggers.id, trigger.id));

      return { kind: 'enqueued' as const };
    });

    if (outcome.kind === 'locked_or_advanced') {
      summary.lockedSkippedCount += 1;
      continue;
    }

    summary.evaluatedCount += 1;
    if (outcome.kind === 'enqueued') {
      summary.enqueuedCount += 1;
    } else if (outcome.kind === 'duplicate') {
      summary.duplicateSkippedCount += 1;
    } else if (outcome.kind === 'invalid') {
      summary.invalidCount += 1;
    } else if (outcome.kind === 'inactive_workflow' || outcome.kind === 'suspended_org' || outcome.kind === 'unsupported_subtype') {
      summary.inactiveSkippedCount += 1;
    } else if (outcome.kind === 'quota_exceeded') {
      summary.quotaSkippedCount += 1;
    }
  }

  summary.durationMs = Math.max(0, nowFn() - startMs);
  return summary;
}
