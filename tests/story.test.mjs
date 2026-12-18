import assert from "node:assert/strict";
import test from "node:test";
import {
  buildStory,
  buildStoryBook,
  clusterByDay,
  countEntriesByKind,
  filterStoryEntries,
  findAdjacentMilestones,
  isoToIstYmd,
} from "../lib/story/timeline.ts";

const sampleEntries = [
  {
    key: "m-2",
    kind: "milestone",
    id: "2",
    title: "The First Letter of My Life",
    date: "2025-02-28",
    description: "The handwritten note.",
    visibility: "shared",
    byMe: true,
    href: "/world/story/2",
  },
  {
    key: "e-2",
    kind: "memory",
    id: "2",
    title: "The First Letter of My Life",
    date: "2025-02-28",
    description: "Same day memory with photos.",
    visibility: "shared",
    byMe: true,
    href: "/world/memories/2",
    coverUrl: "https://signed.example/thumb.webp",
    mediaCount: 3,
  },
  {
    key: "p-1",
    kind: "place",
    id: "p1",
    title: "Marine Drive",
    date: "2025-08-14",
    description: "Evening walk by the sea.",
    visibility: "shared",
    byMe: false,
    href: "/world/places/p1",
    location: "Mumbai",
  },
  {
    key: "d-1",
    kind: "dream",
    id: "d1",
    title: "Late night tea together",
    date: "2026-01-10",
    description: null,
    visibility: "private",
    byMe: true,
    href: "/world/dreams",
  },
  {
    key: "m-future",
    kind: "milestone",
    id: "3",
    title: "Two Year Chapter",
    date: "2027-02-28",
    description: "Looking ahead.",
    visibility: "shared",
    byMe: true,
    href: "/world/story/3",
  },
];

test("isoToIstYmd maps UTC timestamps to Asia/Kolkata calendar dates without shifting plain YYYY-MM-DD", () => {
  assert.equal(isoToIstYmd("2026-12-18T18:29:59.000Z"), "2026-12-18");
  assert.equal(isoToIstYmd("2026-12-18T18:30:00.000Z"), "2026-12-19");
  assert.equal(isoToIstYmd("2025-02-28"), "2025-02-28");
});

test("buildStoryBook defaults to chronological First day -> Today order while keeping upcoming soonest-first", () => {
  const book = buildStoryBook(sampleEntries, "2026-12-18");
  assert.equal(book.upcoming.length, 1);
  assert.equal(book.upcoming[0].date, "2027-02-28");

  assert.deepEqual(
    book.chapters.map((c) => ({ year: c.year, count: c.count, days: c.days.map((d) => d.date) })),
    [
      { year: "2025", count: 3, days: ["2025-02-28", "2025-08-14"] },
      { year: "2026", count: 1, days: ["2026-01-10"] },
    ],
  );
});

test("buildStoryBook supports Latest first (desc) order cleanly", () => {
  const book = buildStoryBook(sampleEntries, "2026-12-18", { order: "desc" });
  assert.deepEqual(
    book.chapters.map((c) => ({ year: c.year, days: c.days.map((d) => d.date) })),
    [
      { year: "2026", days: ["2026-01-10"] },
      { year: "2025", days: ["2025-08-14", "2025-02-28"] },
    ],
  );
});

test("clusterByDay groups same-day milestone and memory together without dropping duplicate titles", () => {
  const clusters = clusterByDay(
    sampleEntries.filter((e) => e.date === "2025-02-28"),
    "asc",
  );
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].items.length, 2);
  assert.deepEqual(
    clusters[0].items.map((item) => item.key),
    ["m-2", "e-2"],
  );
});

test("filterStoryEntries and countEntriesByKind track every source kind accurately", () => {
  assert.deepEqual(countEntriesByKind(sampleEntries), {
    all: 5,
    milestone: 2,
    memory: 1,
    place: 1,
    dream: 1,
  });
  assert.equal(filterStoryEntries(sampleEntries, "memory").length, 1);
  assert.equal(filterStoryEntries(sampleEntries, "all").length, 5);
});

test("buildStory preserves backwards-compatible upcoming ascending and years descending structure", () => {
  const groups = buildStory(sampleEntries, "2026-12-18");
  assert.equal(groups.upcoming.length, 1);
  assert.deepEqual(
    groups.years.map((y) => y.year),
    ["2026", "2025"],
  );
});

test("findAdjacentMilestones returns chronological previous and next chapters", () => {
  const list = [
    { id: "c", title: "Third", date: "2026-01-01" },
    { id: "a", title: "First", date: "2025-02-28" },
    { id: "b", title: "Second", date: "2025-06-01" },
  ];
  assert.deepEqual(findAdjacentMilestones(list, "a"), {
    previous: null,
    next: { id: "b", title: "Second", date: "2025-06-01" },
  });
  assert.deepEqual(findAdjacentMilestones(list, "b"), {
    previous: { id: "a", title: "First", date: "2025-02-28" },
    next: { id: "c", title: "Third", date: "2026-01-01" },
  });
  assert.deepEqual(findAdjacentMilestones(list, "c"), {
    previous: { id: "b", title: "Second", date: "2025-06-01" },
    next: null,
  });
  assert.deepEqual(findAdjacentMilestones(list, "missing"), { previous: null, next: null });
});
