"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type ComponentProps } from "react";

type PrefetchLinkProps = ComponentProps<typeof Link>;

/**
 * Keeps initial page loads fast and App-Lock-safe (no idle prefetch storm on mount),
 * then warms the target route + RSC data on pointer hover, focus, or touch start
 * so clicking opens items almost instantaneously.
 */
export function PrefetchLink({
  href,
  prefetch = false,
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...rest
}: PrefetchLinkProps) {
  const router = useRouter();
  const prefetchedHrefRef = useRef<string | null>(null);

  const warm = () => {
    if (typeof href !== "string") return;
    if (prefetchedHrefRef.current === href) return;
    prefetchedHrefRef.current = href;
    router.prefetch(href);
  };

  return (
    <Link
      href={href}
      prefetch={prefetch}
      onMouseEnter={(e) => {
        warm();
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        warm();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        warm();
        onTouchStart?.(e);
      }}
      {...rest}
    />
  );
}
