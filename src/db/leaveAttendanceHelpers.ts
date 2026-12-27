import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  deriveOrgWorkingDays,
  isValidCalendarDate,
} from '../lib/attendanceModule.ts';
import { getTodayIsoDate } from '../lib/crmModule.ts';
import { resolveSafeTimezone } from '../lib/dashboardAnalytics.ts';
import { AppSecurityError } from '../lib/validation.ts';
import { attendance, attendanceBreaks, auditLogs } from './schema.ts';

export const MAX_LEAVE_RANGE_DAYS = 365;
export const LEAVE_ATTENDANCE_MARKER_PREFIX = 'Approved leave (#';

export interface ParsedLeaveDateRange {
  startDate: string;
  endDate: string;
  calendarDays: number;
}

export interface LeaveShiftScheduleInput {
  id?: number;
  name?: string | null;
  workDaysJson?: unknown;
}

export interface LeaveHolidayInput {
  id?: number;
  name?: string | null;
  date: string;
  isOptional?: boolean | null;
}

export interface EligibleLeaveDateResolution {
  allDates: string[];
  eligibleDates: string[];
  skippedHolidayDates: string[];
  skippedWeeklyOffDates: string[];
  hasConfiguredShifts: boolean;
  shiftSource: 'assigned_shift' | 'organization_fallback' | 'unconfigured';
  assignedShiftId: number | null;
}

export interface AttendanceProtectionInfo {
  isProtected: boolean;
  reason: 'worked_timestamps' | 'working_minutes' | 'worked_status' | 'holiday_status' | 'other_leave' | null;
}

export interface DuplicateAttendanceGroupSummary {
  organizationId: number;
  employeeId: number;
  date: string;
  rowCount: number;
  attendanceIds: number[];
}

export interface ReconciledDuplicateAttendanceGroup {
  organizationId: number;
  employeeId: number;
  date: string;
  survivingAttendanceId: number;
  mergedDuplicateIds: number[];
  preservedStatus: string;
  relinkedBreakCount: number;
}

const WEEKDAY_NAMES_UTC = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function buildLeaveAttendanceReasonTag(leaveId: number, reason: string): string {
  const cleanReason = String(reason || '').trim();
  return cleanReason
    ? `Approved leave (#${leaveId}): ${cleanReason}`
    : `Approved leave (#${leaveId})`;
}

export function extractLeaveIdFromCorrectionReason(correctionReason: string | null | undefined): number | null {
  if (!correctionReason) return null;
  const match = /^Approved leave \(#(\d+)\)(?::|\s|$)/.exec(String(correctionReason).trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function resolveOrgTodayIso(timeZone?: string | null, nowMs: number = Date.now()): string {
  const safeTz = resolveSafeTimezone(timeZone ?? 'UTC');
  return getTodayIsoDate(nowMs, safeTz);
}

export function parseAndValidateLeaveDatesStrict(
  startDateStr: unknown,
  endDateStr?: unknown
): ParsedLeaveDateRange {
  const startStr = typeof startDateStr === 'string' ? startDateStr.trim() : '';
  const rawEnd = typeof endDateStr === 'string' && endDateStr.trim() ? endDateStr.trim() : startStr;

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(startStr) || !dateRegex.test(rawEnd)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_FORMAT',
      'Leave start and end dates must be in YYYY-MM-DD format.'
    );
  }

  if (!isValidCalendarDate(startStr) || !isValidCalendarDate(rawEnd)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE',
      'Invalid calendar date provided for leave range.'
    );
  }

  if (rawEnd < startStr) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      'Leave end date cannot be earlier than start date.'
    );
  }

  const startMs = Date.parse(`${startStr}T00:00:00Z`);
  const endMs = Date.parse(`${rawEnd}T00:00:00Z`);
  const calendarDays = Math.floor((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1;

  if (calendarDays < 1 || calendarDays > MAX_LEAVE_RANGE_DAYS) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      `Leave date range must be between 1 and ${MAX_LEAVE_RANGE_DAYS} days.`
    );
  }

  return {
    startDate: startStr,
    endDate: rawEnd,
    calendarDays,
  };
}

export function generateIsoDateRange(startDateStr: string, endDateStr: string): string[] {
  const { startDate, endDate } = parseAndValidateLeaveDatesStrict(startDateStr, endDateStr);
  const dates: string[] = [];
  const seen = new Set<string>();
  const curr = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);

  while (curr <= end) {
    const iso = curr.toISOString().slice(0, 10);
    if (!seen.has(iso)) {
      seen.add(iso);
      dates.push(iso);
    }
    curr.setUTCDate(curr.getUTCDate() + 1);
  }
  return dates;
}

function getUtcWeekdayShort(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  return WEEKDAY_NAMES_UTC[dt.getUTCDay()] || '';
}

/**
 * Resolves eligible working leave dates between startDate and endDate:
 * - Always excludes mandatory (non-optional) holidays.
 * - Prefers employee's assignedShift workDaysJson when assignedShift is provided.
 * - Falls back to organization shifts union when employee has no assigned shift.
 * - Preserves calendar dates when an organization has no shifts configured yet.
 */
export function resolveEligibleLeaveDates(params: {
  startDate: string;
  endDate: string;
  shifts: readonly LeaveShiftScheduleInput[];
  holidays: readonly LeaveHolidayInput[];
  assignedShift?: LeaveShiftScheduleInput | null;
}): EligibleLeaveDateResolution {
  const allDates = generateIsoDateRange(params.startDate, params.endDate);
  const mandatoryHolidayDates = new Set<string>();

  for (const h of Array.isArray(params.holidays) ? params.holidays : []) {
    if (!h || h.isOptional) continue;
    const iso = typeof h.date === 'string' ? h.date.trim().slice(0, 10) : '';
    if (isValidCalendarDate(iso)) {
      mandatoryHolidayDates.add(iso);
    }
  }

  const shiftsList = Array.isArray(params.shifts) ? params.shifts : [];
  const assignedShift = params.assignedShift ?? null;

  let shiftSource: 'assigned_shift' | 'organization_fallback' | 'unconfigured' = 'unconfigured';
  let effectiveWorkingDays: Set<string> | null = null;
  if (assignedShift) {
    shiftSource = 'assigned_shift';
    effectiveWorkingDays = new Set(
      Array.from(deriveOrgWorkingDays([assignedShift])).map((d) => d.trim().toLowerCase())
    );
  } else if (shiftsList.length > 0) {
    shiftSource = 'organization_fallback';
    effectiveWorkingDays = new Set(
      Array.from(deriveOrgWorkingDays(shiftsList)).map((d) => d.trim().toLowerCase())
    );
  }

  const hasConfiguredShifts = effectiveWorkingDays !== null;

  const eligibleDates: string[] = [];
  const skippedHolidayDates: string[] = [];
  const skippedWeeklyOffDates: string[] = [];

  for (const dt of allDates) {
    if (mandatoryHolidayDates.has(dt)) {
      skippedHolidayDates.push(dt);
      continue;
    }

    if (effectiveWorkingDays) {
      const weekday = getUtcWeekdayShort(dt).toLowerCase();
      if (weekday && !effectiveWorkingDays.has(weekday)) {
        skippedWeeklyOffDates.push(dt);
        continue;
      }
    }

    eligibleDates.push(dt);
  }

  return {
    allDates,
    eligibleDates,
    skippedHolidayDates,
    skippedWeeklyOffDates,
    hasConfiguredShifts,
    shiftSource,
    assignedShiftId: assignedShift?.id ? Number(assignedShift.id) : null,
  };
}

/**
 * Determines whether an existing attendance record must NOT be overwritten by leave approval.
 * Only 'absent' (or an unworked 'on_leave' row for the same leave) may transition safely.
 */
export function inspectAttendanceProtection(
  attRow: {
    status?: string | null;
    checkIn?: Date | string | null;
    checkOut?: Date | string | null;
    totalWorkingMinutes?: number | null;
    correctionReason?: string | null;
  },
  targetLeaveId?: number
): AttendanceProtectionInfo {
  if (attRow.checkIn !== null && attRow.checkIn !== undefined) {
    return { isProtected: true, reason: 'worked_timestamps' };
  }
  if (attRow.checkOut !== null && attRow.checkOut !== undefined) {
    return { isProtected: true, reason: 'worked_timestamps' };
  }
  if (Number(attRow.totalWorkingMinutes || 0) > 0) {
    return { isProtected: true, reason: 'working_minutes' };
  }

  const normalizedStatus = String(attRow.status || '').trim().toLowerCase();
  if (['present', 'remote', 'late', 'half_day'].includes(normalizedStatus)) {
    return { isProtected: true, reason: 'worked_status' };
  }
  if (normalizedStatus === 'holiday') {
    return { isProtected: true, reason: 'holiday_status' };
  }
  if (normalizedStatus === 'on_leave' && targetLeaveId) {
    const ownerLeaveId = extractLeaveIdFromCorrectionReason(attRow.correctionReason);
    if (ownerLeaveId !== null && ownerLeaveId !== targetLeaveId) {
      return { isProtected: true, reason: 'other_leave' };
    }
  }

  return { isProtected: false, reason: null };
}

export function isUniqueConstraintViolation(
  error: unknown,
  constraintName?: string
): boolean {
  const candidates = [
    error,
    (error as any)?.cause,
    (error as any)?.cause?.cause,
  ].filter(Boolean);

  for (const item of candidates) {
    const code = String((item as any)?.code || '').trim();
    const message = String((item as any)?.message || '');
    const constraint = String((item as any)?.constraint || '');
    if (code === '23505') {
      if (!constraintName) return true;
      if (constraint === constraintName || message.includes(constraintName)) return true;
    }
    if (
      message.toLowerCase().includes('duplicate key value violates unique constraint') &&
      (!constraintName || message.includes(constraintName))
    ) {
      return true;
    }
  }
  return false;
}

function getAttendanceTimestampScore(row: typeof attendance.$inferSelect): number {
  const hasIn = row.checkIn !== null && row.checkIn !== undefined;
  const hasOut = row.checkOut !== null && row.checkOut !== undefined;
  if (hasIn && hasOut) return 4;
  if (hasIn || hasOut) return 3;
  if (Number(row.totalWorkingMinutes || 0) > 0) return 2;
  return 0;
}

function getAttendanceStatusPriority(status: string | null | undefined): number {
  switch (String(status || '').trim().toLowerCase()) {
    case 'present':
    case 'remote':
    case 'late':
      return 5;
    case 'half_day':
      return 4;
    case 'holiday':
      return 3;
    case 'on_leave':
      return 2;
    case 'absent':
      return 1;
    default:
      return 0;
  }
}

export function selectCanonicalAttendanceRow(
  rows: readonly (typeof attendance.$inferSelect)[]
): typeof attendance.$inferSelect {
  if (rows.length === 0) {
    throw new Error('Cannot select canonical attendance row from an empty array.');
  }
  const sorted = [...rows].sort((a, b) => {
    const tsDiff = getAttendanceTimestampScore(b) - getAttendanceTimestampScore(a);
    if (tsDiff !== 0) return tsDiff;

    const statusDiff =
      getAttendanceStatusPriority(b.status) - getAttendanceStatusPriority(a.status);
    if (statusDiff !== 0) return statusDiff;

    const minDiff =
      Number(b.totalWorkingMinutes || 0) - Number(a.totalWorkingMinutes || 0);
    if (minDiff !== 0) return minDiff;

    const corrDiff = (b.isCorrection ? 1 : 0) - (a.isCorrection ? 1 : 0);
    if (corrDiff !== 0) return corrDiff;

    return b.id - a.id;
  });
  return sorted[0];
}

export async function detectDuplicateAttendanceGroups(
  txOrDb: any,
  organizationId?: number
): Promise<DuplicateAttendanceGroupSummary[]> {
  const whereClause =
    organizationId !== undefined
      ? eq(attendance.organizationId, organizationId)
      : undefined;

  const rows: (typeof attendance.$inferSelect)[] = await txOrDb
    .select()
    .from(attendance)
    .where(whereClause)
    .orderBy(asc(attendance.id));

  const groups = new Map<string, (typeof attendance.$inferSelect)[]>();
  for (const row of rows) {
    const key = `${row.organizationId}:${row.employeeId}:${row.date}`;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }

  const duplicates: DuplicateAttendanceGroupSummary[] = [];
  for (const list of groups.values()) {
    if (list.length > 1) {
      duplicates.push({
        organizationId: list[0].organizationId,
        employeeId: list[0].employeeId,
        date: list[0].date,
        rowCount: list.length,
        attendanceIds: list.map((r) => r.id),
      });
    }
  }
  return duplicates;
}

/**
 * Safely reconciles duplicate attendance rows per (organization_id, employee_id, date):
 * - Preserves worked check-in/check-out timestamps, worked statuses, working/late/early minutes.
 * - Re-points attendance_breaks from merged duplicates to the surviving row.
 * - Writes an audit log entry before deleting redundant duplicate rows.
 */
export async function reconcileDuplicateAttendanceRows(
  txOrDb: any,
  options?: {
    organizationId?: number;
    actorUserId?: number | null;
    actorEmail?: string;
  }
): Promise<ReconciledDuplicateAttendanceGroup[]> {
  const duplicates = await detectDuplicateAttendanceGroups(txOrDb, options?.organizationId);
  if (duplicates.length === 0) return [];

  const actorEmail = options?.actorEmail || 'system@nexora-os.io';
  const results: ReconciledDuplicateAttendanceGroup[] = [];

  for (const grp of duplicates) {
    const groupRows: (typeof attendance.$inferSelect)[] = await txOrDb
      .select()
      .from(attendance)
      .where(
        and(
          eq(attendance.organizationId, grp.organizationId),
          eq(attendance.employeeId, grp.employeeId),
          eq(attendance.date, grp.date)
        )
      )
      .orderBy(asc(attendance.id));

    if (groupRows.length <= 1) continue;

    const winner = selectCanonicalAttendanceRow(groupRows);
    const losers = groupRows.filter((r) => r.id !== winner.id);
    const loserIds = losers.map((r) => r.id);

    const checkInTimes = groupRows
      .map((r) => (r.checkIn ? new Date(r.checkIn) : null))
      .filter((d): d is Date => d !== null && Number.isFinite(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());

    const checkOutTimes = groupRows
      .map((r) => (r.checkOut ? new Date(r.checkOut) : null))
      .filter((d): d is Date => d !== null && Number.isFinite(d.getTime()))
      .sort((a, b) => b.getTime() - a.getTime());

    const mergedCheckIn = checkInTimes[0] ?? null;
    const mergedCheckOut = checkOutTimes[0] ?? null;

    let mergedWorkingMinutes = Math.max(
      0,
      ...groupRows.map((r) => Number(r.totalWorkingMinutes || 0))
    );
    if (
      mergedWorkingMinutes === 0 &&
      mergedCheckIn &&
      mergedCheckOut &&
      mergedCheckOut.getTime() > mergedCheckIn.getTime()
    ) {
      mergedWorkingMinutes = Math.floor(
        (mergedCheckOut.getTime() - mergedCheckIn.getTime()) / 60000
      );
    }

    const mergedLateMinutes = Math.max(
      0,
      ...groupRows.map((r) => Number(r.lateMinutes || 0))
    );
    const mergedEarlyExitMinutes = Math.max(
      0,
      ...groupRows.map((r) => Number(r.earlyExitMinutes || 0))
    );

    const mergedShiftId =
      winner.shiftId ??
      losers
        .slice()
        .reverse()
        .find((r) => r.shiftId !== null && r.shiftId !== undefined)?.shiftId ??
      null;

    const mergedCheckInLoc =
      winner.checkInLoc?.trim() ||
      losers.find((r) => r.checkInLoc && r.checkInLoc.trim())?.checkInLoc?.trim() ||
      null;

    const mergedCheckOutLoc =
      winner.checkOutLoc?.trim() ||
      losers
        .slice()
        .reverse()
        .find((r) => r.checkOutLoc && r.checkOutLoc.trim())?.checkOutLoc?.trim() ||
      null;

    const mergedApprovedBy =
      winner.correctionApprovedBy?.trim() ||
      losers
        .slice()
        .reverse()
        .find((r) => r.correctionApprovedBy && r.correctionApprovedBy.trim())
        ?.correctionApprovedBy?.trim() ||
      null;

    const distinctReasons: string[] = [];
    for (const r of groupRows) {
      const clean = r.correctionReason?.trim();
      if (clean && !distinctReasons.includes(clean)) {
        distinctReasons.push(clean);
      }
    }
    const mergedReason = distinctReasons.length > 0 ? distinctReasons.join(' | ') : null;
    const mergedIsCorrection = groupRows.some((r) => Boolean(r.isCorrection));

    await txOrDb
      .update(attendance)
      .set({
        checkIn: mergedCheckIn,
        checkOut: mergedCheckOut,
        totalWorkingMinutes: mergedWorkingMinutes,
        lateMinutes: mergedLateMinutes,
        earlyExitMinutes: mergedEarlyExitMinutes,
        shiftId: mergedShiftId,
        checkInLoc: mergedCheckInLoc,
        checkOutLoc: mergedCheckOutLoc,
        correctionReason: mergedReason,
        correctionApprovedBy: mergedApprovedBy,
        isCorrection: mergedIsCorrection,
      })
      .where(eq(attendance.id, winner.id));

    let relinkedBreakCount = 0;
    if (loserIds.length > 0) {
      const updatedBreaks = await txOrDb
        .update(attendanceBreaks)
        .set({ attendanceId: winner.id })
        .where(inArray(attendanceBreaks.attendanceId, loserIds))
        .returning({ id: attendanceBreaks.id });
      relinkedBreakCount = updatedBreaks.length;

      await txOrDb.insert(auditLogs).values({
        organizationId: grp.organizationId,
        actorUserId: options?.actorUserId ?? null,
        actorEmail,
        action: 'ATTENDANCE_DUPLICATE_RECONCILED',
        entityType: 'attendance',
        entityId: String(winner.id),
        metadataJson: JSON.stringify({
          employeeId: grp.employeeId,
          date: grp.date,
          survivingAttendanceId: winner.id,
          mergedDuplicateIds: loserIds,
          preservedStatus: winner.status,
          relinkedBreakCount,
        }),
      });

      await txOrDb.delete(attendance).where(inArray(attendance.id, loserIds));
    }

    results.push({
      organizationId: grp.organizationId,
      employeeId: grp.employeeId,
      date: grp.date,
      survivingAttendanceId: winner.id,
      mergedDuplicateIds: loserIds,
      preservedStatus: winner.status,
      relinkedBreakCount,
    });
  }

  return results;
}
