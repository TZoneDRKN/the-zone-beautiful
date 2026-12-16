# The Zone Beautiful — Logo & Brand Guidelines

> Compact reference for maintainers, contributors, and documentation. Keep artwork inside the approved proportions, clear space, and palette.

## 1. The Logo

- **Concept (`A3 · Monolith`)**: A precision-machined chamfered black monolith with a complete negative-space **Z** carved via `fill-rule="evenodd"`, paired with a detached 45° crimson corner return evoking intentional line breaks and structured code zones.
- **Approved versions** (in [`assets/brand/masters/`](./masters/)):
  - **Symbol**: `tzb-symbol-color.svg` (light backgrounds), `tzb-symbol-dark.svg` (dark backgrounds, irradiation-compensated), `tzb-symbol-small.svg` (optical cut for `16–24 px` / favicons), `tzb-vscode-icon.svg` (Marketplace / app tile).
  - **Lockups**: `tzb-lockup-horizontal-color.svg` / `-dark.svg` (primary header & README lockup), `tzb-lockup-stacked-color.svg` / `-dark.svg` (hero, social cards, presentations), `tzb-wordmark-color.svg` (wordmark-only).
- **Files**: Use `*.svg` masters and `variants/*.png` for screens and documentation; use `web-icons/` for browser favicons and PWA manifests; use [`packages/vscode-extension/assets/icon.png`](../../packages/vscode-extension/assets/icon.png) (`256×256`) for the VS Code extension.

## 2. Clear Space

Keep an unobstructed clear zone of **1 × `u`** around all four sides of the symbol or lockup, where **`u`** equals the outer wall thickness of the Monolith (or the cap height of `BEAUTIFUL` in lockups). The clear zone scales proportionally with the logo.

## 3. Minimum Size

| Version | Screen | Print | Notes |
|---|---|---|---|
| Horizontal lockup | `140 px` wide | `36 mm` wide | Keep `BEAUTIFUL` crisp and legible |
| Stacked lockup | `110 px` wide | `28 mm` wide | — |
| Symbol (`tzb-symbol-color`) | `24 px` | `8 mm` | Below `24 px`, switch to `tzb-symbol-small` |
| Small-size symbol (`tzb-symbol-small`) | `16 px` | `6 mm` | Used for `favicon-16.png` / `favicon.svg` |

## 4. Colour Palette

| Name | Role | HEX | RGB | CMYK (approx.) | Pantone (approx.) |
|---|---|---|---|---|---|
| **Ink Black** | Dominant structure | `#0F0F12` | `15, 15, 18` | `17, 17, 0, 93` | Black 6 C |
| **Primary Crimson** | Brand accent & breakline corner | `#C8102E` | `200, 16, 46` | `0, 92, 77, 22` | 186 C |
| **Pure White** | Reversed surface / negative space | `#FFFFFF` | `255, 255, 255` | `0, 0, 0, 0` | — |

- **Contrast**: `#0F0F12` on `#FFFFFF` (`19.0:1`, AAA); `#C8102E` on `#FFFFFF` (`5.89:1`, AA); `#C8102E` on `#0F0F12` (`3.21:1`, AA Large Text/UI).
- **Approved pairs**: Full color (`#0F0F12` + `#C8102E`) on white or light neutral (`#F7F7F4`) · Reversed (`-dark` `#FFFFFF` + `#C8102E`) on `#0F0F12` / dark IDE themes · 1-color black (`-black`) on light · 1-color white (`-white`) on dark or `#C8102E`.

## 5. Typography

- **Logo wordmark**: Custom geometric uppercase letterforms outlined directly as SVG `<path>` geometry (`zero <text>` runtime/font dependency). Do not re-type the wordmark using a standard font.
- **Recommended UI / Docs pairing**:
  - Headings: `Space Grotesk` or `Inter` (SemiBold/Bold, tight tracking)
  - Body / Documentation: `Inter` or `system-ui, -apple-system, 'Segoe UI', sans-serif`
  - Code / CLI examples: `JetBrains Mono` or `Cascadia Code`

## 6. Don'ts

- Don't stretch, skew, or change the 45° chamfer/corner angles.
- Don't recolour outside the `#0F0F12` / `#C8102E` / `#FFFFFF` palette or add gradients, drop shadows, glows, or 3D bevels.
- Don't fill the carved `Z` counter with another colour or place busy patterns behind the un-tiled symbol.
- Don't rearrange, resize, or re-space parts of the horizontal or stacked lockups.
- Don't ship live `<text>` in derivative logo files.

## 7. Notes & Trademark Disclaimer

- Master SVG files contain pure vector `<path>` and `<rect>` geometry only.
- **Trademark clearance**: Automated logo tooling cannot guarantee legal trademark clearance. Conduct a formal search in relevant software/developer-tool trademark databases before commercial trademark registration.
