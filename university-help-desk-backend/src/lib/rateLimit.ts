import type { RequestHandler } from 'express';
import { HttpError } from './http';

/** Простой ограничитель запросов в памяти процесса (достаточно для одного инстанса). */
export function rateLimit(options: { windowMs: number; max: number; message: string }): RequestHandler {
  const hits = new Map<string, { count: number; reset: number }>();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, value] of hits) if (value.reset <= now) hits.delete(key);
  }, options.windowMs);
  timer.unref();

  return (req, _res, next) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      hits.set(key, { count: 1, reset: now + options.windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > options.max) return next(new HttpError(429, options.message));
    next();
  };
}
