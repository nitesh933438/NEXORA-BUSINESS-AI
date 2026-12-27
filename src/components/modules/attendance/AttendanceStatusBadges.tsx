import { AttendanceStatusId, normalizeAttDateIso } from '../../../lib/attendanceModule.ts';
import { BadgeTone } from '../../../lib/uiComponents.ts';

export function getAttendanceStatusTone(
  status: AttendanceStatusId | 'not_marked' | string
): BadgeTone {
  const clean = String(status || '').trim().toLowerCase();
  switch (clean) {
    case 'present':
      return 'success';
    case 'remote':
      return 'info';
    case 'late':
    case 'half_day':
      return 'warning';
    case 'on_leave':
    case 'holiday':
      return 'info';
    case 'absent':
      return 'error';
    case 'weekly_off':
    case 'not_marked':
    default:
      return 'neutral';
  }
}

export function getLeaveStatusTone(status: string): BadgeTone {
  const clean = String(status || '').trim().toLowerCase();
  if (clean === 'approved') return 'success';
  if (clean === 'pending') return 'warning';
  if (clean === 'rejected') return 'error';
  return 'neutral';
}

export function formatAttDate(raw: unknown): string {
  const iso = normalizeAttDateIso(raw);
  if (!iso) return '—';
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatAttTime(raw: unknown): string {
  if (!raw) return '--:--';
  const parsed = new Date(String(raw));
  if (!Number.isFinite(parsed.getTime())) return '--:--';
  return parsed.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatAttTimestamp(raw: unknown): string {
  if (!raw) return '—';
  const parsed = new Date(String(raw));
  if (!Number.isFinite(parsed.getTime())) return String(raw);
  return parsed.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
