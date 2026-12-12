# SAHA design: subtle paper

Supersedes the colours in SPEC.md's Design section. The bans there still apply.

## Feel

A well-made printed textbook, not a skeuomorphic notebook. The texture is barely noticeable and the
content stays crisp.

## Tokens (`apps/web/src/styles/tokens.css`)

| Token       | Value     | Use                                            |
| ----------- | --------- | ---------------------------------------------- |
| `--paper`   | `#F8F6F1` | page                                           |
| `--sheet`   | `#FFFEFB` | cards, panels                                  |
| `--surface` | `#F3F1EA` | tinted callouts                                |
| `--ink`     | `#1C1F24` | text                                           |
| `--slate`   | `#55595F` | graphite: secondary text                       |
| `--rule`    | `#E6E1D6` | hairlines                                      |
| `--teal`    | `#0A7F6F` | primary (`--teal-ink` for text on `--surface`) |
| `--orange`  | `#C2410C` | limits, warnings, simulated                    |

All text is at least 4.5:1 on paper, sheet and surface (checked in Chrome with axe).

## Rules

- **Texture:** one inline SVG `feTurbulence` noise, fixed behind the page at about 4.5% opacity.
  It is under 2 KB, with no image files. Sheets get no texture.
- **Sheets:** 1px `--rule` border, 7px radius, shadow
  `0 1px 0 rule, 0 8px 24px rgb(28 31 36 / .06)`. No glassmorphism, no gradients.
- **Type:** Source Serif 4 headlines (−0.01em) and Atkinson Hyperlegible body. Line height 1.6,
  lines 70ch long.
- **Paper motifs, used sparingly:**
  - faint ruled lines behind transcripts and caption history
  - book index tabs for the lesson view
  - index-card quiz questions
  - margin notes beside cited passages
  - a hand-drawn underline on the home keyword only
- **Motion:** quiet. Sheets lift 2px on hover, the underline draws in once, and pages fade in over
  160ms. Reduced motion turns all of this off.
- **Accessibility profiles override paper:**
  - _High contrast_ is pure white and black, with no texture, no warm tint and no shadows.
  - _Dyslexia-friendly_ keeps the warm paper but drops ruled lines and uses wider spacing and
    60ch lines.

## Shell and layout (P7a)

- **Sidebar:** 264px, folding to a 72px icon rail (saved per device). Below 1024px it becomes a
  modal drawer. Phones also get a bottom tab bar (Classroom · Learn · Profile) and a slim top bar.
- **Grid:** fluid 12 columns, content up to 1360px. Home has two hero cards. The chapter has three
  resizable panes (keyboard separators, sizes saved). The quiz is a question card plus a mastery
  side panel.
- **Type and rhythm:** serif headings at 44/32/24px, body 17–18px, 8px rhythm. Icons are Lucide,
  always with a text label.

## Motion (SPEC "Motion")

- **Library:** `motion` for React, and React `<ViewTransition>` for page changes and for Home cards
  that morph into their page header.
- **Tokens (`src/lib/motion`):** 120/200/320/480 ms; ease-out to enter, ease-in to exit; one
  spring (stiffness 380, damping 30). Opacity uses short tweens even when movement uses the spring.
- **Levels:** Full; Reduced = fades only; Off = instant. Off is automatic with
  prefers-reduced-motion or the Focus & sensory pathway, and the learner's Motion setting in the
  profile sheet overrides it. The shell sets `<html data-motion>`, CSS uses `--move` (0 in Reduced)
  and the `--dur-*` tokens (0 in Off), and `motion` is set to instant in Off.
- **Rules:** no flashing, shimmer or confetti, and nothing loops faster than 2 s (the live dot
  pulses every 2 s; the spinner turns once every 2 s). Skeletons appear only at Full, and they
  stand still.

## Dark paper and mouse effects (P8)

- **Theme:** System, Light or Dark, saved per app (the student profile, the teacher console
  prefs). Dark paper keeps the warm feel: paper `#16181B`, sheet `#1E2024`, ink `#ECE7DC`,
  graphite `#ADB1B8`, teal text `#5FD0BA`, orange `#F29A66`. Every text pairing is at least
  4.5:1. The caption box stays dark in both themes, and high contrast becomes pure white on
  black when the theme is dark.
- **Mouse effects:** only with a fine pointer that can hover, and only at Motion Full. Hero and
  dashboard cards tilt up to 2° toward the cursor, primary buttons lean up to 4px toward it, and
  link underlines move slightly on hover. There are no cursor spotlights or glows, because
  gradients are not allowed.
