import React, { useEffect, useState } from 'react';
import {
  extractHrStorageFileId,
  getEmployeeInitials,
  normalizeHrDateIso,
} from '../../../lib/hrModule.ts';
import { BadgeTone } from '../../../lib/uiComponents.ts';

export function getEmployeeStatusTone(status: unknown): BadgeTone {
  const clean = String(status || '').trim().toLowerCase();
  if (clean === 'active') return 'success';
  if (clean === 'on_leave') return 'warning';
  if (clean === 'terminated') return 'error';
  if (clean === 'inactive') return 'neutral';
  return 'info';
}

export function getEmploymentTypeTone(type: unknown): BadgeTone {
  const clean = String(type || '').trim().toLowerCase();
  if (clean === 'full_time') return 'info';
  if (clean === 'part_time') return 'neutral';
  if (clean === 'contract') return 'warning';
  if (clean === 'intern') return 'success';
  return 'neutral';
}

export function getLeaveStatusTone(status: unknown): BadgeTone {
  const clean = String(status || '').trim().toLowerCase();
  if (clean === 'approved') return 'success';
  if (clean === 'pending') return 'warning';
  if (clean === 'rejected') return 'error';
  return 'neutral';
}

export function getDocumentExpiryTone(
  expiryState: 'valid' | 'expiring_soon' | 'expired' | 'no_expiry'
): BadgeTone {
  if (expiryState === 'expired') return 'error';
  if (expiryState === 'expiring_soon') return 'warning';
  if (expiryState === 'valid') return 'success';
  return 'neutral';
}

export function getDocumentExpiryLabel(
  expiryState: 'valid' | 'expiring_soon' | 'expired' | 'no_expiry',
  expiryDate?: string | null
): string {
  if (expiryState === 'expired') return `Expired ${expiryDate || ''}`.trim();
  if (expiryState === 'expiring_soon') return `Expires ${expiryDate || ''}`.trim();
  if (expiryState === 'valid') return `Valid until ${expiryDate || ''}`.trim();
  return 'No Expiry';
}

export function formatHrDate(raw: unknown): string {
  const iso = normalizeHrDateIso(raw);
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

export function formatHrTimestamp(raw: unknown): string {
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

export function formatHrTenure(joiningDate: unknown): string {
  const iso = normalizeHrDateIso(joiningDate);
  if (!iso) return '—';
  const joinMs = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(joinMs)) return '—';
  const diffDays = Math.max(0, Math.floor((Date.now() - joinMs) / (1000 * 60 * 60 * 24)));
  if (diffDays < 30) return `${diffDays}d`;
  const months = Math.floor(diffDays / 30);
  if (months < 12) return `${months} mo`;
  const years = Math.floor(months / 12);
  const remMonths = months % 12;
  return remMonths > 0 ? `${years}y ${remMonths}m` : `${years}y`;
}

export function formatFileSize(bytes: unknown): string {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export interface EmployeeAvatarProps {
  fullName: string;
  profileImageUrl?: string | null;
  activeOrgId?: number | null;
  apiRequest?: <T = any>(path: string, options?: any) => Promise<T>;
  size?: 'sm' | 'md' | 'lg';
}

const AVATAR_SIZE_CLASSES = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-14 h-14 text-base',
};

export const EmployeeAvatar: React.FC<EmployeeAvatarProps> = ({
  fullName,
  profileImageUrl,
  activeOrgId,
  apiRequest,
  size = 'md',
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    const trimmed = String(profileImageUrl || '').trim();
    if (!trimmed) {
      setResolvedUrl(null);
      return;
    }

    const fileId = extractHrStorageFileId(trimmed, activeOrgId);
    if (!fileId) {
      if (/^https?:\/\//i.test(trimmed)) {
        setResolvedUrl(trimmed);
      } else {
        setResolvedUrl(null);
      }
      return;
    }

    if (!apiRequest) {
      setResolvedUrl(null);
      return;
    }

    let cancelled = false;
    apiRequest<{ signedUrl?: string }>(`/storage/download/${fileId}`, {
      method: 'GET',
      skipRefresh: true,
    })
      .then((res) => {
        if (!cancelled && res?.signedUrl) {
          setResolvedUrl(res.signedUrl);
        }
      })
      .catch(() => {
        if (!cancelled) setResolvedUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [profileImageUrl, activeOrgId, apiRequest]);

  const sizeClass = AVATAR_SIZE_CLASSES[size];

  if (resolvedUrl && !imgFailed) {
    return (
      <img
        src={resolvedUrl}
        alt={fullName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0`}
      />
    );
  }

  return (
    <div
      aria-label={fullName}
      className={`${sizeClass} rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800/60 flex items-center justify-center font-semibold shrink-0`}
    >
      {getEmployeeInitials(fullName)}
    </div>
  );
};
