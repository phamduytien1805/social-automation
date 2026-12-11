# Design system: Bento (Apple-style)

Source of truth for UI (restyled from Swiss minimal on 2026-12-11, user request). Tokens live in `src/app/globals.css` (CSS variables + Tailwind 4 `@theme inline` mappings); components in `src/components/` and `src/components/ui/`. Every colour, radius and shadow comes from a token; do not write raw hex in components.

## Principles
Light grey canvas (#F5F5F7) holding large white tiles (28px radius, 32px for hero/stage tiles), no borders on tiles, barely visible shadows. Short Inter 600 headlines with -0.03em tracking, quiet grey copy, colour rationed. Tables stay (they are the right tool for posts/history) but live inside a white tile. Motion is 300ms `cubic-bezier(.28,.11,.32,1)`; `prefers-reduced-motion` zeroes all animation globally. Icons: Phosphor Regular only (`@phosphor-icons/react/dist/ssr`; `components.json` iconLibrary = phosphor). Platform brand glyphs (`platform-icon.tsx`) are monochrome SVGs, not icon-library icons.

## Tokens (light / dark)
| Token | Light | Dark | Tailwind |
|---|---|---|---|
| canvas | #F5F5F7 | #000000 | `bg-canvas`, `bg-background` |
| surface (tiles) | #FFFFFF | #1C1C1E | `bg-surface` |
| surface-2 | #FBFBFD | #232326 | `bg-surface-2` |
| foreground | #1D1D1F | #F5F5F7 | `text-foreground` |
| text-muted | #6E6E73 | #A1A1A6 | `text-muted`, `text-muted-foreground` |
| primary (button fill) | #0071E3 (hover #0077ED, on #FFF) | same | `bg-primary`, `hover:bg-primary-hover` |
| secondary (dark pill) | #1D1D1F (on #FFF) | #F5F5F7 (on #1D1D1F) | `bg-secondary` |
| accent (text links / ghost buttons ONLY) | #0066CC | #2997FF | `text-accent` |
| border (row hairlines) | #E5E5EA | #38383A | `border-border` |
| input (control border) | #D2D2D7 | #48484A | `border-input` |
| chip | rgba(0,0,0,.06) | rgba(255,255,255,.10) | `bg-chip` |
| focus ring | rgba(0,113,227,.24) | rgba(41,151,255,.35) | `ring-focus`, utility `focus-ring` |
| success / warning / danger | #1D8838 / #B25000 / #D70015 | #30D158 / #FF9F0A / #FF453A | `text-success` ... |
| danger-solid (destructive fill) | #D70015 | #D70015 | `bg-destructive` |
| chart series | #0071E3, #1D1D1F, #86868B, #BF5AF2, #FF9F0A | blue becomes #2997FF, ink becomes #F5F5F7 | `chart-1..5` |
| top bar glass | rgba(245,245,247,.8) | rgba(0,0,0,.72) | `bg-glass` |
| segmented track | rgba(0,0,0,.06) | rgba(255,255,255,.10) | `bg-track` |

Radius: `rounded-sm` 10, `rounded-md` 14, `rounded-lg`/`rounded-tile` 28, `rounded-xl`/`rounded-stage` 32, `rounded-input` 12, `rounded-pill` 980. Shadows: `shadow-sm` 0 1px 3px .04, `shadow-md` 0 4px 20px .05, `shadow-lg` 0 18px 50px .08 (menus/dialogs), `shadow-tile` (= sm; none in dark), `shadow-tile-hover` (= md), `shadow-thumb` (segmented thumb), `shadow-object` (the sphere's only deep shadow). Spacing is Tailwind's 4px scale at about 8px rhythm; tiles pad 24/32px, grid gap 20px.

### Named extras: the ONLY places they may be used
- `--orange-text` #B64400 (dark: #FF9F0A): the sentence-case "New · ..." eyebrow (login page) and the solid `Badge variant="new"`. No caps, no tracking.
- `--purple` #BF5AF2, `--orange` #FF9F0A, `--green` #30D158, `--pink` #FF375F: 40px feature icons (`FeatureIcon`, `EmptyState`, `StatTile`) only.
- `--stat-gradient` (100deg #0071E3 to #BF5AF2 70% to #FF375F), utility `stat-numeral`: KPI numerals in `StatTile` only.
- `--switch-on` #30D158 on `--switch-off` #E9E9EB: `ui/switch.tsx` only.
- `--forecast-band` (#BF5AF2 at 14%): reserved for a chart forecast band; there is no chart yet.
- Stage colours `--stage-1/2/3` (#3A3A3E/#1A1A1C/#000) and `--stage-blue` #2997FF: stage tiles and the sphere only. #2997FF is the blue on black.
No other blues. #0066CC is text only.

## Type (utilities in globals.css)
Inter 400/500/600/700 with Noto Sans Thai fallback (`next/font/google`, stack `Inter, Noto Sans Thai, system-ui, sans-serif`). Headings 600, -0.03em, sentence case. No uppercase tracked labels anywhere.
| Class | Use |
|---|---|
| `type-display` clamp(2.5rem,6vw,4.5rem) | overview title, login headline |
| `type-page` clamp(2rem,4vw,3rem) | page title (PageHeader) |
| `type-section` 22px | section / tile heading |
| `type-tile` 17px | tile labels |
| `type-body-lg` 17px / `type-body` 15px / `type-label` 14px / `type-meta` 13px muted | copy |
| `stat-numeral` | gradient KPI figures |
| `tabular` | tabular-nums |

## Layout and chrome
- Top bar (`top-bar.tsx`, `TopBar`): sticky 52px, `bg-glass` + `backdrop-blur-[20px] saturate(180%)`, hairline bottom. Wordmark left, pill segmented nav, blue "New post" pill, user menu (theme + log out). Nav collapses into a "More" menu: Overview/Posts/Calendar always visible from md, History from lg, Accounts/Activity/Settings from xl. The CTA is icon-only between md and lg.
- Below md: compact top bar (wordmark + user menu) and `TabBar` (fixed bottom, 24px icons: Overview, Posts, New, Calendar, More; More holds History, Accounts, Activity, Settings). The tab bar is solid (translucency is for the top bar only).
- Content `max-w-[1200px]`, 32px padding (16 on mobile), `pt-12`, bottom padding clears the tab bar. Page spacing `space-y-8/10/12`.
- Overview bento: 4 columns, 20px gap, `auto-rows-[minmax(240px,auto)]`, `grid-flow-dense`; 2 columns at sm, 1 on mobile. First KPI is the black stage tile (2x2 at lg); other KPIs are white tiles; Upcoming and Recent attempts span 2 columns.

## Components
- `Tile` `{ hero?, padded?, interactive?, as?, href? }` white tile (hero = 32px). `StageTile` black radial-gradient 32px tile (`.stage-bg`). `Sphere` glossy CSS object with the deep shadow. `FeatureIcon` `{ icon, tone }` 40px Phosphor icon (`tone`: blue/purple/orange/green/pink/muted). `StatTile` `{ label, value, hint?, icon?, tone?, stage?, href?, linkLabel? }` (`src/components/tile.tsx`).
- `SegmentedNav` `{ items: {key,label,href,active,ariaLabel?}[], label }` (links, `aria-current="page"`) for filters and month nav; `SegmentedGroup` (same look, `aria-pressed` buttons in a labelled group) for client-side view switches (composer preview). Exports `segmentTrack/segmentItem/segmentOn/segmentOff` for the top bar.
- `ui/button` variants: `default`/`accent` (blue pill), `outline` (secondary: blue border, fills on hover), `secondary` (dark pill), `ghost`/`link` (accent text), `destructive` (danger pill). Sizes: default 44, sm 36, xs 28, lg 48, icon*. Pressed = scale .98; no hover lift.
- `ui/input`, `textarea`, `select` (native): 50px, 12px radius, 1px `--input` border, focus = blue border + 4px ring. `ui/switch` iOS switch 51x31, 27px knob (used for the composer's per-platform caption toggle). Checkbox cards (composer accounts) may keep a 1px `--input` border.
- `ui/badge` chips (`default`, `active` = dark pill, `new` = solid orange). `StatusBadge` (below). `Notice` `{ tone }` 14px chip-tinted block with coloured Phosphor icon (`role` alert/status). `EmptyState` `{ icon, tone, title, description, action, bare }` tile with 40px icon, headline, pill CTA (`bare` inside another tile). `PageHeader` `{ title, description, actions, size }`. `Section` `{ title, description, actions }`. `Table*` (wrapper is a white tile; `bare` when already inside one; hairline row separators; wide tables scroll inside the tile). `Grid`/`Col`, `Wordmark`, `ConfirmForm`, `LocalTime`, `PlatformIcon`/`PlatformLabel`. Dropdowns, alert dialog and toasts use md/lg radii and `shadow-lg`.

### Status badge mapping
Pill on `bg-chip`; icon in the status colour, label in the text colour (AA). Never colour alone: every state has a distinct Phosphor shape plus text.
| Status | Label | Icon | Tone |
|---|---|---|---|
| draft, pending | Draft / Pending | CircleDashed | neutral |
| scheduled | Scheduled | Clock | neutral |
| queued | Queued | Clock | warning |
| processing / publishing / in_progress / setting_up | Publishing / In progress / Setting up | CircleNotch (spins) | warning |
| published, success, active, ready | Published / Succeeded / Connected / Ready | CheckCircle | success |
| partially_published | Partially published | CircleHalf | warning |
| failed, needs_reconnect | Failed / Needs reconnect | XCircle | danger |
| unknown | Unknown | Question | danger |
| cancelled, disconnected | Cancelled / Disconnected | Prohibit | neutral |
Unknown strings fall back to a neutral badge with the raw text.

## Page patterns
Posts/History: page title, segmented filters, table tile, pagination as outline pills. Post detail: caption + media tile, targets table tile, side tiles for schedule and delete. Accounts: one tile per account with status chip and pill Reconnect/Disconnect, Publishing setup tile. Calendar: month grid in a white tile (surface-2 day cells, today = blue pill date, entries = chip pills, failed has a danger icon), agenda list below md. Composer: tiles for Caption, Media, Publish to, Schedule, actions; previews on the right (white 28px tiles). The three submit buttons (Publish now / Schedule / Save as draft) stay buttons: they are separate submit intents, so a segmented control would change behaviour. Activity: key-value tile, account health table, events list tile. Login: centred display headline, 32px sign-in tile, one black stage tile with the sphere.

## Dark mode
Kept (cheap with tokens): `next-themes` toggle (Light/Dark/System) in the user menu. Dark = #000 canvas, #1C1C1E tiles, #2997FF links, primary button stays #0071E3 (white text passes AA), no tile shadow. Stage tiles are black in both modes. Light and dark are both defined in `globals.css`; do not add per-component dark overrides.

## Do / Don't
- Do: one message per tile; short headlines; pill buttons; hairlines only between table/list rows; visible focus (2px blue edge + 4px halo); 24px tab icons, 20px button icons, 40px feature icons.
- Don't: borders on tiles, coloured tile fills (only white/grey/black stage), shadows above 8%, tile radii under 20px, uppercase tracked labels, extra blues, emoji, glassmorphism on tiles (only the top bar), lucide or any non-Phosphor icons.
