"use client";

import { CloudOff } from "lucide-react";
import { useStatus } from "@/hooks/use-status";

/** Global banner: worker offline. Honest, never blocking. */
export function StatusBanner() {
  const { health } = useStatus();
  const workerDown = health !== null && !health.ok;
  // The Supabase history feed is optional in this build (the RFQ and hedge pages read the worker directly), so it gets no banner.
  if (!workerDown) return null;
  return (
    <div className="border-b border-border bg-warning-soft text-warning-foreground" role="status">
      <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-2 text-xs sm:px-6">
        {workerDown && (
          <p className="flex items-center gap-2">
            <CloudOff className="size-4 shrink-0" aria-hidden />
            {health?.configured === false
              ? "Worker not connected — live quotes and the hedge are unavailable."
              : "Worker offline — showing last recorded rounds. Your funds stay safe on-chain either way."}
          </p>
        )}
      </div>
    </div>
  );
}
