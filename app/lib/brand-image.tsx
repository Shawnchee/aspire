import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";

/** Embed the local mark so share cards do not depend on a public site URL. */
export async function brandImage(width: number, height: number) {
  const mark = await readFile(path.join(process.cwd(), "public/brand/aspire-mark.png"));
  const square = width === height;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 64, background: "#e4ebf0", color: "#0d1b2a", border: "2px solid #0d1b2a", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 60, fontWeight: 700, letterSpacing: -2 }}>
          {/* ImageResponse renders embedded images directly. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:image/png;base64,${mark.toString("base64")}`} alt="" width={80} height={80} />
          aspire
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: square ? 60 : 64, lineHeight: 1.1 }}>Options infrastructure</div>
          <div style={{ fontSize: square ? 60 : 64, lineHeight: 1.1, color: "#0b5568" }}>for Solana.</div>
          <div style={{ fontSize: 26, color: "#46586a", marginTop: 20 }}>RFQ · Phoenix hedge · API, SDK, MCP</div>
        </div>
      </div>
    ),
    { width, height },
  );
}
