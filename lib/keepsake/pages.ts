export const EXPECTED_KEEPSAKE_PAGES = 27;

export interface BookSpread {
  index: number;
  left: number | null;
  right: number | null;
  label: string;
}

export function buildBookSpreads(totalPages: number): BookSpread[] {
  if (!Number.isInteger(totalPages) || totalPages < 1) return [];
  const spreads: BookSpread[] = [
    {
      index: 0,
      left: null,
      right: 1,
      label: `Cover · Page 1 of ${totalPages}`,
    },
  ];

  let idx = 1;
  for (let p = 2; p <= totalPages; p += 2) {
    const right = p + 1 <= totalPages ? p + 1 : null;
    spreads.push({
      index: idx++,
      left: p,
      right,
      label:
        right !== null
          ? `Pages ${p}–${right} of ${totalPages}`
          : `Page ${p} of ${totalPages}`,
    });
  }
  return spreads;
}

export function clampPageIndex(pageIndex: number, totalPages: number): number {
  if (!Number.isFinite(pageIndex) || totalPages <= 0) return 0;
  return Math.max(0, Math.min(totalPages - 1, Math.trunc(pageIndex)));
}

export function clampSpreadIndex(spreadIndex: number, spreadCount: number): number {
  if (!Number.isFinite(spreadIndex) || spreadCount <= 0) return 0;
  return Math.max(0, Math.min(spreadCount - 1, Math.trunc(spreadIndex)));
}

export function spreadIndexForPage(pageNumber: number, totalPages: number): number {
  if (!Number.isFinite(pageNumber) || totalPages <= 0 || pageNumber <= 1) return 0;
  const clamped = Math.min(totalPages, Math.max(1, Math.trunc(pageNumber)));
  const maxSpread = Math.max(0, buildBookSpreads(totalPages).length - 1);
  return Math.min(maxSpread, Math.floor(clamped / 2));
}

export function primaryPageForSpread(spreadIndex: number, totalPages: number): number {
  if (totalPages <= 0) return 1;
  if (!Number.isFinite(spreadIndex) || spreadIndex <= 0) return 1;
  return Math.min(totalPages, Math.trunc(spreadIndex) * 2);
}

export function getPreloadPageNumbers(
  activePages: readonly (number | null)[],
  totalPages: number,
  radius = 2,
): number[] {
  if (totalPages <= 0) return [];
  const nums = new Set<number>();
  const r = Math.max(0, Math.trunc(radius));

  for (const raw of activePages) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const center = Math.trunc(raw);
    for (let offset = -r; offset <= r; offset++) {
      const candidate = center + offset;
      if (candidate >= 1 && candidate <= totalPages) {
        nums.add(candidate);
      }
    }
  }

  return Array.from(nums).sort((a, b) => a - b);
}

/**
 * Default lifetime (10 minutes) for server-generated keepsake signed Storage URLs.
 */
export const DEFAULT_KEEPSAKE_SIGNED_URL_SECONDS = 600;

const KEEPSAKE_PROACTIVE_REFRESH_FRACTION = 0.75;

/**
 * Computes the proactive URL refresh delay (~75% of the server-issued TTL) in milliseconds.
 * For a 600s URL this targets 450,000ms (450s), giving headroom to refresh before expiry.
 */
export function computeProactiveRefreshDelayMs(expiresInSeconds?: number | null): number {
  const validTtlSeconds =
    typeof expiresInSeconds === "number" &&
    Number.isFinite(expiresInSeconds) &&
    expiresInSeconds > 0
      ? expiresInSeconds
      : DEFAULT_KEEPSAKE_SIGNED_URL_SECONDS;

  return Math.max(1, Math.round(validTtlSeconds * 1000 * KEEPSAKE_PROACTIVE_REFRESH_FRACTION));
}
