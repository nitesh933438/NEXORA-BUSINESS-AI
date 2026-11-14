import { Request, Response, NextFunction } from 'express';
import { logSecurityEvent } from '../lib/securityLogger.ts';

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 5000;

function cleanupExpiredBuckets(now: number) {
  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets.entries()) {
      if (now > v.resetAt) {
        buckets.delete(k);
      }
    }
  }
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  scope: string;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    cleanupExpiredBuckets(now);
    // Use Express's proxy-aware IP resolution; do not trust arbitrary X-Forwarded-For values.
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown-ip';
    const key = `${options.scope}:${clientIp}`;

    const existing = buckets.get(key);
    if (!existing || now > existing.resetAt) {
      buckets.set(key, {
        count: 1,
        resetAt: now + options.windowMs,
      });
      return next();
    }

    existing.count += 1;
    if (existing.count > options.maxRequests) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      logSecurityEvent({
        event: 'RATE_LIMIT_EXCEEDED',
        ip: clientIp,
        path: req.originalUrl,
        details: `Rate limit exceeded for scope '${options.scope}' (${existing.count}/${options.maxRequests})`,
      });
      return res.status(429).json({
        error: 'Too many requests. Please wait before retrying.',
        retryAfterSeconds: retryAfterSec,
      });
    }

    return next();
  };
}
