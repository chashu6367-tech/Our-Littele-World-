import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  canShowNotificationPreview,
  formatUnreadAriaLabel,
  formatUnreadBadgeCount,
  getNotificationCategoryLabel,
  mergeNotificationPages,
} from "../lib/notifications/ui.ts";
import {
  buildNotificationCursorFilter,
  clampNotificationsLimit,
  DEFAULT_NOTIFICATIONS_LIMIT,
  dismissNotification,
  fetchNotifications,
  formatNotificationTimestamp,
  getNotificationHistory,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  MAX_NOTIFICATIONS_LIMIT,
  resolveAccessibleNotificationTarget,
  resolveNotificationActorLabel,
  resolveSafeNotificationTargetPath,
} from "../lib/data/notifications.ts";

const WORLD_ID = "da6ee72b-0b39-4b9d-8e28-f42f5494faec";
const OTHER_WORLD_ID = "99999999-9999-4999-8999-999999999999";
const YASHU_ID = "248fbf6f-83ba-4f69-a86d-c998b6d828af";
const CHANDANA_ID = "315e0e90-805a-48ca-ad22-fee8cf590a00";
const LETTER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMORY_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PLACE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MILESTONE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SURPRISE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const NOW_ISO = "2026-12-19T08:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

function makeRow(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    world_id: WORLD_ID,
    recipient_id: CHANDANA_ID,
    actor_id: YASHU_ID,
    type: "new_content",
    action: "created",
    title: "Yashu wrote you a letter",
    body: "A quiet note",
    reference_type: "letter",
    reference_id: LETTER_ID,
    target_path: `/world/letters/${LETTER_ID}`,
    visible_at: "2026-12-19T06:00:00.000Z",
    read_at: null,
    dismissed_at: null,
    created_at: "2026-12-19T06:00:00.000Z",
    ...overrides,
  };
}

/**
 * Stateful mock of Supabase PostgREST client enforcing the exact filter chains issued by lib/data/notifications.ts.
 * Records every UPDATE payload, filter, and RPC call so tests verify strict column & predicate scoping.
 */
function createFakeSupabase({
  rows = [],
  partnerLabels = { [YASHU_ID]: "Yashu", [CHANDANA_ID]: "Chandana" },
  failLabelsRpc = false,
  hiddenReferenceIds = new Set(),
} = {}) {
  const store = rows.map((r) => ({ ...r }));
  const audit = {
    updates: [],
    rpcs: [],
    selectColumns: [],
    deleteCalls: 0,
    insertCalls: 0,
  };

  function parseCursorOr(expr) {
    const m = /^created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)$/.exec(expr);
    if (!m) throw new Error(`Unexpected OR filter: ${expr}`);
    const [, ltIso, eqIso, ltId] = m;
    const ltMs = Date.parse(ltIso);
    const eqMs = Date.parse(eqIso);
    return (row) => {
      const rMs = Date.parse(row.created_at);
      return rMs < ltMs || (rMs === eqMs && row.id < ltId);
    };
  }

  function makeQuery(table) {
    assert.equal(table, "notifications");
    const state = {
      op: "select",
      selectCols: null,
      selectOpts: null,
      patch: null,
      filters: [],
      orders: [],
      limitVal: null,
    };

    const applyFilters = (input, simulateRls = true) =>
      input.filter((row) => {
        if (simulateRls && row.reference_id && hiddenReferenceIds.has(row.reference_id)) {
          return false;
        }
        return state.filters.every((fn) => fn(row));
      });

    const sortRows = (input) => {
      if (state.orders.length === 0) return input;
      return [...input].sort((a, b) => {
        for (const { col, ascending } of state.orders) {
          if (a[col] === b[col]) continue;
          const cmp = a[col] < b[col] ? -1 : 1;
          return ascending ? cmp : -cmp;
        }
        return 0;
      });
    };

    const execute = async () => {
      if (state.op === "select") {
        const filtered = sortRows(applyFilters(store));
        const sliced = state.limitVal !== null ? filtered.slice(0, state.limitVal) : filtered;
        if (state.selectOpts?.head) {
          return { data: null, count: filtered.length, error: null };
        }
        return { data: sliced.map((r) => ({ ...r })), count: filtered.length, error: null };
      }

      if (state.op === "update") {
        const matched = applyFilters(store);
        const updated = [];
        for (const row of matched) {
          Object.assign(row, state.patch);
          updated.push({ ...row });
        }
        audit.updates.push({
          patch: { ...state.patch },
          matchedIds: updated.map((r) => r.id),
          filtersMeta: state.filterMeta ?? [],
        });
        return { data: updated, error: null };
      }

      throw new Error(`Unsupported op: ${state.op}`);
    };

    const filterMeta = [];
    state.filterMeta = filterMeta;

    const builder = {
      select(cols, opts) {
        state.selectCols = cols;
        state.selectOpts = opts ?? null;
        if (state.op === "select") audit.selectColumns.push(cols);
        return builder;
      },
      update(patch) {
        state.op = "update";
        state.patch = patch;
        return builder;
      },
      insert() {
        audit.insertCalls += 1;
        throw new Error("Client INSERT must never be called");
      },
      delete() {
        audit.deleteCalls += 1;
        throw new Error("Client DELETE must never be called");
      },
      eq(col, val) {
        filterMeta.push(["eq", col, val]);
        state.filters.push((r) => r[col] === val);
        return builder;
      },
      lte(col, val) {
        filterMeta.push(["lte", col, val]);
        const targetMs = Date.parse(val);
        state.filters.push((r) => Date.parse(r[col]) <= targetMs);
        return builder;
      },
      is(col, val) {
        filterMeta.push(["is", col, val]);
        state.filters.push((r) => r[col] === val);
        return builder;
      },
      or(expr) {
        filterMeta.push(["or", expr]);
        state.filters.push(parseCursorOr(expr));
        return builder;
      },
      order(col, opts) {
        state.orders.push({ col, ascending: opts?.ascending ?? true });
        return builder;
      },
      limit(n) {
        state.limitVal = n;
        return builder;
      },
      returns() {
        return execute();
      },
      async maybeSingle() {
        const res = await execute();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      then(onFulfilled, onRejected) {
        return execute().then(onFulfilled, onRejected);
      },
    };

    return builder;
  }

  return {
    store,
    audit,
    client: {
      from: (table) => makeQuery(table),
      async rpc(fn, args) {
        audit.rpcs.push({ fn, args });
        if (fn !== "get_world_partner_labels") {
          return { data: null, error: new Error(`Unexpected RPC: ${fn}`) };
        }
        if (failLabelsRpc) {
          return { data: null, error: { message: "rpc unavailable" } };
        }
        const rows = (args.p_user_ids ?? [])
          .filter((id) => partnerLabels[id])
          .map((id) => ({ user_id: id, canonical_label: partnerLabels[id] }));
        return { data: rows, error: null };
      },
    },
  };
}

test("IST formatting, limit clamping, canonical actor labels, and cursor validation", () => {
  assert.equal(formatNotificationTimestamp("2026-12-18T18:30:00.000Z"), "19 Dec 2026, 12:00 AM IST");
  assert.equal(formatNotificationTimestamp("2026-12-19T08:15:00.000Z"), "19 Dec 2026, 1:45 PM IST");
  assert.equal(formatNotificationTimestamp("invalid"), "");
  assert.equal(formatNotificationTimestamp(null), "");

  assert.equal(clampNotificationsLimit(undefined), DEFAULT_NOTIFICATIONS_LIMIT);
  assert.equal(clampNotificationsLimit(0), 1);
  assert.equal(clampNotificationsLimit(999), MAX_NOTIFICATIONS_LIMIT);
  assert.equal(clampNotificationsLimit(10.8), 10);

  assert.equal(resolveNotificationActorLabel(null, {}), "System");
  assert.equal(resolveNotificationActorLabel(YASHU_ID, { [YASHU_ID]: "Yashu" }), "Yashu");
  assert.equal(resolveNotificationActorLabel(YASHU_ID, {}), "Partner");

  // Cursor filter preserves microseconds and rejects injection attempts
  assert.equal(
    buildNotificationCursorFilter({
      createdAt: "2026-12-19T06:00:00.123456Z",
      id: LETTER_ID,
    }),
    `created_at.lt.2026-12-19T06:00:00.123456Z,and(created_at.eq.2026-12-19T06:00:00.123456Z,id.lt.${LETTER_ID})`,
  );
  assert.equal(
    buildNotificationCursorFilter({ createdAt: "2026-12-19T06:00:00Z,id.neq.1", id: LETTER_ID }),
    null,
  );
  assert.equal(
    buildNotificationCursorFilter({ createdAt: "2026-12-19T06:00:00Z", id: "not-a-uuid" }),
    null,
  );
});

test("resolveSafeNotificationTargetPath validates allowlisted routes and reference pairs", () => {
  assert.equal(
    resolveSafeNotificationTargetPath(`/world/letters/${LETTER_ID}`, "letter", LETTER_ID),
    `/world/letters/${LETTER_ID}`,
  );
  assert.equal(
    resolveSafeNotificationTargetPath("/world/letters/handwritten", "handwritten_letter", LETTER_ID),
    "/world/letters/handwritten",
  );
  assert.equal(
    resolveSafeNotificationTargetPath(`/world/memories/${MEMORY_ID}`, "memory", MEMORY_ID),
    `/world/memories/${MEMORY_ID}`,
  );
  assert.equal(resolveSafeNotificationTargetPath("/world/dreams", "dream", MEMORY_ID), "/world/dreams");
  assert.equal(
    resolveSafeNotificationTargetPath(`/world/places/${PLACE_ID}`, "place", PLACE_ID),
    `/world/places/${PLACE_ID}`,
  );
  assert.equal(resolveSafeNotificationTargetPath("/world/surprises", "surprise", SURPRISE_ID), "/world/surprises");
  assert.equal(
    resolveSafeNotificationTargetPath(`/world/story/${MILESTONE_ID}`, "milestone", MILESTONE_ID),
    `/world/story/${MILESTONE_ID}`,
  );
  assert.equal(resolveSafeNotificationTargetPath("/world/birthday", null, null), "/world/birthday");

  // Unsafe / mismatched destinations must fail closed to null
  assert.equal(resolveSafeNotificationTargetPath("https://evil.example/phish", "letter", LETTER_ID), null);
  assert.equal(resolveSafeNotificationTargetPath("//evil.example/world/dreams", "dream", MEMORY_ID), null);
  assert.equal(resolveSafeNotificationTargetPath(`/world/memories/${MEMORY_ID}`, "letter", LETTER_ID), null);
  assert.equal(resolveSafeNotificationTargetPath("/world/birthday?x=1", null, null), null);
  assert.equal(resolveSafeNotificationTargetPath("/world/memories/not-a-uuid", "memory", "not-a-uuid"), null);
  assert.equal(resolveSafeNotificationTargetPath("/world/birthday", "memory", null), null);
});

test("fetchNotifications, getNotificationHistory, and getUnreadNotificationCount enforce recipient isolation and pagination", async () => {
  const n1 = makeRow({
    id: "11111111-1111-4111-8111-111111111101",
    created_at: "2026-12-19T07:00:00.000Z",
    visible_at: "2026-12-19T07:00:00.000Z",
  });
  const n2 = makeRow({
    id: "11111111-1111-4111-8111-111111111102",
    actor_id: null,
    type: "milestone_reminder",
    action: "birthday_reveal",
    title: "A birthday chapter awaits",
    reference_type: null,
    reference_id: null,
    target_path: "/world/birthday",
    created_at: "2026-12-19T06:00:00.000Z",
    visible_at: "2026-12-18T18:30:00.000Z",
    read_at: "2026-12-19T06:30:00.000Z",
  });
  const nDismissed = makeRow({
    id: "11111111-1111-4111-8111-111111111103",
    created_at: "2026-12-19T05:00:00.000Z",
    visible_at: "2026-12-19T05:00:00.000Z",
    dismissed_at: "2026-12-19T05:30:00.000Z",
  });
  const nFutureLocked = makeRow({
    id: "11111111-1111-4111-8111-111111111104",
    reference_type: "surprise",
    reference_id: SURPRISE_ID,
    target_path: "/world/surprises",
    visible_at: "2026-12-25T00:00:00.000Z",
    created_at: "2026-12-19T07:30:00.000Z",
  });
  const nYashu = makeRow({
    id: "11111111-1111-4111-8111-111111111105",
    recipient_id: YASHU_ID,
    actor_id: CHANDANA_ID,
    title: "Chandana shared a memory",
    reference_type: "memory",
    reference_id: MEMORY_ID,
    target_path: `/world/memories/${MEMORY_ID}`,
  });
  const nOtherWorld = makeRow({
    id: "11111111-1111-4111-8111-111111111106",
    world_id: OTHER_WORLD_ID,
    recipient_id: CHANDANA_ID,
  });

  const { client, audit } = createFakeSupabase({
    rows: [n1, n2, nDismissed, nFutureLocked, nYashu, nOtherWorld],
  });

  const chandanaCtx = { userId: CHANDANA_ID, worldId: WORLD_ID };
  const yashuCtx = { userId: YASHU_ID, worldId: WORLD_ID };

  // Chandana gets paginated live inbox (excludes dismissed, future-locked, Yashu's row, other world)
  const page1 = await fetchNotifications(client, chandanaCtx, { limit: 1, nowMs: NOW_MS });
  assert.equal(page1.items.length, 1);
  assert.equal(page1.items[0].id, n1.id);
  assert.equal(page1.items[0].actorLabel, "Yashu");
  assert.equal(page1.items[0].isRead, false);
  assert.equal(page1.hasMore, true);
  assert.ok(page1.nextCursor);

  const page2 = await fetchNotifications(client, chandanaCtx, {
    limit: 2,
    cursor: page1.nextCursor,
    nowMs: NOW_MS,
  });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, n2.id);
  assert.equal(page2.items[0].actorLabel, "System");
  assert.equal(page2.items[0].targetPath, "/world/birthday");
  assert.equal(page2.items[0].isRead, true);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.nextCursor, null);

  // Never selects dedupe_key in client payload
  assert.ok(audit.selectColumns.every((cols) => !cols.includes("dedupe_key")));

  // History includes dismissed rows for the caller only
  const history = await getNotificationHistory(client, chandanaCtx, { nowMs: NOW_MS });
  assert.deepEqual(
    history.items.map((i) => i.id),
    [n1.id, n2.id, nDismissed.id],
  );

  // Unread counts stay strictly isolated per partner
  assert.equal(await getUnreadNotificationCount(client, chandanaCtx, { nowMs: NOW_MS }), 1);
  assert.equal(await getUnreadNotificationCount(client, yashuCtx, { nowMs: NOW_MS }), 1);
});

test("canonical actor label falls back neutrally to Partner when RPC fails", async () => {
  const { client } = createFakeSupabase({
    rows: [makeRow()],
    failLabelsRpc: true,
  });
  const res = await fetchNotifications(client, { userId: CHANDANA_ID, worldId: WORLD_ID }, { nowMs: NOW_MS });
  assert.equal(res.items[0].actorLabel, "Partner");
});

test("markNotificationRead, markAllNotificationsRead, and dismissNotification preserve timestamps and isolate partners", async () => {
  const existingReadAt = "2026-12-18T10:00:00.000Z";
  const existingDismissedAt = "2026-12-18T11:00:00.000Z";

  const unreadA = makeRow({ id: "22222222-2222-4222-8222-222222222201" });
  const unreadB = makeRow({ id: "22222222-2222-4222-8222-222222222202" });
  const alreadyRead = makeRow({
    id: "22222222-2222-4222-8222-222222222203",
    read_at: existingReadAt,
  });
  const alreadyDismissed = makeRow({
    id: "22222222-2222-4222-8222-222222222204",
    dismissed_at: existingDismissedAt,
  });
  const futureLocked = makeRow({
    id: "22222222-2222-4222-8222-222222222205",
    visible_at: "2026-12-25T00:00:00.000Z",
  });
  const yashuUnread = makeRow({
    id: "22222222-2222-4222-8222-222222222206",
    recipient_id: YASHU_ID,
    actor_id: CHANDANA_ID,
  });

  const { client, store, audit } = createFakeSupabase({
    rows: [unreadA, unreadB, alreadyRead, alreadyDismissed, futureLocked, yashuUnread],
  });
  const chandanaCtx = { userId: CHANDANA_ID, worldId: WORLD_ID };
  const yashuCtx = { userId: YASHU_ID, worldId: WORLD_ID };

  // Rejects invalid notification UUID
  const bad = await markNotificationRead(client, chandanaCtx, "not-a-uuid", { nowMs: NOW_MS });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "invalid_id");

  // Cannot mark partner's or future-locked notification read
  const crossPartner = await markNotificationRead(client, chandanaCtx, yashuUnread.id, { nowMs: NOW_MS });
  assert.equal(crossPartner.ok, false);
  assert.equal(crossPartner.reason, "not_found");

  const early = await markNotificationRead(client, chandanaCtx, futureLocked.id, { nowMs: NOW_MS });
  assert.equal(early.ok, false);
  assert.equal(early.reason, "not_found");

  // Mark one unread row as read (payload updates read_at only)
  const one = await markNotificationRead(client, chandanaCtx, unreadA.id, { nowMs: NOW_MS });
  assert.equal(one.ok, true);
  assert.equal(one.updatedCount, 1);
  assert.deepEqual(Object.keys(audit.updates[audit.updates.length - 1].patch), ["read_at"]);

  // Re-marking already-read preserves original timestamp
  const reRead = await markNotificationRead(client, chandanaCtx, alreadyRead.id, { nowMs: NOW_MS });
  assert.equal(reRead.ok, false);
  assert.equal(reRead.reason, "already_processed");
  assert.equal(store.find((r) => r.id === alreadyRead.id).read_at, existingReadAt);

  // Mark-all-read strictly filters read_at IS NULL and dismissed_at IS NULL and ignores Yashu's row
  const all = await markAllNotificationsRead(client, chandanaCtx, { nowMs: NOW_MS });
  assert.equal(all.ok, true);
  assert.equal(all.updatedCount, 1); // only unreadB
  const allUpdate = audit.updates[audit.updates.length - 1];
  assert.deepEqual(Object.keys(allUpdate.patch), ["read_at"]);
  assert.ok(allUpdate.filtersMeta.some(([op, col, val]) => op === "is" && col === "read_at" && val === null));
  assert.ok(allUpdate.filtersMeta.some(([op, col, val]) => op === "is" && col === "dismissed_at" && val === null));
  assert.equal(store.find((r) => r.id === alreadyRead.id).read_at, existingReadAt);
  assert.equal(store.find((r) => r.id === alreadyDismissed.id).read_at, null);
  assert.equal(store.find((r) => r.id === futureLocked.id).read_at, null);
  assert.equal(store.find((r) => r.id === yashuUnread.id).read_at, null);
  assert.equal(await getUnreadNotificationCount(client, chandanaCtx, { nowMs: NOW_MS }), 0);
  assert.equal(await getUnreadNotificationCount(client, yashuCtx, { nowMs: NOW_MS }), 1);

  // Dismiss preserves existing read_at and updates only dismissed_at
  const dis = await dismissNotification(client, chandanaCtx, alreadyRead.id, { nowMs: NOW_MS });
  assert.equal(dis.ok, true);
  assert.equal(dis.updatedCount, 1);
  assert.deepEqual(Object.keys(audit.updates[audit.updates.length - 1].patch), ["dismissed_at"]);
  assert.equal(store.find((r) => r.id === alreadyRead.id).read_at, existingReadAt);

  // Re-dismissing preserves existing dismissed_at timestamp
  const reDis = await dismissNotification(client, chandanaCtx, alreadyDismissed.id, { nowMs: NOW_MS });
  assert.equal(reDis.ok, false);
  assert.equal(reDis.reason, "already_processed");
  assert.equal(store.find((r) => r.id === alreadyDismissed.id).dismissed_at, existingDismissedAt);

  // Never calls INSERT or DELETE
  assert.equal(audit.insertCalls, 0);
  assert.equal(audit.deleteCalls, 0);
});

test("inaccessible, hidden, or tampered notification targets fail safely to null", async () => {
  const hidden = makeRow({
    id: "33333333-3333-4333-8333-333333333301",
    reference_type: "memory",
    reference_id: MEMORY_ID,
    target_path: `/world/memories/${MEMORY_ID}`,
  });
  const tampered = makeRow({
    id: "33333333-3333-4333-8333-333333333302",
    reference_type: "letter",
    reference_id: LETTER_ID,
    target_path: "https://evil.example/steal",
  });
  const valid = makeRow({
    id: "33333333-3333-4333-8333-333333333303",
    reference_type: "letter",
    reference_id: LETTER_ID,
    target_path: `/world/letters/${LETTER_ID}`,
  });

  const { client } = createFakeSupabase({
    rows: [hidden, tampered, valid],
    hiddenReferenceIds: new Set([MEMORY_ID]),
  });
  const ctx = { userId: CHANDANA_ID, worldId: WORLD_ID };

  assert.equal(await resolveAccessibleNotificationTarget(client, ctx, hidden.id, { nowMs: NOW_MS }), null);
  assert.equal(await resolveAccessibleNotificationTarget(client, ctx, tampered.id, { nowMs: NOW_MS }), null);
  assert.equal(
    await resolveAccessibleNotificationTarget(client, ctx, valid.id, { nowMs: NOW_MS }),
    `/world/letters/${LETTER_ID}`,
  );
  assert.equal(await resolveAccessibleNotificationTarget(client, ctx, "bad-id", { nowMs: NOW_MS }), null);

  const list = await fetchNotifications(client, ctx, { nowMs: NOW_MS });
  const tamperedItem = list.items.find((i) => i.id === tampered.id);
  assert.ok(tamperedItem);
  assert.equal(tamperedItem.targetPath, null);
  assert.equal(tamperedItem.isTargetAccessible, false);
});

test("notification data layer and server-auth wrapper never reference service-role admin client", () => {
  const root = path.resolve(import.meta.dirname, "..");
  for (const rel of [
    "lib/data/notifications.ts",
    "lib/notifications/server-auth.ts",
    "lib/notifications/ui.ts",
    "features/notifications/NotificationBellButton.tsx",
    "features/notifications/NotificationsDrawer.tsx",
    "components/WorldShell.tsx",
    "app/world/layout.tsx",
    "types/notifications.ts",
  ]) {
    const content = fs.readFileSync(path.join(root, rel), "utf8");
    assert.doesNotMatch(content, /createAdminClient/);
    assert.doesNotMatch(content, /SUPABASE_SERVICE_ROLE_KEY/);
  }

  for (const rel of [
    "features/notifications/NotificationBellButton.tsx",
    "features/notifications/NotificationsDrawer.tsx",
  ]) {
    const content = fs.readFileSync(path.join(root, rel), "utf8");
    assert.doesNotMatch(content, /\.insert\s*\(/);
    assert.doesNotMatch(content, /\.delete\s*\(/);
  }
});

test("notification badge formatting, pagination merge, category labels, and locked-surprise preview guard", () => {
  assert.equal(formatUnreadBadgeCount(0), null);
  assert.equal(formatUnreadBadgeCount(-5), null);
  assert.equal(formatUnreadBadgeCount(1), "1");
  assert.equal(formatUnreadBadgeCount(99), "99");
  assert.equal(formatUnreadBadgeCount(100), "99+");
  assert.equal(formatUnreadBadgeCount(250), "99+");

  assert.equal(formatUnreadAriaLabel(0), "Notifications");
  assert.equal(formatUnreadAriaLabel(1), "Notifications, 1 unread");
  assert.equal(formatUnreadAriaLabel(7), "Notifications, 7 unread");
  assert.equal(formatUnreadAriaLabel(120), "Notifications, more than 99 unread");

  const a = {
    id: "11111111-1111-4111-8111-111111111101",
    createdAt: "2026-12-19T07:00:00.000Z",
    title: "Old",
  };
  const aUpdated = { ...a, title: "Updated" };
  const b = {
    id: "11111111-1111-4111-8111-111111111102",
    createdAt: "2026-12-19T08:00:00.000Z",
    title: "Newer",
  };
  const merged = mergeNotificationPages([a], [aUpdated, b]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, b.id);
  assert.equal(merged[1].title, "Updated");

  assert.equal(
    canShowNotificationPreview(
      {
        referenceType: "surprise",
        action: "unlocked",
        visibleAt: "2026-12-25T00:00:00.000Z",
        body: "Should never show",
      },
      NOW_MS,
    ),
    false,
  );
  assert.equal(
    canShowNotificationPreview(
      {
        referenceType: "surprise",
        action: "unlocked",
        visibleAt: "2026-12-18T00:00:00.000Z",
        body: "Safe unlocked title",
      },
      NOW_MS,
    ),
    true,
  );
  assert.equal(
    canShowNotificationPreview(
      { referenceType: "letter", action: "created", visibleAt: NOW_ISO, body: null },
      NOW_MS,
    ),
    false,
  );

  assert.equal(getNotificationCategoryLabel({ referenceType: null, action: "birthday_reveal" }), "Birthday");
  assert.equal(getNotificationCategoryLabel({ referenceType: "handwritten_letter", action: "created" }), "Handwritten");
  assert.equal(getNotificationCategoryLabel({ referenceType: "milestone", action: "shared" }), "Milestone");
});
