import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildBookSpreads,
  clampPageIndex,
  clampSpreadIndex,
  computeProactiveRefreshDelayMs,
  DEFAULT_KEEPSAKE_SIGNED_URL_SECONDS,
  EXPECTED_KEEPSAKE_PAGES,
  getPreloadPageNumbers,
  primaryPageForSpread,
  spreadIndexForPage,
} from "../lib/keepsake/pages.ts";
import {
  canServeLocalDevKeepsake,
  getKeepsakeBook,
  getKeepsakeCoverUrl,
  KEEPSAKE_SIGNED_URL_SECONDS,
  refreshKeepsakeBookUrls,
  resolveLocalDevKeepsakeFile,
} from "../lib/data/keepsake.ts";
import {
  parseArgs,
  runUploadKeepsakeBook,
  verifyImageMagicBytes,
} from "../scripts/upload-keepsake-book.mjs";

const WEBP_FIXTURE = Buffer.from(
  "524946461a000000574542505650384c0d0000002f00000010071011118888fe0700",
  "hex",
);

function createTempManifestFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "olw-keepsake-test-"));
  const pages = [];
  for (let i = 1; i <= 27; i++) {
    const fileName = `page-${String(i).padStart(2, "0")}.webp`;
    fs.writeFileSync(path.join(dir, fileName), WEBP_FIXTURE);
    pages.push({
      page_number: i,
      file_name: fileName,
      is_cover: i === 1,
      is_blank: false,
      width: 1100,
      height: 1800,
      file_size: WEBP_FIXTURE.length,
      mime_type: "image/webp",
      alt_text: i === 1 ? "Cover" : i === 27 ? "Back cover" : `Page ${i}`,
    });
  }
  const manifest = {
    slug: "the-way-she-saw-me",
    eyebrow: "OUR YASHNA WORLD · SPECIAL COLLECTION",
    title: "The Way She Saw Me",
    subtitle: "A Man with True Friendship",
    dedication: "27 pages.",
    author_line: "AN ORIGINAL BOOK BY CHANDANA",
    page_count: 27,
    pages,
  };
  return { dir, manifest };
}

function createFakeAdmin({
  failUploadAtPage = null,
  failBookInsert = false,
  failPagesBatchInsert = false,
  failList = false,
  allowDeleteBook = false,
} = {}) {
  const state = {
    books: [],
    pages: [],
    storageObjects: new Map(),
    uploadCalls: 0,
    removeCalls: [],
    bookDeleteAttempted: 0,
    failUploadAtPage,
    failBookInsert,
    failPagesBatchInsert,
    failList,
  };

  const admin = {
    storage: {
      from() {
        return {
          async upload(storagePath, buffer) {
            state.uploadCalls += 1;
            const m = /page-(\d+)\.webp$/.exec(storagePath);
            const pageNum = m ? Number(m[1]) : 0;
            if (state.failUploadAtPage === pageNum) {
              return { error: new Error(`Simulated upload failure at page ${pageNum}`) };
            }
            state.storageObjects.set(storagePath, buffer);
            return { data: { path: storagePath }, error: null };
          },
          async list(folder) {
            if (state.failList) {
              return { data: null, error: new Error("Simulated storage list failure") };
            }
            const prefix = `${folder}/`;
            const items = [];
            for (const key of state.storageObjects.keys()) {
              if (key.startsWith(prefix)) {
                items.push({ name: key.slice(prefix.length) });
              }
            }
            return { data: items, error: null };
          },
          async remove(paths) {
            state.removeCalls.push([...paths]);
            for (const p of paths) state.storageObjects.delete(p);
            return { data: paths, error: null };
          },
        };
      },
    },
    from(table) {
      if (table === "keepsake_books") {
        const filters = {};
        return {
          select() {
            return {
              eq(col, val) {
                filters[col] = val;
                return this;
              },
              async maybeSingle() {
                const found = state.books.find(
                  (b) => b.world_id === filters.world_id && b.slug === filters.slug,
                );
                return { data: found ?? null, error: null };
              },
            };
          },
          async insert(row) {
            if (state.failBookInsert) {
              return { error: new Error("Simulated keepsake_books insert failure") };
            }
            if (state.books.some((b) => b.world_id === row.world_id && b.slug === row.slug)) {
              return { error: new Error("duplicate key keepsake_books_world_slug_unique") };
            }
            state.books.push({ ...row });
            return { error: null };
          },
          delete() {
            return {
              async eq(col, val) {
                state.bookDeleteAttempted += 1;
                if (!allowDeleteBook) {
                  return { error: new Error("permission denied for table keepsake_books") };
                }
                const idx = state.books.findIndex((b) => b[col] === val);
                if (idx >= 0) state.books.splice(idx, 1);
                return { error: null };
              },
            };
          },
        };
      }

      if (table === "keepsake_book_pages") {
        const filters = {};
        return {
          select() {
            return {
              eq(col, val) {
                filters[col] = val;
                return this;
              },
              order() {
                const rows = state.pages
                  .filter((p) => p.book_id === filters.book_id && p.world_id === filters.world_id)
                  .sort((a, b) => a.page_number - b.page_number);
                return Promise.resolve({ data: rows, error: null });
              },
            };
          },
          async insert(rows) {
            if (state.failPagesBatchInsert) {
              return { error: new Error("Simulated keepsake_book_pages batch insert failure") };
            }
            for (const r of rows) {
              state.pages.push({ ...r });
            }
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };

  return { admin, state };
}

test("buildBookSpreads pairs 27 pages cleanly with standalone cover and final spread", () => {
  const spreads = buildBookSpreads(EXPECTED_KEEPSAKE_PAGES);
  assert.equal(spreads.length, 14);
  assert.deepEqual(spreads[0], {
    index: 0,
    left: null,
    right: 1,
    label: "Cover · Page 1 of 27",
  });
  assert.deepEqual(spreads[1], {
    index: 1,
    left: 2,
    right: 3,
    label: "Pages 2–3 of 27",
  });
  assert.deepEqual(spreads[12], {
    index: 12,
    left: 24,
    right: 25,
    label: "Pages 24–25 of 27",
  });
  assert.deepEqual(spreads[13], {
    index: 13,
    left: 26,
    right: 27,
    label: "Pages 26–27 of 27",
  });
});

test("spreadIndexForPage and primaryPageForSpread preserve position across desktop and mobile", () => {
  assert.equal(spreadIndexForPage(1, 27), 0);
  assert.equal(spreadIndexForPage(2, 27), 1);
  assert.equal(spreadIndexForPage(3, 27), 1);
  assert.equal(spreadIndexForPage(26, 27), 13);
  assert.equal(spreadIndexForPage(27, 27), 13);
  assert.equal(spreadIndexForPage(99, 27), 13);

  assert.equal(primaryPageForSpread(0, 27), 1);
  assert.equal(primaryPageForSpread(1, 27), 2);
  assert.equal(primaryPageForSpread(13, 27), 26);
});

test("page and spread clamp helpers guard boundary indices safely", () => {
  assert.equal(clampPageIndex(-4, 27), 0);
  assert.equal(clampPageIndex(0, 27), 0);
  assert.equal(clampPageIndex(26, 27), 26);
  assert.equal(clampPageIndex(999, 27), 26);
  assert.equal(clampPageIndex(Number.NaN, 27), 0);

  assert.equal(clampSpreadIndex(-2, 14), 0);
  assert.equal(clampSpreadIndex(13, 14), 13);
  assert.equal(clampSpreadIndex(50, 14), 13);
});

test("getPreloadPageNumbers bounds adjacent pages within 1..27", () => {
  assert.deepEqual(getPreloadPageNumbers([null, 1], 27, 2), [1, 2, 3]);
  assert.deepEqual(getPreloadPageNumbers([2, 3], 27, 2), [1, 2, 3, 4, 5]);
  assert.deepEqual(getPreloadPageNumbers([26, 27], 27, 2), [24, 25, 26, 27]);
});

test("parseArgs rejects --replace and verifyImageMagicBytes validates binary headers", () => {
  assert.throws(
    () => parseArgs(["node", "script", "--manifest", "m.json", "--world-id", "w", "--replace"]),
    /--replace is not supported/i,
  );
  assert.equal(verifyImageMagicBytes(WEBP_FIXTURE, "image/webp"), true);
  assert.equal(verifyImageMagicBytes(WEBP_FIXTURE, "image/png"), false);
  assert.equal(verifyImageMagicBytes(Buffer.from("not-an-image"), "image/webp"), false);
});

test("runUploadKeepsakeBook rolls back uploaded objects on partial failure, recovers safely, and stays idempotent", async () => {
  const worldId = "da6ee72b-0b39-4b9d-8e28-f42f5494faec";
  const { dir, manifest } = createTempManifestFixture();

  try {
    // 1) Failure during mid-upload cleans up partial Storage uploads and writes zero DB rows
    const midFail = createFakeAdmin({ failUploadAtPage: 14 });
    await assert.rejects(
      () => runUploadKeepsakeBook({ admin: midFail.admin, manifest, manifestDir: dir, worldId, apply: true }),
      /Simulated upload failure at page 14/,
    );
    assert.equal(midFail.state.books.length, 0);
    assert.equal(midFail.state.pages.length, 0);
    assert.equal(midFail.state.storageObjects.size, 0);
    assert.equal(midFail.state.removeCalls[0]?.length, 13);

    // 2) Failure inserting parent keepsake_books rolls back all 27 Storage uploads
    const bookFail = createFakeAdmin({ failBookInsert: true });
    await assert.rejects(
      () => runUploadKeepsakeBook({ admin: bookFail.admin, manifest, manifestDir: dir, worldId, apply: true }),
      /Simulated keepsake_books insert failure/,
    );
    assert.equal(bookFail.state.books.length, 0);
    assert.equal(bookFail.state.storageObjects.size, 0);
    assert.equal(bookFail.state.removeCalls[0]?.length, 27);

    // 3) Batch page-insert failure rolls back all 27 blobs cleanly; retry recovers existing book cleanly without duplicates
    const recoverSim = createFakeAdmin({ failPagesBatchInsert: true, allowDeleteBook: false });
    await assert.rejects(
      () => runUploadKeepsakeBook({ admin: recoverSim.admin, manifest, manifestDir: dir, worldId, apply: true }),
      /Simulated keepsake_book_pages batch insert failure/,
    );
    assert.equal(recoverSim.state.books.length, 1);
    assert.equal(recoverSim.state.pages.length, 0);
    assert.equal(recoverSim.state.storageObjects.size, 0);

    // Recover using same parent book id
    recoverSim.state.failPagesBatchInsert = false;
    const recovered = await runUploadKeepsakeBook({
      admin: recoverSim.admin,
      manifest,
      manifestDir: dir,
      worldId,
      apply: true,
    });
    assert.equal(recovered.mode, "recovered");
    assert.equal(recovered.page_count, 27);
    assert.equal(recoverSim.state.books.length, 1);
    assert.equal(recoverSim.state.pages.length, 27);
    assert.equal(recoverSim.state.storageObjects.size, 27);

    // 4) Re-running against valid 27/27 book stays idempotent and never deletes anything
    const again = await runUploadKeepsakeBook({
      admin: recoverSim.admin,
      manifest,
      manifestDir: dir,
      worldId,
      apply: true,
    });
    assert.equal(again.mode, "already-published");
    assert.equal(again.book_id, recovered.book_id);
    assert.equal(recoverSim.state.pages.length, 27);
    assert.equal(recoverSim.state.storageObjects.size, 27);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runUploadKeepsakeBook aborts cleanly on storage list errors without deleting existing objects", async () => {
  const worldId = "da6ee72b-0b39-4b9d-8e28-f42f5494faec";
  const bookId = "11111111-1111-4111-8111-111111111111";
  const { dir, manifest } = createTempManifestFixture();

  try {
    const { admin, state } = createFakeAdmin({ failList: true });
    state.books.push({
      id: bookId,
      world_id: worldId,
      slug: manifest.slug,
      eyebrow: manifest.eyebrow,
      title: manifest.title,
      subtitle: manifest.subtitle,
      dedication: manifest.dedication,
      author_line: manifest.author_line,
      page_count: 27,
    });
    state.storageObjects.set(`${worldId}/${bookId}/page-01.webp`, WEBP_FIXTURE);
    state.storageObjects.set(`${worldId}/${bookId}/page-02.webp`, WEBP_FIXTURE);

    await assert.rejects(
      () => runUploadKeepsakeBook({ admin, manifest, manifestDir: dir, worldId, apply: true }),
      /Failed to list existing Storage objects in .* before recovery: Simulated storage list failure/,
    );
    assert.equal(state.storageObjects.size, 2);
    assert.equal(state.removeCalls.length, 0);
    assert.equal(state.uploadCalls, 0);
    assert.equal(state.books.length, 1);
    assert.equal(state.pages.length, 0);
    assert.equal(state.bookDeleteAttempted, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runUploadKeepsakeBook aborts safely on page_count mismatch without modifying or deleting existing data", async () => {
  const worldId = "da6ee72b-0b39-4b9d-8e28-f42f5494faec";
  const bookId = "22222222-2222-4222-8222-222222222222";
  const { dir, manifest } = createTempManifestFixture();

  try {
    const { admin, state } = createFakeAdmin();
    state.books.push({
      id: bookId,
      world_id: worldId,
      slug: manifest.slug,
      eyebrow: manifest.eyebrow,
      title: manifest.title,
      subtitle: manifest.subtitle,
      dedication: manifest.dedication,
      author_line: manifest.author_line,
      page_count: 10,
    });
    state.storageObjects.set(`${worldId}/${bookId}/page-01.webp`, WEBP_FIXTURE);

    await assert.rejects(
      () => runUploadKeepsakeBook({ admin, manifest, manifestDir: dir, worldId, apply: true }),
      /has page_count=10, expected 27\. Aborting without modifying existing data\./,
    );
    assert.equal(state.storageObjects.size, 1);
    assert.equal(state.removeCalls.length, 0);
    assert.equal(state.uploadCalls, 0);
    assert.equal(state.books.length, 1);
    assert.equal(state.books[0].id, bookId);
    assert.equal(state.pages.length, 0);
    assert.equal(state.bookDeleteAttempted, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("canServeLocalDevKeepsake disables local dev assets outside local development and on Vercel", () => {
  const prevVercel = process.env.VERCEL;
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    assert.equal(canServeLocalDevKeepsake(), false);
    assert.equal(resolveLocalDevKeepsakeFile("manifest.json"), null);

    process.env.NODE_ENV = "development";
    process.env.VERCEL = "1";
    assert.equal(canServeLocalDevKeepsake(), false);
    assert.equal(resolveLocalDevKeepsakeFile("manifest.json"), null);

    delete process.env.VERCEL;
    process.env.VERCEL_ENV = "production";
    assert.equal(canServeLocalDevKeepsake(), false);

    delete process.env.VERCEL_ENV;
    process.env.NODE_ENV = "development";
    assert.equal(canServeLocalDevKeepsake(), true);
    assert.ok(
      resolveLocalDevKeepsakeFile("manifest.json")?.endsWith(
        path.join("dev-assets", "the-way-she-saw-me", "manifest.json"),
      ),
    );
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test("refreshKeepsakeBookUrls and getKeepsakeBook use 600s TTL and proactive refresh targets ~75% of TTL", async () => {
  assert.equal(KEEPSAKE_SIGNED_URL_SECONDS, 600);
  assert.equal(DEFAULT_KEEPSAKE_SIGNED_URL_SECONDS, 600);
  assert.equal(computeProactiveRefreshDelayMs(600), 450_000);
  assert.equal(computeProactiveRefreshDelayMs(120), 90_000);
  assert.equal(computeProactiveRefreshDelayMs(undefined), 450_000);
  assert.equal(computeProactiveRefreshDelayMs(null), 450_000);
  assert.equal(computeProactiveRefreshDelayMs(0), 450_000);
  assert.equal(computeProactiveRefreshDelayMs(-10), 450_000);
  assert.equal(computeProactiveRefreshDelayMs(Number.NaN), 450_000);

  const worldId = "da6ee72b-0b39-4b9d-8e28-f42f5494faec";
  const signedTtls = [];
  const fakeClient = {
    from(table) {
      if (table === "keepsake_books") {
        return {
          select() { return this; },
          eq() { return this; },
          async maybeSingle() {
            return {
              data: {
                id: "book-1",
                slug: "the-way-she-saw-me",
                eyebrow: "OUR YASHNA WORLD · SPECIAL COLLECTION",
                title: "The Way She Saw Me",
                subtitle: "A Man with True Friendship",
                dedication: "27 pages.",
                author_line: "AN ORIGINAL BOOK BY CHANDANA",
                page_count: 2,
              },
              error: null,
            };
          },
        };
      }
      if (table === "keepsake_book_pages") {
        return {
          select() { return this; },
          eq() { return this; },
          order() { return this; },
          async returns() {
            return {
              data: [
                {
                  id: "p1",
                  page_number: 1,
                  is_cover: true,
                  is_blank: false,
                  storage_path: `${worldId}/book-1/page-01.webp`,
                  width: 1100,
                  height: 1800,
                  mime_type: "image/webp",
                  alt_text: "Cover",
                },
                {
                  id: "p2",
                  page_number: 2,
                  is_cover: false,
                  is_blank: false,
                  storage_path: `${worldId}/book-1/page-02.webp`,
                  width: 1100,
                  height: 1800,
                  mime_type: "image/webp",
                  alt_text: "Page 2",
                },
              ],
              error: null,
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    storage: {
      from() {
        return {
          async createSignedUrls(paths, ttlSeconds) {
            signedTtls.push(ttlSeconds);
            return {
              data: paths.map((p, idx) => ({ path: p, signedUrl: `https://signed.example/${idx + 1}` })),
              error: null,
            };
          },
        };
      },
    },
  };

  const initial = await getKeepsakeBook(fakeClient, "the-way-she-saw-me", worldId);
  assert.equal(initial.status, "ready");
  assert.equal(initial.source, "supabase");
  assert.equal(initial.expiresInSeconds, 600);
  assert.equal(initial.pages.length, 2);

  assert.equal(await refreshKeepsakeBookUrls(fakeClient, "../bad-slug", worldId), null);
  const res = await refreshKeepsakeBookUrls(fakeClient, "the-way-she-saw-me", worldId);
  assert.deepEqual(res, {
    urls: {
      p1: "https://signed.example/1",
      p2: "https://signed.example/2",
    },
    expiresInSeconds: 600,
  });
  assert.deepEqual(signedTtls, [600, 600]);
});

test("getKeepsakeCoverUrl signs only page 1 with 600s TTL and fails safely to null", async () => {
  const worldId = "da6ee72b-0b39-4b9d-8e28-f42f5494faec";
  const signedCalls = [];
  const fakeClient = {
    from(table) {
      if (table === "keepsake_book_pages") {
        return {
          select() { return this; },
          eq() { return this; },
          async maybeSingle() {
            return { data: { storage_path: `${worldId}/book-1/page-01.webp` }, error: null };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    storage: {
      from() {
        return {
          async createSignedUrls(paths, ttlSeconds) {
            signedCalls.push({ paths, ttlSeconds });
            return {
              data: paths.map((p) => ({ path: p, signedUrl: "https://signed.example/cover-01" })),
              error: null,
            };
          },
        };
      },
    },
  };

  assert.equal(await getKeepsakeCoverUrl(fakeClient, "../bad-slug", worldId), null);
  const coverUrl = await getKeepsakeCoverUrl(fakeClient, "the-way-she-saw-me", worldId);
  assert.equal(coverUrl, "https://signed.example/cover-01");
  assert.deepEqual(signedCalls, [
    { paths: [`${worldId}/book-1/page-01.webp`], ttlSeconds: 600 },
  ]);
});
