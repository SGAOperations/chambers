# Design Standards

Agents working on interface work read this document: plan designs states and copy against it, implementation builds to it, and review cites it. Accessibility lives in `ENGINEERING.md` alone.

**Stack:** Next.js + Tailwind 4, Space Grotesk via `next/font/google`. Tokens are declared as CSS custom properties in `app/globals.css`, but the code does not use them (see §1).

## 1. Tokens

- **Declared** *(observed, `app/globals.css`)*: `--navy #0a1628`, `--navy-hover #0f2040`, `--red #c8102e`, `--red-hover #a00d24`, `--surface #0f2a4a`, `--card #184073`, `--border #1e5080`, `--text-primary #f0f6ff`, `--text-secondary #93b8d8`, `--text-muted #6a96bb`.
- **Used as undeclared literals** *(observed, across `app/**/*.tsx`)*: Tailwind arbitrary values, e.g. `text-[#93b8d8]` ×476, `text-[#f0f6ff]` ×470, `border-[#1e5080]` ×288, `text-[#6a96bb]` ×249, `bg-[#0f2a4a]` ×111, `text-[#c8102e]` ×104, `bg-[#c8102e]` ×91, `bg-[#184073]` ×63, `text-[#f87171]` ×47, `bg-[#a00d24]` ×40, `bg-[#1a4d8a]` ×39. No file uses `var(--…)`. The skeleton fill is `#1e3a5c` (`app/_components/skeleton.tsx`).
- Match these literals to the declared tokens when building new UI; do not invent new shades. *(observed)*
- New code references Tailwind theme tokens named after the `:root` variables instead of fresh hex literals; existing literals migrate opportunistically. *(proposed and approved)*

## 2. Typography

- Space Grotesk everywhere (`--font-space-grotesk`; `app/layout.tsx`, `app/globals.css`). Sizes lean on `text-sm` (608 uses) and `text-xs` (430). Weights are `font-medium` (406), `font-semibold` (191), `font-bold` (46). *(observed)*

## 3. Layout and responsive behaviour

- Tailwind breakpoint prefixes (`sm:`/`md:`/`lg:`, ~70 uses) with mobile-first grids, e.g. `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` in `app/_components/skeleton.tsx`. Date fields go through `app/_components/date-field.tsx`. *(observed)*

## 4. Component treatments

- Radii: `rounded-lg` (248) is the default, `rounded-full` (92) for pills, `rounded-xl` (83) for larger cards. *(observed)*
- Focus uses `ring-` utilities (77 uses). *(observed)*
- Pending placeholders are `Skeleton`/`PageSkeleton` with `animate-pulse` and `aria-hidden`. *(observed)*

## 5. Motion and feedback

- Pulse for loading. The Pending Actions danger badge uses a hard-swap flash (`pa-danger-flash`, linear timing, constant half-keyframes; `app/globals.css`). *(observed)*

## 6. Agent quick reference

- [ ] Dark navy surface `#0f2a4a`, card `#184073`, border `#1e5080`; primary text `#f0f6ff`, secondary `#93b8d8`, muted `#6a96bb`; accent red `#c8102e` (hover `#a00d24`).
- [ ] New code prefers theme tokens over new hex literals; no off-palette shades.
- [ ] Space Grotesk; `text-sm` body, `text-xs` secondary, `font-medium` default emphasis.
- [ ] `rounded-lg` default; `rounded-full` for pills.
- [ ] Loading uses `Skeleton`; dates use `DateField`; keyboard focus shows a `ring-`.
