/**
 * Input rules for profile and shared-world settings. They mirror the database CHECKs (profiles.display_name 1..60,
 * couple_worlds.name 1..80, `date` type) so people get a friendly message first; the database remains the authority.
 * Lengths are counted in code points, like Postgres char_length. Future dates are valid by design.
 */
export const MAX_DISPLAY_NAME = 60;
export const MAX_WORLD_NAME = 80;
export type Check<T> = { ok: true; value: T } | { ok: false; reason: string };

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function checkName(input: string, max: number, empty: string, long: string): Check<string> {
  const v = input.trim();
  if (!v) return { ok: false, reason: empty };
  if (CONTROL.test(v)) return { ok: false, reason: "Please use plain text on a single line." };
  if (Array.from(v).length > max) return { ok: false, reason: long };
  return { ok: true, value: v };
}
export const checkDisplayName = (input: string) =>
  checkName(input, MAX_DISPLAY_NAME, "Enter your name.", `Names can be up to ${MAX_DISPLAY_NAME} characters.`);
export const checkWorldName = (input: string) =>
  checkName(input, MAX_WORLD_NAME, "Give your world a name.", `A world name can be up to ${MAX_WORLD_NAME} characters.`);

/** A real calendar date (YYYY-MM-DD, year 1..9999 so Postgres `date` accepts it). Empty means "no date set". Past, present and future are all fine. */
export function checkRelationshipDate(input: string): Check<string | null> {
  const v = input.trim();
  if (!v) return { ok: true, value: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return { ok: false, reason: "Choose a real date." };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1) return { ok: false, reason: "Choose a real date." };
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d); // setUTCFullYear avoids Date.UTC's 0..99 -> 1900s mapping
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return { ok: false, reason: "That date doesn't exist. Choose a real date." };
  return { ok: true, value: v };
}
