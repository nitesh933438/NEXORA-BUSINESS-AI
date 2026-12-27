import React, { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

interface SignedUrlCacheEntry {
  url: string;
  expiresAt: number;
}

const SIGNED_URL_CACHE = new Map<string, SignedUrlCacheEntry>();
const SIGNED_URL_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (well under 900s server expiry)

interface ProductImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  iconClassName?: string;
}

export const ProductImage: React.FC<ProductImageProps> = ({
  src,
  alt,
  className = 'h-10 w-10 rounded-lg border border-slate-200 object-cover dark:border-slate-700',
  fallbackClassName = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-800 dark:bg-slate-800',
  iconClassName = 'h-5 w-5',
}) => {
  const { apiRequest, activeOrg } = useWorkspace();
  const activeOrgId = activeOrg?.id ?? null;
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const trimmed = String(src || '').trim();
    if (!trimmed) {
      setResolvedUrl(null);
      return;
    }

    const storageMatch = trimmed.match(/\/api\/organizations\/(\d+)\/storage\/download\/(\d+)/i);
    if (!storageMatch) {
      if (/^https?:\/\//i.test(trimmed)) {
        setResolvedUrl(trimmed);
      } else {
        setResolvedUrl(null);
        setFailed(true);
      }
      return;
    }

    const refOrgId = Number(storageMatch[1]);
    const fileId = Number(storageMatch[2]);
    if (!refOrgId || !fileId || (activeOrgId && refOrgId !== activeOrgId)) {
      setResolvedUrl(null);
      setFailed(true);
      return;
    }

    const cacheKey = `${refOrgId}:${fileId}`;
    const cached = SIGNED_URL_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      setResolvedUrl(cached.url);
      return;
    }

    let cancelled = false;
    apiRequest(`/storage/download/${fileId}`, {
      method: 'GET',
      skipRefresh: true,
    })
      .then((res: any) => {
        if (cancelled) return;
        const signed = res?.signedUrl;
        if (typeof signed === 'string' && signed.length > 0) {
          SIGNED_URL_CACHE.set(cacheKey, {
            url: signed,
            expiresAt: Date.now() + SIGNED_URL_CACHE_TTL_MS,
          });
          setResolvedUrl(signed);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          SIGNED_URL_CACHE.delete(cacheKey);
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [src, activeOrgId, apiRequest]);

  if (!src || failed || !resolvedUrl) {
    return (
      <div className={fallbackClassName} aria-label={alt}>
        <Package className={iconClassName} />
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      onError={() => {
        const storageMatch = String(src).match(/\/api\/organizations\/(\d+)\/storage\/download\/(\d+)/i);
        if (storageMatch) {
          SIGNED_URL_CACHE.delete(`${storageMatch[1]}:${storageMatch[2]}`);
        }
        setFailed(true);
      }}
    />
  );
};
