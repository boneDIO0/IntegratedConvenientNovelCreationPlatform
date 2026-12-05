const tracker = new Map<string, { count: number; resetTime: number }>();

interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
}

export async function rateLimiter(req: Request, options: RateLimitOptions) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
  let pathname = 'global';
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    pathname = 'global';
  }

  const key = `${pathname}:${ip}`;
  const now = Date.now();
  const windowMs = options.windowSeconds * 1000;

  // 定期清理已過期紀錄，防止記憶體持續膨脹
  if (tracker.size > 1000) {
    for (const [k, v] of tracker.entries()) {
      if (now > v.resetTime) {
        tracker.delete(k);
      }
    }
  }

  const record = tracker.get(key) || { count: 0, resetTime: now + windowMs };

  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  record.count += 1;
  tracker.set(key, record);

  const remaining = Math.max(0, options.limit - record.count);
  const success = record.count <= options.limit;

  return {
    success,
    remaining,
    resetTime: Math.max(1, Math.ceil((record.resetTime - now) / 1000)),
  };
}
