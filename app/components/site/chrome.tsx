"use client";

import { usePathname } from "next/navigation";

/** Hides the app chrome (header, banner, footer) on the landing page, which has its own. */
export function AppChrome({ children }: { children: React.ReactNode }) {
  return usePathname() === "/" ? null : <>{children}</>;
}
