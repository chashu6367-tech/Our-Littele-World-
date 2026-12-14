import assert from "node:assert/strict";
import test from "node:test";
import { buildUpcomingList, computeUpcomingAnniversary } from "../lib/story/upcoming.ts";

test("computeUpcomingAnniversary matches anniversaries within 30 days including year wraparound", () => {
  assert.deepEqual(computeUpcomingAnniversary("2025-12-14", "2026-12-14"), {
    nextDate: "2026-12-14",
    daysUntil: 0,
    yearsAgo: 1,
  });

  assert.deepEqual(computeUpcomingAnniversary("2024-12-20", "2026-12-14"), {
    nextDate: "2026-12-20",
    daysUntil: 6,
    yearsAgo: 2,
  });

  // Year wraparound: Dec 14, 2026 -> Jan 5, 2027 (22 days ahead, 2 years since Jan 5, 2025)
  assert.deepEqual(computeUpcomingAnniversary("2025-01-05", "2026-12-14"), {
    nextDate: "2027-01-05",
    daysUntil: 22,
    yearsAgo: 2,
  });

  // Exactly 30 days ahead is included; 31 days ahead is excluded
  assert.deepEqual(computeUpcomingAnniversary("2025-01-13", "2026-12-14"), {
    nextDate: "2027-01-13",
    daysUntil: 30,
    yearsAgo: 2,
  });
  assert.equal(computeUpcomingAnniversary("2025-01-14", "2026-12-14"), null);

  // Same-year event is not an anniversary (yearsAgo === 0)
  assert.equal(computeUpcomingAnniversary("2026-12-20", "2026-12-14"), null);
});

test("computeUpcomingAnniversary clamps Feb 29 on non-leap years", () => {
  assert.deepEqual(computeUpcomingAnniversary("2024-02-29", "2026-02-20"), {
    nextDate: "2026-02-28",
    daysUntil: 8,
    yearsAgo: 2,
  });
  assert.deepEqual(computeUpcomingAnniversary("2024-02-29", "2028-02-20"), {
    nextDate: "2028-02-29",
    daysUntil: 9,
    yearsAgo: 4,
  });
});

test("buildUpcomingList combines future milestones and anniversaries sorted soonest first", () => {
  const result = buildUpcomingList(
    [
      { id: "m1", title: "Future Trip", description: "Goa", date: "2026-12-25", byMe: true },
    ],
    [
      {
        id: "mem1",
        kind: "memory",
        title: "First Coffee",
        description: null,
        originDate: "2025-12-16",
        byMe: false,
        href: "/world/memories/mem1",
      },
      {
        id: "let1",
        kind: "letter",
        title: "Winter Note",
        description: null,
        originDate: "2024-01-02",
        byMe: true,
        href: "/world/letters/let1",
      },
      {
        id: "far1",
        kind: "place",
        title: "Summer Beach",
        description: null,
        originDate: "2025-06-15",
        byMe: true,
        href: "/world/places/far1",
      },
    ],
    "2026-12-14",
  );

  assert.equal(result.length, 3);
  assert.deepEqual(
    result.map((r) => ({ id: r.id, daysUntil: r.daysUntil, yearsAgo: r.yearsAgo })),
    [
      { id: "anniv-memory-mem1", daysUntil: 2, yearsAgo: 1 },
      { id: "future-milestone-m1", daysUntil: 11, yearsAgo: null },
      { id: "anniv-letter-let1", daysUntil: 19, yearsAgo: 3 },
    ],
  );
});
