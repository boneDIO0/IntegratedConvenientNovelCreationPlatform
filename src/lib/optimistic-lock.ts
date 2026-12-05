/**
 * Optimistic locking utilities built on existing `updatedAt` timestamps.
 *
 * PostgreSQL timestamps can carry microsecond precision while JavaScript Date
 * values returned by Prisma have millisecond precision. Matching within a
 * 1ms window `[expected, expected + 1ms)` and advancing every write to at least
 * `previous + 1ms` ensures strictly monotonic, collision-free revision checks
 * without requiring database schema migrations.
 */

export function parseRevisionDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function buildRevisionMatch(
  expected: Date | null
): { gte: Date; lt: Date } | null {
  if (!expected) return null;
  const ms = expected.getTime();
  return {
    gte: new Date(ms),
    lt: new Date(ms + 1),
  };
}

export function nextMonotonicUpdatedAt(previousUpdatedAt: Date | null): Date {
  const prevMs = previousUpdatedAt ? previousUpdatedAt.getTime() : 0;
  return new Date(Math.max(Date.now(), prevMs + 1));
}

export function isSameRevision(
  a: string | Date | null | undefined,
  b: string | Date | null | undefined
): boolean {
  const dateA = parseRevisionDate(a);
  const dateB = parseRevisionDate(b);
  if (!dateA || !dateB) return false;
  return dateA.getTime() === dateB.getTime();
}
