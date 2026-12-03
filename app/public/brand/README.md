# Aspire logo assets

The mark is a staircase climbing to an arrow tip (aspire: to rise), drawn with square-capped 3.5-unit strokes on a 32-unit grid. Source of truth is the SVG in `components/site/wordmark.tsx` (`AspireMark`, drawn in `currentColor`).

- `aspire-mark.png` (256 px, transparent, navy-ink `#0d1b2a` stroke) is used by the share image (`lib/brand-image.tsx`).
- `app/icon.png` (96 px) and `app/apple-icon.png` (180 px) put the navy-ink `#0d1b2a` mark on mist `#e4ebf0`.

The PNGs are rendered from the same SVG path with headless Chromium.
