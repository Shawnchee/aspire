# Design Spec: app.rysk.finance

Reference scan of 3 Dec 2026 (5 pages: home/earn, dashboard, points, leaderboard). Aspire borrows the layout language below, not Rysk's logo, name or copy.

## Overview
Light, warm and flat. A greige canvas with a white line grid, a cream header with a hard black rule, and content in "terminal window" panels: a black folder tab with a green dot and a `~/path` label, sitting on a black top bar. Almost everything is set in DM Mono, so the app reads like a calm trading terminal. No shadows, few colours: black, three creams and one green for numbers and status.

## Layout System
- Container max width 1440px (`containerMaxWidths`); panels sit 8px from the viewport edge on desktop.
- Header: ~84px tall, background `#eee9dd`, 1px black bottom border. Logo left, text nav after it (active link underlined), Connect button right. Not transparent; not observed changing on scroll.
- Page title: a boxed label (DM Sans 700, ~32px) on `#eee9dd` with a 1px white border and 8px radius, 32px above the first panel.
- Panels: folder tab (black, ~240px wide, angled right edge) + 20px black bar + body with 1px black side/bottom border. Dashboard uses a 2-column grid (40/60) of panels, then a full-width table panel.
- Spacing tokens: 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5rem. Breakpoints: 744, 1080, 1440, 1920px.
- Radius histogram: 100% (×45, avatars/icons), 8px (×23, buttons/panels), 4px (×2), 16px (×1). No box shadows.

## Typography
| Role | Family | Size | Weight | Line height | Letter spacing |
|------|--------|------|--------|-------------|----------------|
| Page title | DM Sans | ~32px | 700 | 1.1 | normal |
| Nav / links | DM Sans | 16px | 400 | 24px | normal |
| Body / table / buttons | DM Mono | 16px | 400 | 24px | normal |
| Asset names, active table headers | DM Mono | 16px | 700 | 24px | normal |
| Caption | DM Mono | 13–14px (0.8125/0.875rem tokens) | 400 | 1.4 | normal |

Also loaded: Bodoni Moda 400/700 and a self-hosted `parabole` display face (marketing only, not seen on these pages). Fonts are self-hosted via `@font-face` (Next font).

## Color Palette
| Swatch (hex) | Role | Usage count |
|--------------|------|-------------|
| #000000 | Text, rules, panel bars, tabs | 1034 |
| #ffffff | Grid lines, button fill, inverse text | 308 |
| #f5f3ec | Table row / panel body | 126 |
| #2aab63 | Positive numbers, status dot, progress fill | 71 |
| #d2cdbf | Body background (canvas) | 41 |
| #eee9dd | Header, alternate rows, title box (theme-color) | 38 |

### Design tokens (CSS custom properties)
| Token | Value | Role |
|-------|-------|------|
| --rysk-kGNHsU | #2AAB63 | Brand green |
| --rysk-fokBaG / lnkkUD | #f5f3ec | Light cream |
| --rysk-jsBGcl | #eee9dd | Cream |
| --rysk-cpSPEm | #d2cdbf | Canvas |
| --rysk-bHJufn | #000000 | Ink |
| --rysk-jPGeEO | rgba(0,0,0,0.4) | Muted ink |
| --rysk-dvTRFx | #a3a2a1 | Disabled |
| --rysk-imjXJg | #ff8a1f | Orange accent |
| --rysk-fMUQaR | #FF3425 | Red / negative |
| --rysk-QMCLK | #FFB801 | Amber / warning |

### Aspire palette (recoloured; Rysk values above are the reference scan only)
Light: canvas `#c8d3dc` (grid `rgb(255 255 255 / .75)`), panel `#f4f7f9`, header/alt row `#e4ebf0`, ink `#0d1b2a`, muted text `#46586a`, border `#aab8c4`, accent petrol teal `#0e7490` (soft `#d3eaf0`, text `#0b5568`, dot `#17a2b8`), positive `#17703a`, negative `#c0271f`, warning `#d98e04` (soft `#fdf0c9`, text `#5c3d00`).
Dark: canvas `#0b131b`, panel `#121c26`, alt `#19252f`, ink/text `#e8eef3`, muted `#9fb0bf`, border `#2c3b49`, accent `#4cc3de` (soft `#0f3340`, text `#6fd3ea`), positive `#4fd68a`, negative `#ff7a70`, warning `#ffc233`.
Contrast (text on panel / alt row): light muted 6.81 / 6.09, positive 5.72 / 5.11, negative 5.50 / 4.91; dark muted 7.74 / 7.01, positive 9.28 / 8.40, negative 6.78 / 6.14.

## Components
- **Header** — cream `#eee9dd`, 1px black bottom border, nav in DM Sans 16px, active link underlined. `pages/home/desktop.png`.
- **Connect button** — white fill, 1px black border, 8px radius, ~170×50px, DM Mono 16px. Hover inverts (black fill, white text).
- **Window panel** — black tab with green 10px dot + `~/assets`, black 20px bar, cream body, 1px black frame, 8px outer radius. `pages/dashboard/desktop.png`.
- **Progress bar** — cream track, 1px black border, 8px radius, green fill, mono label "46.12% of cap sold".
- **Folder tabs** (covered calls / cash secured puts) — cream tabs with angled right edge, active tab lighter.
- **Table** — header row on `#f5f3ec`, rows alternate `#eee9dd` / `#f5f3ec`, 1px dashed black row separators, green right-aligned APRs, per-row outlined action button.
- **Empty state** — mono text centred in the panel: "~/income: wallet not connected".

## Animation & Motion
Libraries detected: none — CSS only. No scroll-triggered motion (`scrollEvidence` all false).

- **Spinner** — `spin 1000ms linear infinite`, `0%: rotate(0) → 100%: rotate(1turn)`.
- **Slide-up** — `translateY(100%) → translateY(0)`; **fade** — `opacity 0 → 1` (toasts/menus).
- **Progress fill (WAAPI)** — width `0% → 46.4651%`, 500ms, ease-in-out, fill backwards, 1 iteration, on load.
- **Ring dash** — `stroke-dashoffset 0 → -283` (loader ring).
- **blink-border-left** — `0%,40%,100%: black; 20%: #d2cdbf` (input caret).
- **custom-strike-drift-a/b** — slow background blob drift (translate ±9%, scale 1.1–1.35, rotate ±12deg).

Hover: links change colour; buttons invert to black background with white text.
Transitions: `color 0.1s cubic-bezier(0.4,0,0.2,1)` on links; `all 0.1s ease-in-out` on buttons.

## Responsive Behavior
- 768px: nav stays inline until it runs out of room; panels go full width.
- 390px: logo shrinks to a single glyph, Connect + hamburger on the right; the title box and window panel stay, the table scrolls horizontally (columns cut off at the right edge).

## Assets & References
- Screenshots: `design-scan-output/app.rysk.finance/pages/{home,dashboard,points,leaderboard,earn}/`
- og:image `https://app.rysk.finance/rysk_v12_full.webp`, theme-color `#eee9dd`.

## Implementation Notes (Aspire)
- Tokens wired in `app/app/globals.css` (light theme = canvas `#c8d3dc`, card `#f4f7f9`, header `#e4ebf0`, ink `#0d1b2a`, accent `#0e7490`, positive `#17703a`; see "Aspire palette").
- Fonts via `next/font/google`: DM Mono (body), DM Sans (titles, nav).
- Grid: CSS `background-image` with two 1px white linear gradients on the body.
- `<Window title="~/quote">` component for the folder-tab panel; `.data-table` gets dashed rows.
- Motion: keep CSS only, 100ms colour/inversion transitions.
- Logo: Aspire's own mark (stepped "A" glyph), not Rysk's.
