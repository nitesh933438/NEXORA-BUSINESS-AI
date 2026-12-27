import React, { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { isSafeLogoUrl } from '../../../lib/profileSettingsModule.ts';

interface SignedLogoCacheEntry {
  url: string;
  expiresAt: number;
}

const SIGNED_LOGO_CACHE = new Map<string, SignedLogoCacheEntry>();
const SIGNED_LOGO_TTL_MS = 5 * 60 * 1000;

export interface WorkspaceLogoImageProps {
  src?: string | null;
  orgId: number | null;
  orgName: string;
  apiRequest: <T = any>(
    subPath: string,
    options?: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: Record<string, any>;
      skipRefresh?: boolean;
      signal?: AbortSignal;
    }
  ) => Promise<T>;
  className?: string;
}

export const WorkspaceLogoImage: React.FC<WorkspaceLogoImageProps> = ({
  src,
  orgId,
  orgName,
  apiRequest,
  className = 'w-16 h-16',
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const trimmed = String(src || '').trim();
    if (!trimmed || !isSafeLogoUrl(trimmed, orgId)) {
      setResolvedUrl(null);
      return;
    }

    const storageMatch = trimmed.match(/^\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/);
    if (!storageMatch) {
      setResolvedUrl(trimmed);
      return;
    }

    const refOrgId = Number(storageMatch[1]);
    const fileId = Number(storageMatch[2]);
    if (!orgId || refOrgId !== orgId || fileId <= 0) {
      setResolvedUrl(null);
      setFailed(true);
      return;
    }

    const cacheKey = `${refOrgId}:${fileId}`;
    const cached = SIGNED_LOGO_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      setResolvedUrl(cached.url);
      return;
    }

    let cancelled = false;
    apiRequest<{ signedUrl?: string }>(`/storage/download/${fileId}`, {
      method: 'GET',
      skipRefresh: true,
    })
      .then((res) => {
        if (cancelled) return;
        const signed = res?.signedUrl;
        if (typeof signed === 'string' && signed.startsWith('https://')) {
          SIGNED_LOGO_CACHE.set(cacheKey, {
            url: signed,
            expiresAt: Date.now() + SIGNED_LOGO_TTL_MS,
          });
          setResolvedUrl(signed);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          SIGNED_LOGO_CACHE.delete(cacheKey);
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [src, orgId, apiRequest]);

  if (!src || failed || !resolvedUrl) {
    return (
      <div
        className={`${className} rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0`}
        aria-label={`${orgName} logo placeholder`}
      >
        <Building2 className="w-6 h-6" />
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={`${orgName} workspace logo`}
      referrerPolicy="no-referrer"
      className={`${className} rounded-xl border border-slate-200 dark:border-slate-700 object-cover bg-white dark:bg-slate-950 shrink-0`}
      onError={() => {
        const storageMatch = String(src).match(
          /^\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/
        );
        if (storageMatch) {
          SIGNED_LOGO_CACHE.delete(`${storageMatch[1]}:${storageMatch[2]}`);
        }
        setFailed(true);
      }}
    />
  );
};
