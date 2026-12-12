/**
 * Local-only, resumable WebP thumbnail backfill for Our Little World.
 *
 * Usage (do NOT add sharp or service-role keys to the repo or production bundle):
 *   npm install --no-save sharp
 *   $env:NEXT_PUBLIC_SUPABASE_URL="https://<project>.supabase.co"
 *   $env:SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"
 *   node scripts/backfill-thumbnails.mjs
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const MAX_EDGE = 800;
const WEBP_QUALITY = 80;
const PAGE_SIZE = 100;

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("Missing SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY env vars.");
  process.exit(1);
}

let sharp;
try {
  ({ default: sharp } = await import("sharp"));
} catch {
  console.error("sharp is not installed. Run `npm install --no-save sharp` locally before running this script.");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
const stats = { processed: 0, skipped: 0, failed: 0 };
const failures = [];

function recordFailure(table, id, originalPath, message) {
  stats.failed++;
  const entry = { table, id, originalPath, error: message };
  failures.push(entry);
  console.error(`[fail] ${table} id=${id} path=${originalPath} error=${message}`);
}

async function makeThumb(buffer) {
  return sharp(buffer)
    .rotate()
    .resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
}

async function safeRemoveThumb(bucket, thumbPath) {
  try {
    const { error } = await supabase.storage.from(bucket).remove([thumbPath]);
    return error ? error.message : null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function processItem({ table, id, worldId, entityId, bucket, originalPath, thumbCol }) {
  if (!originalPath || !originalPath.startsWith(`${worldId}/${entityId}/`)) {
    console.warn(`[skip] ${table} id=${id} invalid path prefix (${originalPath ?? "null"})`);
    stats.skipped++;
    return;
  }

  let blob;
  try {
    const { data, error } = await supabase.storage.from(bucket).download(originalPath);
    if (error || !data) {
      recordFailure(table, id, originalPath, `download failed: ${error?.message ?? "empty response"}`);
      return;
    }
    blob = data;
  } catch (err) {
    recordFailure(table, id, originalPath, `download threw: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  let webp;
  try {
    const buf = Buffer.from(await blob.arrayBuffer());
    webp = await makeThumb(buf);
  } catch (err) {
    recordFailure(table, id, originalPath, `decode/resize failed: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  const thumbPath = `${worldId}/${entityId}/thumb-${randomUUID()}.webp`;
  try {
    const { error: upErr } = await supabase.storage.from(bucket).upload(thumbPath, webp, {
      contentType: "image/webp",
      upsert: false,
    });
    if (upErr) {
      recordFailure(table, id, originalPath, `thumbnail upload failed: ${upErr.message}`);
      return;
    }
  } catch (err) {
    recordFailure(table, id, originalPath, `thumbnail upload threw: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  let updated = null;
  let dbErrMsg = null;
  try {
    const { data, error } = await supabase
      .from(table)
      .update({ [thumbCol]: thumbPath })
      .eq("id", id)
      .is(thumbCol, null)
      .select("id");
    updated = data;
    if (error) dbErrMsg = error.message;
  } catch (err) {
    dbErrMsg = err instanceof Error ? err.message : String(err);
  }

  if (dbErrMsg || !updated?.length) {
    // Re-read the row before deciding whether to remove thumbPath: the DB update may have committed even if the response failed or threw.
    let verified = null;
    let verifyErrMsg = null;
    try {
      const { data, error } = await supabase
        .from(table)
        .select(thumbCol)
        .eq("id", id)
        .maybeSingle();
      verified = data;
      if (error) verifyErrMsg = error.message;
    } catch (err) {
      verifyErrMsg = err instanceof Error ? err.message : String(err);
    }

    if (verifyErrMsg || !verified) {
      const reason = dbErrMsg ?? "empty update response";
      const vReason = verifyErrMsg ?? "row not found during verification";
      recordFailure(table, id, originalPath, `DB update uncertain (${reason}); verification failed (${vReason}); preserving ${thumbPath} for reconciliation`);
      return;
    }

    if (verified[thumbCol] === thumbPath) {
      console.log(`[ok] ${table} id=${id} -> ${thumbPath} (${webp.length} B, confirmed on re-read)`);
      stats.processed++;
      return;
    }

    if (verified[thumbCol] === null) {
      const rmErr = await safeRemoveThumb(bucket, thumbPath);
      const cleanupNote = rmErr ? ` (orphan cleanup failed for ${thumbPath}: ${rmErr})` : " (orphan thumbnail removed)";
      const reason = dbErrMsg ?? "row was not updated";
      recordFailure(table, id, originalPath, `DB update failed: ${reason}${cleanupNote}`);
      return;
    }

    // Another non-null thumbnail is already recorded; remove only our unused duplicate without touching the existing thumbnail or original.
    const rmErr = await safeRemoveThumb(bucket, thumbPath);
    if (rmErr) {
      recordFailure(table, id, originalPath, `already has thumbnail (${verified[thumbCol]}); duplicate cleanup failed for orphan ${thumbPath}: ${rmErr}`);
      return;
    }
    console.warn(`[skip] ${table} id=${id} already has thumbnail (${verified[thumbCol]})`);
    stats.skipped++;
    return;
  }

  console.log(`[ok] ${table} id=${id} -> ${thumbPath} (${webp.length} B)`);
  stats.processed++;
}

async function paginateNullThumbnails(tableName, buildQuery, mapRow) {
  let lastId = null;
  while (true) {
    let rows;
    try {
      let q = buildQuery().order("id", { ascending: true }).limit(PAGE_SIZE);
      if (lastId !== null) q = q.gt("id", lastId);
      const { data, error } = await q;
      if (error) {
        recordFailure(tableName, "<query>", "<pagination>", `query failed: ${error.message}`);
        break;
      }
      rows = data ?? [];
    } catch (err) {
      recordFailure(tableName, "<query>", "<pagination>", `query threw: ${err instanceof Error ? err.message : String(err)}`);
      break;
    }

    if (rows.length === 0) break;

    for (const row of rows) {
      lastId = row.id;
      await processItem(mapRow(row));
    }
    if (rows.length < PAGE_SIZE) break;
  }
}

async function fetchLiveHandwrittenLetterIds() {
  const ids = [];
  let lastId = null;
  while (true) {
    let rows;
    try {
      let q = supabase
        .from("handwritten_letters")
        .select("id")
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .limit(PAGE_SIZE);
      if (lastId !== null) q = q.gt("id", lastId);
      const { data, error } = await q;
      if (error) {
        recordFailure("handwritten_letters", "<query>", "<pagination>", `query failed: ${error.message}`);
        return null;
      }
      rows = data ?? [];
    } catch (err) {
      recordFailure("handwritten_letters", "<query>", "<pagination>", `query threw: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }

    if (rows.length === 0) break;
    for (const row of rows) {
      lastId = row.id;
      ids.push(row.id);
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return ids;
}

await paginateNullThumbnails(
  "memory_media",
  () => supabase.from("memory_media").select("id, world_id, memory_id, storage_path").eq("media_type", "image").is("thumb_path", null).is("deleted_at", null),
  (r) => ({ table: "memory_media", id: r.id, worldId: r.world_id, entityId: r.memory_id, bucket: "memory-media", originalPath: r.storage_path, thumbCol: "thumb_path" }),
);

const liveLetterIds = await fetchLiveHandwrittenLetterIds();
if (liveLetterIds && liveLetterIds.length > 0) {
  for (let i = 0; i < liveLetterIds.length; i += PAGE_SIZE) {
    const chunk = liveLetterIds.slice(i, i + PAGE_SIZE);
    await paginateNullThumbnails(
      "handwritten_letter_photos",
      () => supabase
        .from("handwritten_letter_photos")
        .select("id, world_id, handwritten_letter_id, storage_path")
        .in("handwritten_letter_id", chunk)
        .is("thumb_path", null)
        .is("deleted_at", null),
      (r) => ({ table: "handwritten_letter_photos", id: r.id, worldId: r.world_id, entityId: r.handwritten_letter_id, bucket: "handwritten-letter-media", originalPath: r.storage_path, thumbCol: "thumb_path" }),
    );
  }
}

await paginateNullThumbnails(
  "places",
  () => supabase.from("places").select("id, world_id, cover_path").not("cover_path", "is", null).is("cover_thumb_path", null).is("deleted_at", null),
  (r) => ({ table: "places", id: r.id, worldId: r.world_id, entityId: r.id, bucket: "place-media", originalPath: r.cover_path, thumbCol: "cover_thumb_path" }),
);

console.log("Backfill complete:", stats);
if (failures.length > 0) {
  console.error("Failed records summary:", JSON.stringify(failures, null, 2));
  process.exitCode = 1;
}
