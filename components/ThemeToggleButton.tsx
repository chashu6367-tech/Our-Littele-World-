"use client";
import { Eye, Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { THEME_META, type ThemeMode, nextThemeMode } from "@/lib/theme";

const ICONS: Record<ThemeMode, typeof Sun> = {
  light: Sun,
  dark: Moon,
  "eye-care": Eye,
};

export function ThemeToggleButton({ className = "" }: { className?: string }) {
  const { theme, mounted, setTheme } = useTheme();
  const activeMode = mounted ? theme : "light";
  const nextMode = nextThemeMode(activeMode);
  const Icon = ICONS[activeMode];
  const label = THEME_META[activeMode].label;
  const nextLabel = THEME_META[nextMode].label;

  return (
    <button
      type="button"
      onClick={() => setTheme(nextMode)}
      aria-label={`Appearance: ${label}. Switch to ${nextLabel}`}
      title={`Appearance: ${label} (click for ${nextLabel})`}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-blush px-2.5 text-xs font-medium text-rose transition-colors hover:bg-rose hover:text-media-ink ${className}`}
    >
      <Icon size={15} aria-hidden className="shrink-0" />
      <span>{label}</span>
    </button>
  );
}
