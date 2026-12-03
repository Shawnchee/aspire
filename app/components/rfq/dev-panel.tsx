"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { RfqQuote } from "./model";

type Tab = "curl" | "sdk" | "mcp" | "response";

/** The same request as code: what an integrating app or agent would send. */
export function DevPanel({ request, quote }: { request: Record<string, unknown> | null; quote: RfqQuote | null }) {
  const [tab, setTab] = useState<Tab>("sdk");
  const [copied, setCopied] = useState(false);
  const body = request ? JSON.stringify(request) : "{}";
  const pretty = request ? JSON.stringify(request, null, 2) : "{}";
  const mcpArgs = request ? JSON.stringify({ ...request, expiry_unix_secs: request.expiry, expiry: undefined }, null, 2) : "{}";
  const code: Record<Tab, string> = {
    curl: `curl -X POST $ASPIRE_API/v1/rfq \\\n  -H 'content-type: application/json' \\\n  -d '${body}'`,
    sdk: `import { AspireClient } from "@aspire/sdk";\n\nconst aspire = new AspireClient({ baseUrl: ASPIRE_API });\nconst q = await aspire.rfq(${pretty.replace(/\n/g, "\n")});\n\nq.netPremiumUsd; q.breakevens; q.hedge.perpSol;\nif (q.execution.onchain) await aspire.acceptRfq(q.id);`,
    mcp: `// @aspire/mcp tool: request_rfq\n${mcpArgs}`,
    response: quote ? JSON.stringify(quote, null, 2) : "// request a quote to see the response",
  };
  const copy = async () => {
    await navigator.clipboard.writeText(code[tab]).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <div id="api" className="scroll-mt-20 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <div>
          <h3 className="text-sm font-semibold">Same quote, as an API</h3>
          <p className="text-[11px] text-muted-foreground">This page is a client of Aspire&apos;s public RFQ API.</p>
        </div>
        <button type="button" onClick={copy} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{copied ? "Copied" : "Copy"}</button>
      </div>
      <div role="tablist" aria-label="Code" className="flex gap-1 border-b border-border px-3 py-1.5">
        {(["sdk", "curl", "mcp", "response"] as Tab[]).map((t) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => setTab(t)}
            className={cn("rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", tab === t && "bg-muted text-foreground")}>
            {t === "sdk" ? "SDK" : t === "mcp" ? "MCP" : t === "curl" ? "curl" : "Response"}
          </button>
        ))}
      </div>
      <pre className="max-h-[420px] overflow-auto bg-muted/30 p-4 font-mono text-[11.5px] leading-relaxed whitespace-pre"><code>{code[tab]}</code></pre>
    </div>
  );
}
