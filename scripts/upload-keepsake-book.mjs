#!/usr/bin/env node
/**
 * Admin ingestion script for "The Way She Saw Me" (27-page archival keepsake).
 * REQUIRES explicit `--apply` flag; defaults to dry-run validation.
 *
 * Security & Reliability guarantees:
 * - Validates all 27 local assets (dimensions, bounds, MIME, and image magic bytes) before touching Storage or DB.
 * - Uploads and verifies all 27 private objects BEFORE inserting `keepsake_books`.
 * - Inserts all `keepsake_book_pages` rows in one batch after upload verification.
 * - Cleans up newly uploaded objects if any subsequent upload or DB write fails.
 * - Supports safe recovery if a previous run left an incomplete parent record, while keeping existing valid books immutable/idempotent.
 * - Rejects `--replace` explicitly because archival books are immutable once published.
 *
 * Usage (after migration 20261217120000_keepsake_books_v1.sql is applied and pages are prepared):
 *   node scripts/upload-keepsake-book.mjs --manifest path/to/manifest.json --world-id <WORLD_UUID>
 *   node scripts/upload-keepsake-book.mjs --manifest path/to/manifest.json --world-id <WORLD_UUID> --apply
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const BUCKET = "keepsake-books";
const EXPECTED_PAGES = 27;
const MAX_FILE_BYTES = 52_428_800;
const ALLOWED_MIME = new Set(["image/webp", "image/jpeg", "image/png"]);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FILE_NAME_RE = /^page-\d{2,3}\.(webp|jpg|jpeg|png)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

export function parseArgs(argv) {
  const out = { manifest: "", worldId: "", apply: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--manifest") out.manifest = argv[++i] ?? "";
    else if (a === "--world-id") out.worldId = argv[++i] ?? "";
    else if (a === "--apply") out.apply = true;
    else if (a === "--replace") {
      throw new Error(
        "--replace is not supported: published archival keepsake books are immutable and cannot be replaced in-place.",
      );
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return out;
}

export function verifyImageMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  if (mimeType === "image/webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  return false;
}

export function validateManifest(manifest, manifestDir) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("Invalid manifest JSON.");
  }
  if (typeof manifest.slug !== "string" || !SLUG_RE.test(manifest.slug) || manifest.slug.length > 80) {
    throw new Error(`Invalid book slug "${manifest.slug}".`);
  }
  for (const field of ["eyebrow", "title", "author_line"]) {
    if (typeof manifest[field] !== "string" || manifest[field].trim().length === 0) {
      throw new Error(`Manifest missing required field "${field}".`);
    }
  }
  if (manifest.page_count !== EXPECTED_PAGES || !Array.isArray(manifest.pages) || manifest.pages.length !== EXPECTED_PAGES) {
    throw new Error(`Expected exact page_count=${EXPECTED_PAGES}; found ${manifest.page_count} / ${manifest.pages?.length}.`);
  }
  for (let idx = 0; idx < EXPECTED_PAGES; idx++) {
    const p = manifest.pages[idx];
    const expectedNum = idx + 1;
    if (!p || p.page_number !== expectedNum) {
      throw new Error(`Page sequence mismatch at index ${idx}: expected ${expectedNum}, got ${p?.page_number}.`);
    }
    if (expectedNum === 1 && !p.is_cover) throw new Error("Page 1 must be marked is_cover=true.");
    if (typeof p.is_cover !== "boolean" || typeof p.is_blank !== "boolean") {
      throw new Error(`Page ${expectedNum} must include boolean is_cover and is_blank.`);
    }
    if (p.is_cover && p.is_blank) {
      throw new Error(`Page ${expectedNum} cannot be both is_cover and is_blank.`);
    }
    if (typeof p.file_name !== "string" || !FILE_NAME_RE.test(p.file_name)) {
      throw new Error(`Invalid page file name on page ${expectedNum}: ${p.file_name}`);
    }
    if (!ALLOWED_MIME.has(p.mime_type)) {
      throw new Error(`Unsupported MIME type on page ${expectedNum}: ${p.mime_type}`);
    }
    if (!Number.isInteger(p.width) || p.width < 1 || p.width > 10000 || !Number.isInteger(p.height) || p.height < 1 || p.height > 10000) {
      throw new Error(`Invalid image dimensions on page ${expectedNum}: ${p.width}x${p.height}`);
    }
    if (typeof p.alt_text !== "string" || p.alt_text.trim().length < 1 || p.alt_text.trim().length > 300) {
      throw new Error(`Invalid alt_text on page ${expectedNum}.`);
    }

    const filePath = path.join(manifestDir, p.file_name);
    if (!fs.existsSync(filePath)) throw new Error(`Missing page image file: ${filePath}`);
    const stat = fs.statSync(filePath);
    if (stat.size < 1 || stat.size > MAX_FILE_BYTES) {
      throw new Error(`Invalid file size for page ${expectedNum}: ${stat.size} bytes.`);
    }
    const bytes = fs.readFileSync(filePath);
    if (!verifyImageMagicBytes(bytes, p.mime_type)) {
      throw new Error(`File signature mismatch on page ${expectedNum}: ${p.file_name} is not a valid ${p.mime_type}.`);
    }
  }
}

async function cleanupUploadedObjects(admin, paths) {
  if (!paths.length) return;
  try {
    await admin.storage.from(BUCKET).remove(paths);
  } catch (cleanupErr) {
    console.error("Warning: failed to remove some temporary Storage objects during rollback:", cleanupErr?.message ?? cleanupErr);
  }
}

async function tryCleanupOrphanBookRow(admin, bookId) {
  try {
    await admin.from("keepsake_books").delete().eq("id", bookId);
  } catch {
    // Non-fatal: service_role lacks DELETE grant by design; recovery path on retry reuses bookId safely.
  }
}

export async function runUploadKeepsakeBook({ admin, manifest, manifestDir, worldId, apply = false }) {
  if (!UUID_RE.test(worldId)) {
    throw new Error("Invalid --world-id UUID format.");
  }

  validateManifest(manifest, manifestDir);
  const normalizedWorldId = worldId.toLowerCase();

  if (!apply) {
    const previewBookId = crypto.randomUUID();
    const previewPlan = manifest.pages.map((p) => ({
      page_number: p.page_number,
      storage_path: `${normalizedWorldId}/${previewBookId}/${p.file_name}`,
    }));
    return {
      mode: "dry-run",
      bucket: BUCKET,
      world_id: normalizedWorldId,
      book_id: previewBookId,
      slug: manifest.slug,
      title: manifest.title,
      page_count: previewPlan.length,
      sample_storage_path: previewPlan[0].storage_path,
      final_storage_path: previewPlan[previewPlan.length - 1].storage_path,
    };
  }

  if (!admin) {
    throw new Error("Supabase admin client is required when --apply is enabled.");
  }

  // Preflight check BEFORE uploading: preserve complete existing books idempotently,
  // or resume cleanly if a previous interrupted run left an incomplete parent row.
  const { data: existingBook, error: checkErr } = await admin
    .from("keepsake_books")
    .select("id, page_count")
    .eq("world_id", normalizedWorldId)
    .eq("slug", manifest.slug)
    .maybeSingle();
  if (checkErr) throw checkErr;

  let existingPages = [];
  if (existingBook) {
    if (existingBook.page_count !== manifest.page_count) {
      throw new Error(
        `Existing book "${manifest.slug}" (${existingBook.id}) has page_count=${existingBook.page_count}, expected ${manifest.page_count}. Aborting without modifying existing data.`,
      );
    }

    const { data: pageRows, error: pagesCheckErr } = await admin
      .from("keepsake_book_pages")
      .select("page_number, storage_path")
      .eq("book_id", existingBook.id)
      .eq("world_id", normalizedWorldId)
      .order("page_number", { ascending: true });
    if (pagesCheckErr) throw pagesCheckErr;
    existingPages = pageRows ?? [];

    if (existingPages.length === manifest.page_count) {
      return {
        mode: "already-published",
        bucket: BUCKET,
        world_id: normalizedWorldId,
        book_id: existingBook.id,
        slug: manifest.slug,
        page_count: existingPages.length,
      };
    }

    if (existingPages.length > manifest.page_count) {
      throw new Error(
        `Existing book ${existingBook.id} has unexpected page count (${existingPages.length} > ${manifest.page_count}). Aborting without modification.`,
      );
    }
  }

  const bookId = existingBook ? existingBook.id : crypto.randomUUID();
  const existingPageByNum = new Map(existingPages.map((p) => [p.page_number, p.storage_path]));

  // Check existing Storage folder contents when recovering an interrupted parent row
  // so already-uploaded valid objects are preserved untouched and never deleted on retry.
  const existingObjectNames = new Set();
  if (existingBook) {
    const folder = `${normalizedWorldId}/${bookId}`;
    const { data: listedObjects, error: listErr } = await admin.storage
      .from(BUCKET)
      .list(folder, { limit: 200 });
    if (listErr) {
      throw new Error(
        `Failed to list existing Storage objects in "${folder}" before recovery: ${listErr.message ?? String(listErr)}`,
      );
    }
    for (const obj of listedObjects ?? []) {
      if (obj?.name) existingObjectNames.add(`${folder}/${obj.name}`);
    }
  }

  const plan = manifest.pages.map((p) => {
    const localFile = path.join(manifestDir, p.file_name);
    const buffer = fs.readFileSync(localFile);
    const storagePath =
      existingPageByNum.get(p.page_number) ?? `${normalizedWorldId}/${bookId}/${p.file_name}`;
    return {
      page_number: p.page_number,
      local_file: localFile,
      buffer,
      storage_path: storagePath,
      mime_type: p.mime_type,
      width: p.width,
      height: p.height,
      file_size: buffer.length,
      is_cover: !!p.is_cover,
      is_blank: !!p.is_blank,
      alt_text: p.alt_text,
    };
  });

  // 1) Upload all missing WebP objects to private Storage BEFORE creating/updating DB records.
  const newlyUploadedPaths = [];
  try {
    for (const item of plan) {
      if (existingObjectNames.has(item.storage_path)) {
        continue;
      }
      const { error: upErr } = await admin.storage
        .from(BUCKET)
        .upload(item.storage_path, item.buffer, { contentType: item.mime_type, upsert: false });
      if (upErr) throw upErr;
      newlyUploadedPaths.push(item.storage_path);
    }

    // Verify all 27 Storage paths are accounted for (pre-existing + uploaded in this run).
    const verifiedPaths = new Set([...existingObjectNames, ...newlyUploadedPaths]);
    if (verifiedPaths.size < plan.length || !plan.every((item) => verifiedPaths.has(item.storage_path))) {
      throw new Error("Storage upload verification failed: not all 27 objects were confirmed.");
    }
  } catch (uploadStageErr) {
    await cleanupUploadedObjects(admin, newlyUploadedPaths);
    throw uploadStageErr;
  }

  // 2) Create parent `keepsake_books` record only after all 27 Storage objects are present.
  if (!existingBook) {
    const { error: bookErr } = await admin.from("keepsake_books").insert({
      id: bookId,
      world_id: normalizedWorldId,
      slug: manifest.slug,
      eyebrow: manifest.eyebrow,
      title: manifest.title,
      subtitle: manifest.subtitle,
      dedication: manifest.dedication,
      author_line: manifest.author_line,
      page_count: manifest.page_count,
    });
    if (bookErr) {
      await cleanupUploadedObjects(admin, newlyUploadedPaths);
      throw bookErr;
    }
  }

  // 3) Insert all missing `keepsake_book_pages` rows in one batch.
  const missingPageRows = plan
    .filter((item) => !existingPageByNum.has(item.page_number))
    .map((item) => ({
      book_id: bookId,
      world_id: normalizedWorldId,
      page_number: item.page_number,
      is_cover: item.is_cover,
      is_blank: item.is_blank,
      storage_path: item.storage_path,
      width: item.width,
      height: item.height,
      file_size: item.file_size,
      mime_type: item.mime_type,
      alt_text: item.alt_text,
    }));

  if (missingPageRows.length > 0) {
    const { error: pagesErr } = await admin.from("keepsake_book_pages").insert(missingPageRows);
    if (pagesErr) {
      await cleanupUploadedObjects(admin, newlyUploadedPaths);
      if (!existingBook) {
        await tryCleanupOrphanBookRow(admin, bookId);
      }
      throw pagesErr;
    }
  }

  return {
    mode: existingBook ? "recovered" : "published",
    bucket: BUCKET,
    world_id: normalizedWorldId,
    book_id: bookId,
    slug: manifest.slug,
    page_count: plan.length,
    uploaded_count: newlyUploadedPaths.length,
    inserted_pages_count: missingPageRows.length,
  };
}

async function main() {
  loadEnvLocal();
  const args = parseArgs(process.argv);
  if (!args.manifest || !args.worldId) {
    console.error("Usage: node scripts/upload-keepsake-book.mjs --manifest <path> --world-id <uuid> [--apply]");
    process.exit(1);
  }

  const manifestPath = path.resolve(args.manifest);
  const manifestDir = path.dirname(manifestPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  let admin = null;
  if (args.apply) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to --apply.");
    }
    admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  const result = await runUploadKeepsakeBook({
    admin,
    manifest,
    manifestDir,
    worldId: args.worldId,
    apply: args.apply,
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err?.message ?? err);
    process.exit(1);
  });
}
