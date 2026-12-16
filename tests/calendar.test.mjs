import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMonthGrid,
  computeNextOccurrence,
  eventMatchesYmd,
  formatCompactCountdown,
  formatCountdownLabel,
  formatIstDateTime,
  formatIstTime,
  formatOrdinal,
  formatYearlyOccurrenceLabel,
  formatYmdToDmy,
  formatYmdWithWeekday,
  istInstantMs,
  parseDmyToYmd,
  todayIst,
  yearlyOccurrenceForYear,
} from "../lib/calendar/dates.ts";
import {
  buildEventAttributionSummary,
  collectLinkedIdsFromRawChanges,
  formatCalendarActionLabel,
  formatCalendarFieldChanges,
  resolvePartnerLabel,
  sortCalendarActivityDesc,
} from "../lib/calendar/activity.ts";

test("todayIst resolves UTC timestamps cleanly in Asia/Kolkata (+05:30)", () => {
  // 2026-12-14T18:29:59Z is 2026-12-14 23:59:59 IST
  assert.equal(todayIst(new Date("2026-12-14T18:29:59.000Z")), "2026-12-14");
  // 2026-12-14T18:30:00Z is 2026-12-15 00:00:00 IST
  assert.equal(todayIst(new Date("2026-12-14T18:30:00.000Z")), "2026-12-15");
});

test("computeNextOccurrence advances yearly dates without duplicates and clamps Feb 29", () => {
  assert.deepEqual(computeNextOccurrence("2025-12-19", "yearly", "2026-12-15"), {
    nextDate: "2026-12-19",
    daysUntil: 4,
    yearCount: 1,
  });

  // Past date in current year rolls forward to next year
  assert.deepEqual(computeNextOccurrence("2025-02-28", "yearly", "2026-12-15"), {
    nextDate: "2027-02-28",
    daysUntil: 75,
    yearCount: 2,
  });

  // Leap day Feb 29 clamps to Feb 28 in non-leap year 2026, stays Feb 29 in leap year 2028
  assert.deepEqual(computeNextOccurrence("2024-02-29", "yearly", "2026-02-20"), {
    nextDate: "2026-02-28",
    daysUntil: 8,
    yearCount: 2,
  });
  assert.deepEqual(computeNextOccurrence("2024-02-29", "yearly", "2028-02-20"), {
    nextDate: "2028-02-29",
    daysUntil: 9,
    yearCount: 4,
  });

  // One-time past date keeps negative daysUntil
  assert.deepEqual(computeNextOccurrence("2026-12-13", "none", "2026-12-15"), {
    nextDate: "2026-12-13",
    daysUntil: -2,
    yearCount: null,
  });
});

test("IST countdowns, ordinals, and month grid matching behave consistently", () => {
  const nowMs = Date.parse("2026-12-15T12:00:00+05:30");
  assert.equal(istInstantMs("2026-12-15", "14:30"), Date.parse("2026-12-15T14:30:00+05:30"));
  assert.equal(formatCountdownLabel(0, "2026-12-15", "14:30", nowMs), "In 2h 30m");
  assert.equal(formatCountdownLabel(0, "2026-12-15", null, nowMs), "Today");
  assert.equal(formatCountdownLabel(1, "2026-12-16", null, nowMs), "Tomorrow");
  assert.equal(formatCountdownLabel(4, "2026-12-19", null, nowMs), "In 4 days");
  assert.equal(formatIstTime("19:05:00"), "7:05 PM IST");
  assert.equal(formatOrdinal(1), "1st");
  assert.equal(formatOrdinal(2), "2nd");
  assert.equal(formatOrdinal(3), "3rd");
  assert.equal(formatOrdinal(11), "11th");

  const grid = buildMonthGrid(2026, 12);
  assert.equal(grid.length, 35);
  assert.equal(grid.filter((c) => c.inMonth).length, 31);

  assert.equal(eventMatchesYmd({ eventDate: "2024-02-29", recurrence: "yearly" }, "2026-02-28"), true);
  assert.equal(eventMatchesYmd({ eventDate: "2024-02-29", recurrence: "yearly" }, "2023-02-28"), false);

  assert.equal(formatCompactCountdown(0), "Today!");
  assert.equal(formatCompactCountdown(1), "Tomorrow");
  assert.equal(formatCompactCountdown(4), "4 days left");
  assert.equal(formatCompactCountdown(-1), null);
  assert.equal(yearlyOccurrenceForYear("2025-02-28", 2027), 2);
  assert.equal(yearlyOccurrenceForYear("2025-02-28", 2025), null);
  assert.equal(formatYearlyOccurrenceLabel("anniversary", 2), "2nd anniversary");
  assert.equal(formatYearlyOccurrenceLabel("birthday", 1), "1st birthday");
  assert.equal(formatYearlyOccurrenceLabel("occasion", 3), "3rd year");
  assert.equal(formatYmdWithWeekday("2026-12-19"), "Saturday, December 19, 2026");

  // DD/MM/YYYY <-> YYYY-MM-DD round-trips & validation without UTC shifting
  assert.equal(formatYmdToDmy("2026-12-19"), "19/12/2026");
  assert.equal(formatYmdToDmy("2024-02-29"), "29/02/2024");
  assert.equal(parseDmyToYmd("19/12/2026"), "2026-12-19");
  assert.equal(parseDmyToYmd("9/2/2026"), "2026-02-09");
  assert.equal(parseDmyToYmd("29/02/2024"), "2024-02-29");
  assert.equal(parseDmyToYmd("29/02/2025"), null);
  assert.equal(parseDmyToYmd("31/04/2026"), null);
  assert.equal(parseDmyToYmd("19/13/2026"), null);
});

test("formatIstDateTime renders Asia/Kolkata date and time accurately across UTC day boundaries", () => {
  // 2026-12-15T15:45:00Z = 2026-12-15 9:15 PM IST
  assert.equal(formatIstDateTime("2026-12-15T15:45:00.000Z"), "15 Dec 2026, 9:15 PM IST");
  // 2026-12-15T18:45:00Z = 2026-12-16 12:15 AM IST (next calendar day in IST)
  assert.equal(formatIstDateTime("2026-12-15T18:45:00.000Z"), "16 Dec 2026, 12:15 AM IST");
  // 2026-12-15T06:30:00Z = 2026-12-15 12:00 PM IST
  assert.equal(formatIstDateTime("2026-12-15T06:30:00.000Z"), "15 Dec 2026, 12:00 PM IST");
  assert.equal(formatIstDateTime(""), "");
  assert.equal(formatIstDateTime("not-a-date"), "");
  assert.equal(formatIstDateTime(null), "");
});

test("resolvePartnerLabel enforces canonical labels, System handling, and neutral Partner fallback", () => {
  const labels = {
    "u-yashu": "Yashu",
    "u-chandana": "Chandana",
  };
  assert.equal(resolvePartnerLabel("u-yashu", "partner", labels, "IgnoredSnapshot"), "Yashu");
  assert.equal(resolvePartnerLabel("u-chandana", "partner", labels), "Chandana");
  // System action always renders "System" even if snapshot/id differ
  assert.equal(resolvePartnerLabel(null, "system", labels, "Yashu"), "System");
  assert.equal(resolvePartnerLabel("u-yashu", "system", labels), "System");
  // Unmapped world falls back to neutral "Partner"
  assert.equal(resolvePartnerLabel("u-other", "partner", labels), "Partner");
  assert.equal(resolvePartnerLabel(null, "partner", labels, null), "Partner");
});

test("buildEventAttributionSummary displays created, meaningful updated, and eligible completion attribution", () => {
  // Freshly created event: no fake Last updated line
  const fresh = buildEventAttributionSummary(
    {
      creatorName: "Yashu",
      createdAt: "2026-12-15T10:00:00.000Z",
      lastUpdatedByName: null,
      lastUpdatedAt: null,
      isCompleted: false,
      completedByName: null,
      completedAt: null,
      recurrence: "none",
    },
    formatIstDateTime,
  );
  assert.equal(fresh.length, 1);
  assert.deepEqual(fresh[0], {
    kind: "created",
    label: "Added by",
    actor: "Yashu",
    isoTimestamp: "2026-12-15T10:00:00.000Z",
    formattedTimestamp: "15 Dec 2026, 3:30 PM IST",
  });

  // Edited + completed one-time event by Chandana
  const updatedCompleted = buildEventAttributionSummary(
    {
      creatorName: "Yashu",
      createdAt: "2026-12-15T10:00:00.000Z",
      lastUpdatedByName: "Chandana",
      lastUpdatedAt: "2026-12-15T12:15:00.000Z",
      isCompleted: true,
      completedByName: "Chandana",
      completedAt: "2026-12-15T12:15:00.000Z",
      recurrence: "none",
    },
    formatIstDateTime,
  );
  assert.equal(updatedCompleted.length, 3);
  assert.equal(updatedCompleted[1].label, "Last updated by");
  assert.equal(updatedCompleted[1].actor, "Chandana");
  assert.equal(updatedCompleted[2].label, "Completed by");
  assert.equal(updatedCompleted[2].formattedTimestamp, "15 Dec 2026, 5:45 PM IST");

  // Yearly event never emits completion attribution
  const yearly = buildEventAttributionSummary(
    {
      creatorName: "Chandana",
      createdAt: "2026-12-15T10:00:00.000Z",
      lastUpdatedByName: "System",
      lastUpdatedAt: "2026-12-15T11:00:00.000Z",
      isCompleted: true,
      completedByName: "Chandana",
      completedAt: "2026-12-15T11:00:00.000Z",
      recurrence: "yearly",
    },
    formatIstDateTime,
  );
  assert.equal(yearly.length, 2);
  assert.equal(yearly[1].actor, "System");
});

test("sortCalendarActivityDesc orders deterministically by seq descending before timestamps", () => {
  const sorted = sortCalendarActivityDesc([
    { id: "a1", seq: 1, createdAt: "2026-12-15T12:00:00.000Z" },
    // Simulate clock jitter where seq 3 has slightly earlier timestamp than seq 2
    { id: "a3", seq: 3, createdAt: "2026-12-15T11:59:59.000Z" },
    { id: "a2", seq: 2, createdAt: "2026-12-15T12:00:00.000Z" },
  ]);
  assert.deepEqual(
    sorted.map((x) => x.seq),
    [3, 2, 1],
  );
  assert.deepEqual(sortCalendarActivityDesc([]), []);
  assert.equal(formatCalendarActionLabel("restored"), "Restored");
  assert.equal(formatCalendarActionLabel("reopened"), "Reopened");
});

test("formatCalendarFieldChanges formats field diffs clearly and protects private or deleted linked IDs", () => {
  const sharedMemId = "11111111-1111-4111-8111-111111111111";
  const privateMemId = "22222222-2222-4222-8222-222222222222";
  const deletedPlaceId = "33333333-3333-4333-8333-333333333333";

  const rawChanges = {
    linked_place_id: { from: null, to: deletedPlaceId },
    event_date: { from: "2026-12-20", to: "2026-12-25" },
    event_time: { from: "09:30:00", to: "18:05:00" },
    category: { from: "date", to: "trip" },
    title: { from: "Coffee walk", to: "Christmas getaway" },
    linked_memory_id: { from: sharedMemId, to: privateMemId },
    description: { from: null, to: "Pack warm jackets" },
    recurrence: { from: "none", to: "yearly" },
    location_text: { from: "Park", to: null },
  };

  const collected = collectLinkedIdsFromRawChanges([rawChanges, null]);
  assert.deepEqual(collected.memoryIds, [sharedMemId, privateMemId]);
  assert.deepEqual(collected.placeIds, [deletedPlaceId]);

  const changes = formatCalendarFieldChanges(rawChanges, {
    memories: new Map([[sharedMemId, "First Rain Photo"]]),
    places: new Map(),
  });

  // Deterministic field order
  assert.deepEqual(
    changes.map((c) => c.key),
    [
      "title",
      "category",
      "event_date",
      "event_time",
      "recurrence",
      "location_text",
      "description",
      "linked_memory_id",
      "linked_place_id",
    ],
  );

  assert.deepEqual(changes[0], {
    key: "title",
    label: "Title",
    fromText: "Coffee walk",
    toText: "Christmas getaway",
  });
  assert.deepEqual(changes[1], {
    key: "category",
    label: "Category",
    fromText: "Date",
    toText: "Trip",
  });
  assert.deepEqual(changes[2], {
    key: "event_date",
    label: "Date",
    fromText: "20/12/2026",
    toText: "25/12/2026",
  });
  assert.deepEqual(changes[3], {
    key: "event_time",
    label: "Time",
    fromText: "9:30 AM",
    toText: "6:05 PM",
  });
  assert.deepEqual(changes[4], {
    key: "recurrence",
    label: "Repeat",
    fromText: "One-time",
    toText: "Yearly",
  });
  assert.deepEqual(changes[5], {
    key: "location_text",
    label: "Location",
    fromText: "Park",
    toText: "None",
  });
  assert.deepEqual(changes[6], {
    key: "description",
    label: "Note",
    fromText: "None",
    toText: "Pack warm jackets",
  });

  // Shared memory renders title; private memory NEVER exposes raw UUID or private title
  assert.deepEqual(changes[7], {
    key: "linked_memory_id",
    label: "Linked memory",
    fromText: "First Rain Photo",
    toText: "Unavailable/private memory",
  });
  assert.equal(changes[7].toText.includes(privateMemId), false);

  // Deleted/unavailable place NEVER exposes raw UUID or title
  assert.deepEqual(changes[8], {
    key: "linked_place_id",
    label: "Linked place",
    fromText: "None",
    toText: "Unavailable/private place",
  });
  assert.equal(changes[8].toText.includes(deletedPlaceId), false);

  // Legacy / empty diff handling
  assert.deepEqual(formatCalendarFieldChanges(null), []);
  assert.deepEqual(formatCalendarFieldChanges({}), []);
});
