import type { LucideIcon } from "lucide-react";
import { Activity, Cake, Coffee, Heart, MapPin, Plane, Sparkles } from "lucide-react";
import type { CalendarCategory } from "@/types/calendar";

export interface CalendarCategoryTheme {
  category: CalendarCategory;
  label: string;
  group: "important" | "plan";
  icon: LucideIcon;
  bgVar: string;
  borderVar: string;
  fgVar: string;
}

export const CALENDAR_CATEGORY_SYSTEM: Record<CalendarCategory, CalendarCategoryTheme> = {
  birthday: {
    category: "birthday",
    label: "Birthday",
    group: "important",
    icon: Cake,
    bgVar: "var(--cal-birthday-bg)",
    borderVar: "var(--cal-birthday-border)",
    fgVar: "var(--cal-birthday-fg)",
  },
  anniversary: {
    category: "anniversary",
    label: "Anniversary",
    group: "important",
    icon: Heart,
    bgVar: "var(--cal-anniversary-bg)",
    borderVar: "var(--cal-anniversary-border)",
    fgVar: "var(--cal-anniversary-fg)",
  },
  occasion: {
    category: "occasion",
    label: "Special occasion",
    group: "important",
    icon: Sparkles,
    bgVar: "var(--cal-occasion-bg)",
    borderVar: "var(--cal-occasion-border)",
    fgVar: "var(--cal-occasion-fg)",
  },
  trip: {
    category: "trip",
    label: "Trip",
    group: "plan",
    icon: Plane,
    bgVar: "var(--cal-trip-bg)",
    borderVar: "var(--cal-trip-border)",
    fgVar: "var(--cal-trip-fg)",
  },
  date: {
    category: "date",
    label: "Date",
    group: "plan",
    icon: Coffee,
    bgVar: "var(--cal-date-bg)",
    borderVar: "var(--cal-date-border)",
    fgVar: "var(--cal-date-fg)",
  },
  outing: {
    category: "outing",
    label: "Outing",
    group: "plan",
    icon: MapPin,
    bgVar: "var(--cal-outing-bg)",
    borderVar: "var(--cal-outing-border)",
    fgVar: "var(--cal-outing-fg)",
  },
  activity: {
    category: "activity",
    label: "Activity",
    group: "plan",
    icon: Activity,
    bgVar: "var(--cal-activity-bg)",
    borderVar: "var(--cal-activity-border)",
    fgVar: "var(--cal-activity-fg)",
  },
};

export const IMPORTANT_DATE_CATEGORIES: readonly CalendarCategoryTheme[] = [
  CALENDAR_CATEGORY_SYSTEM.birthday,
  CALENDAR_CATEGORY_SYSTEM.anniversary,
  CALENDAR_CATEGORY_SYSTEM.occasion,
];

export const PLAN_EVENT_CATEGORIES: readonly CalendarCategoryTheme[] = [
  CALENDAR_CATEGORY_SYSTEM.trip,
  CALENDAR_CATEGORY_SYSTEM.date,
  CALENDAR_CATEGORY_SYSTEM.outing,
  CALENDAR_CATEGORY_SYSTEM.activity,
];

export function getCalendarCategoryTheme(category: CalendarCategory): CalendarCategoryTheme {
  return CALENDAR_CATEGORY_SYSTEM[category];
}
