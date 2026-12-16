"use client";
import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { CalendarDays, Camera, Check, Clock, MapPin, Repeat } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { genericMessage } from "@/lib/auth/messages";
import {
  IMPORTANT_DATE_CATEGORIES,
  PLAN_EVENT_CATEGORIES,
  getCalendarCategoryTheme,
} from "@/lib/calendar/categories";
import {
  CALENDAR_CATEGORY_META,
  formatYmdToDmy,
  isYearlyAllowedCategory,
  parseDmyToYmd,
  todayIst,
} from "@/lib/calendar/dates";
import type {
  CalendarCategory,
  CalendarEvent,
  CalendarRecurrence,
  LinkedMemoryRef,
  LinkedPlaceRef,
} from "@/types/calendar";

const field =
  "min-h-12 w-full rounded-2xl border border-ink/15 bg-field px-4 text-base text-ink transition-colors focus:border-rose disabled:opacity-60";

export function CalendarEventForm({
  worldId,
  meId,
  event,
  initialDate,
  defaultTitle,
  defaultCategory,
  defaultRecurrence,
  linkableMemories,
  linkablePlaces,
  onDone,
  onCancel,
}: {
  worldId: string;
  meId: string;
  event?: CalendarEvent;
  initialDate?: string;
  defaultTitle?: string;
  defaultCategory?: CalendarCategory;
  defaultRecurrence?: CalendarRecurrence;
  linkableMemories?: LinkedMemoryRef[];
  linkablePlaces?: LinkedPlaceRef[];
  onDone: (id?: string) => void;
  onCancel: () => void;
}) {
  const editing = !!event;
  const reduce = useReducedMotion();
  const [title, setTitle] = useState(event?.title ?? defaultTitle ?? "");
  const [category, setCategory] = useState<CalendarCategory>(
    event?.category ?? defaultCategory ?? "date",
  );
  const [recurrence, setRecurrence] = useState<CalendarRecurrence>(
    event?.recurrence ?? defaultRecurrence ?? "none",
  );
  const initialYmd = event?.eventDate ?? initialDate ?? todayIst();
  const [eventDate, setEventDate] = useState(initialYmd);
  const [dateDisplay, setDateDisplay] = useState(() => formatYmdToDmy(initialYmd));
  const nativePickerRef = useRef<HTMLInputElement>(null);
  const [eventTime, setEventTime] = useState(event?.eventTime ? event.eventTime.slice(0, 5) : "");
  const [locationText, setLocationText] = useState(event?.locationText ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [linkedMemoryId, setLinkedMemoryId] = useState(event?.linkedMemoryId ?? "");
  const [linkedPlaceId, setLinkedPlaceId] = useState(event?.linkedPlaceId ?? "");
  const [memories, setMemories] = useState<LinkedMemoryRef[]>(linkableMemories ?? []);
  const [places, setPlaces] = useState<LinkedPlaceRef[]>(linkablePlaces ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const ymd = event?.eventDate ?? initialDate ?? todayIst();
    setEventDate(ymd);
    setDateDisplay(formatYmdToDmy(ymd));
  }, [event?.eventDate, initialDate]);

  useEffect(() => {
    if (linkableMemories !== undefined) setMemories(linkableMemories);
    if (linkablePlaces !== undefined) setPlaces(linkablePlaces);
  }, [linkableMemories, linkablePlaces]);

  // When launched from the global Create sheet outside /world/calendar, fetch link options lazily.
  useEffect(() => {
    if (linkableMemories !== undefined && linkablePlaces !== undefined) return;
    let active = true;
    const supabase = createClient();
    void Promise.all([
      linkableMemories === undefined
        ? supabase
            .from("memories")
            .select("id, title, memory_date")
            .eq("world_id", worldId)
            .eq("visibility", "shared")
            .is("deleted_at", null)
            .order("memory_date", { ascending: false, nullsFirst: false })
            .order("created_at", { ascending: false })
            .limit(80)
        : Promise.resolve({ data: null }),
      linkablePlaces === undefined
        ? supabase
            .from("places")
            .select("id, name, location_text")
            .eq("world_id", worldId)
            .eq("visibility", "shared")
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(80)
        : Promise.resolve({ data: null }),
    ]).then(([memRes, placeRes]) => {
      if (!active) return;
      if (memRes.data) {
        setMemories(
          memRes.data.map((m) => ({ id: m.id, title: m.title, date: m.memory_date })),
        );
      }
      if (placeRes.data) {
        setPlaces(
          placeRes.data.map((p) => ({ id: p.id, name: p.name, locationText: p.location_text })),
        );
      }
    });
    return () => {
      active = false;
    };
  }, [worldId, linkableMemories, linkablePlaces]);

  const yearlyAllowed = isYearlyAllowedCategory(category);
  const effectiveRecurrence: CalendarRecurrence = yearlyAllowed ? recurrence : "none";
  const selectedTheme = getCalendarCategoryTheme(category);

  function selectCategory(next: CalendarCategory) {
    const prevAllowed = isYearlyAllowedCategory(category);
    const nextAllowed = isYearlyAllowedCategory(next);
    setCategory(next);
    if (!nextAllowed) {
      setRecurrence("none");
    } else if (!editing && !prevAllowed && next !== "occasion") {
      setRecurrence("yearly");
    }
  }

  function handleDateTextChange(nextText: string) {
    setDateDisplay(nextText);
    const parsed = parseDmyToYmd(nextText);
    if (parsed) {
      setEventDate(parsed);
    }
  }

  function handleDateTextBlur() {
    const parsed = parseDmyToYmd(dateDisplay);
    if (parsed) {
      setEventDate(parsed);
      setDateDisplay(formatYmdToDmy(parsed));
    }
  }

  function handleNativePickerChange(ymd: string) {
    if (!ymd) return;
    setEventDate(ymd);
    setDateDisplay(formatYmdToDmy(ymd));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Give this moment a title.");
      return;
    }
    const parsedEventDate = parseDmyToYmd(dateDisplay);
    if (!parsedEventDate) {
      setError("Enter a valid date in DD/MM/YYYY format.");
      return;
    }
    setEventDate(parsedEventDate);
    setBusy(true);
    setError("");

    const supabase = createClient();
    const cleanTime = eventTime.trim()
      ? eventTime.trim().length === 5
        ? `${eventTime.trim()}:00`
        : eventTime.trim().slice(0, 8)
      : null;

    if (editing && event) {
      const updatePayload: Record<string, unknown> = {
        title: cleanTitle,
        description: description.trim() || null,
        location_text: locationText.trim() || null,
        category,
        event_date: parsedEventDate,
        event_time: cleanTime,
        recurrence: effectiveRecurrence,
        linked_memory_id: linkedMemoryId || null,
        linked_place_id: linkedPlaceId || null,
      };
      if (event.isCompleted && effectiveRecurrence === "yearly") {
        updatePayload.is_completed = false;
      }

      const { data, error: err } = await supabase
        .from("calendar_events")
        .update(updatePayload)
        .eq("id", event.id)
        .select("id");

      setBusy(false);
      if (err || !data?.length) {
        setError(genericMessage(err, "calendar-update"));
        return;
      }
      onDone(event.id);
      return;
    }

    const { data, error: err } = await supabase
      .from("calendar_events")
      .insert({
        world_id: worldId,
        title: cleanTitle,
        description: description.trim() || null,
        location_text: locationText.trim() || null,
        category,
        event_date: parsedEventDate,
        event_time: cleanTime,
        recurrence: effectiveRecurrence,
        linked_memory_id: linkedMemoryId || null,
        linked_place_id: linkedPlaceId || null,
        created_by: meId,
      })
      .select("id")
      .single();

    setBusy(false);
    if (err || !data) {
      setError(genericMessage(err, "calendar-create"));
      return;
    }
    onDone(data.id);
  }

  const staleMemoryLink =
    !!event?.linkedMemoryId && !memories.some((m) => m.id === event.linkedMemoryId);
  const stalePlaceLink =
    !!event?.linkedPlaceId && !places.some((p) => p.id === event.linkedPlaceId);

  function renderCategoryButton(item: (typeof IMPORTANT_DATE_CATEGORIES)[number]) {
    const active = category === item.category;
    return (
      <motion.button
        key={item.category}
        whileTap={reduce ? undefined : { scale: 0.97 }}
        type="button"
        disabled={busy}
        aria-pressed={active}
        onClick={() => selectCategory(item.category)}
        style={
          active
            ? {
                backgroundColor: item.bgVar,
                borderColor: item.borderVar,
              }
            : undefined
        }
        className={`relative flex min-h-12 items-center gap-2 rounded-2xl border px-3 py-2 text-left text-xs font-medium transition-all ${
          active
            ? "shadow-soft ring-1 ring-ink/10"
            : "border-ink/12 bg-field text-ink hover:border-ink/25 hover:bg-surface"
        }`}
      >
        <span
          className="grid size-7 shrink-0 place-items-center rounded-full"
          style={{
            backgroundColor: active ? "var(--color-surface)" : item.bgVar,
            color: item.fgVar,
          }}
        >
          <item.icon size={14} aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {active && (
          <Check
            size={13}
            aria-hidden
            style={{ color: item.fgVar, flexShrink: 0 }}
          />
        )}
      </motion.button>
    );
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-5">
      <div>
        <label htmlFor="cal-title" className="mb-1.5 block text-sm text-muted">
          Title
        </label>
        <input
          id="cal-title"
          required
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={busy}
          placeholder="Chandana's birthday, Mysore trip, coffee date..."
          className={field}
        />
      </div>

      <fieldset className="space-y-3.5">
        <legend className="text-sm text-muted">Kind of moment</legend>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">
            Important dates
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {IMPORTANT_DATE_CATEGORIES.map((item) => renderCategoryButton(item))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">
            Shared plans
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PLAN_EVENT_CATEGORIES.map((item) => renderCategoryButton(item))}
          </div>
        </div>
      </fieldset>

      <div className="rounded-2xl border border-ink/10 bg-cream/45 p-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="cal-date"
              className="mb-1.5 flex items-center justify-between gap-2 text-sm text-muted"
            >
              <span className="flex items-center gap-1.5">
                <CalendarDays size={14} aria-hidden style={{ color: selectedTheme.fgVar }} />
                Date
              </span>
              <span id="cal-date-hint" className="text-[0.7rem] text-muted">
                DD/MM/YYYY
              </span>
            </label>
            <div className="relative flex items-center">
              <input
                id="cal-date"
                type="text"
                inputMode="numeric"
                required
                maxLength={10}
                value={dateDisplay}
                onChange={(e) => handleDateTextChange(e.target.value)}
                onBlur={handleDateTextBlur}
                disabled={busy}
                placeholder="DD/MM/YYYY"
                aria-describedby="cal-date-hint"
                className={`${field} pr-11 tabular-nums`}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const picker = nativePickerRef.current;
                  if (!picker) return;
                  if (typeof picker.showPicker === "function") {
                    try {
                      picker.showPicker();
                      return;
                    } catch {
                      // fallback below
                    }
                  }
                  picker.focus();
                  picker.click();
                }}
                aria-label="Open calendar date picker"
                className="absolute right-2 grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-cream hover:text-ink disabled:opacity-50"
              >
                <CalendarDays size={16} aria-hidden />
              </button>
              <input
                ref={nativePickerRef}
                type="date"
                tabIndex={-1}
                aria-hidden="true"
                value={eventDate}
                onChange={(e) => handleNativePickerChange(e.target.value)}
                className="pointer-events-none absolute right-2 top-full size-0 opacity-0"
              />
            </div>
          </div>
          <div>
            <label
              htmlFor="cal-time"
              className="mb-1.5 flex items-center gap-1.5 text-sm text-muted"
            >
              <Clock size={14} aria-hidden style={{ color: selectedTheme.fgVar }} />
              Time (optional · IST)
            </label>
            <input
              id="cal-time"
              type="time"
              value={eventTime}
              onChange={(e) => setEventTime(e.target.value)}
              disabled={busy}
              className={field}
            />
          </div>
        </div>

        {yearlyAllowed ? (
          <div className="border-t border-ink/10 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <span
                  className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full"
                  style={{
                    backgroundColor: selectedTheme.bgVar,
                    color: selectedTheme.fgVar,
                  }}
                >
                  <Repeat size={13} aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">Yearly celebration</p>
                  <p className="text-xs text-muted">
                    {effectiveRecurrence === "yearly"
                      ? "Counts down automatically to next year once the day passes."
                      : "Happens once on this date and can be marked done."}
                  </p>
                </div>
              </div>
              <div className="flex rounded-full border border-ink/15 bg-field p-1 text-xs">
                {(["yearly", "none"] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    disabled={busy}
                    onClick={() => setRecurrence(opt)}
                    className={`min-h-8 rounded-full px-3 font-medium transition-colors ${
                      recurrence === opt
                        ? "bg-rose text-media-ink"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {opt === "yearly" ? "Every year" : "One time"}
                  </button>
                ))}
              </div>
            </div>
            {effectiveRecurrence === "yearly" && eventDate.endsWith("-02-29") && (
              <p className="mt-2 text-xs text-rose">
                In non-leap years, this date will gently celebrate on February 28.
              </p>
            )}
          </div>
        ) : (
          <p className="border-t border-ink/10 pt-3 text-xs text-muted">
            {CALENDAR_CATEGORY_META[category].label}s are shared one-time plans you can mark completed when you&apos;ve lived them together.
          </p>
        )}
      </div>

      <div>
        <label
          htmlFor="cal-location"
          className="mb-1.5 flex items-center gap-1.5 text-sm text-muted"
        >
          <MapPin size={14} aria-hidden />
          Where (optional)
        </label>
        <input
          id="cal-location"
          maxLength={140}
          value={locationText}
          onChange={(e) => setLocationText(e.target.value)}
          disabled={busy}
          placeholder="Neighborhood, restaurant, city..."
          className={field}
        />
      </div>

      <div>
        <label htmlFor="cal-notes" className="mb-1.5 block text-sm text-muted">
          Notes (optional)
        </label>
        <textarea
          id="cal-notes"
          rows={3}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={busy}
          placeholder="What to wear, booking reminders, or a little note for later..."
          className="w-full rounded-2xl border border-ink/15 bg-field px-4 py-3 text-base text-ink transition-colors focus:border-rose disabled:opacity-60"
        />
      </div>

      <div className="rounded-2xl border border-ink/10 bg-cream/35 p-4 space-y-3">
        <p className="text-xs font-medium uppercase tracking-wider text-muted">
          Connect to our world (optional)
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="cal-memory"
              className="mb-1.5 flex items-center gap-1.5 text-sm text-muted"
            >
              <Camera size={14} aria-hidden />
              Shared memory
            </label>
            <select
              id="cal-memory"
              value={linkedMemoryId}
              onChange={(e) => setLinkedMemoryId(e.target.value)}
              disabled={busy}
              className={field}
            >
              <option value="">None</option>
              {staleMemoryLink && event?.linkedMemoryId && (
                <option value={event.linkedMemoryId}>
                  Unavailable or private memory (keep link)
                </option>
              )}
              {memories.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                  {m.date ? ` (${m.date})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="cal-place"
              className="mb-1.5 flex items-center gap-1.5 text-sm text-muted"
            >
              <MapPin size={14} aria-hidden />
              Shared place
            </label>
            <select
              id="cal-place"
              value={linkedPlaceId}
              onChange={(e) => setLinkedPlaceId(e.target.value)}
              disabled={busy}
              className={field}
            >
              <option value="">None</option>
              {stalePlaceLink && event?.linkedPlaceId && (
                <option value={event.linkedPlaceId}>
                  Unavailable or private place (keep link)
                </option>
              )}
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.locationText ? ` · ${p.locationText}` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-rose">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-3 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="min-h-11 rounded-full px-5 text-sm text-muted transition-colors hover:text-ink disabled:opacity-50"
        >
          Cancel
        </button>
        <motion.button
          whileTap={reduce ? undefined : { scale: 0.97 }}
          type="submit"
          disabled={busy}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rose px-6 text-sm font-medium text-media-ink shadow-soft transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {busy ? "Saving..." : editing ? "Save changes" : "Save moment"}
        </motion.button>
      </div>
    </form>
  );
}
