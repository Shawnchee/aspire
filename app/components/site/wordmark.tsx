import { cn } from "@/lib/utils";

/** Aspire mark: a staircase climbing to an arrow tip. Drawn in currentColor so it follows the theme. */
export function AspireMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={cn("size-7 shrink-0", className)}>
      <path d="M3 28h8v-7h7v-7h5v-2" stroke="currentColor" strokeWidth="3.5" strokeLinecap="butt" strokeLinejoin="miter" />
      <path d="M15.5 13L23 4.5l7.5 8.5z" fill="currentColor" />
    </svg>
  );
}

/** Shared brand lockup for navigation and the footer. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-mono text-[19px] leading-none font-bold tracking-[-0.04em]", className)}>
      <AspireMark />
      aspire
    </span>
  );
}
