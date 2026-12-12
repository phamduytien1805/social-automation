# Design system (Swiss Minimalism x modern SaaS)

Source of truth for UI. Tokens live in `src/app/globals.css`; components in `src/components/` and `src/components/ui/`.

## Principles
White surfaces, black type, grey secondary surfaces, 1px borders. No gradients, no decorative shadows, no glass, radius 4-6px. Hierarchy comes from whitespace and typography. Prefer tables and ruled lists over cards. Motion is 150ms colour/opacity transitions only, and `prefers-reduced-motion` zeroes all animation globally.

## Tokens (light / dark)
| Token | Light | Dark | Tailwind |
|---|---|---|---|
| background / surface | #FFFFFF | #0C0C0C | `bg-background`, `bg-surface` |
| surface-2 (secondary surface) | #F4F4F4 | #181818 | `bg-surface-2` |
| foreground (primary text) | #111111 | #F2F2F2 | `text-foreground` |
| muted-foreground (secondary text) | #666666 | #A3A3A3 | `text-muted-foreground` |
| border | #E5E5E5 | #2A2A2A | `border-border` |
| input (control border) | #CFCFCF | #3A3A3A | `border-input` |
| primary (neutral buttons) | #111111 | #F2F2F2 | `bg-primary` |
| brand (red accent) | #E30613 | #FF3B47 | `bg-brand`, `text-brand` |
| success | #1A7F37 | #3FB950 | `text-success` |
| warning | #B26B00 | #D9953A | `text-warning` |
| danger / destructive | #E30613 | #FF5C64 | `text-danger`, `text-destructive` |
| ring (focus) | #111111 | #F2F2F2 | `ring-ring` |

`--radius` is 6px; `rounded-sm/md/lg` = 2/4/6px and every larger step is capped at 6px. Spacing is Tailwind's 4px scale.

Contrast notes: red on white is ~4.9:1 (AA). `warning` #B26B00 is ~4.2:1 so it is used for icon markers and borders only, never as small body text; labels stay `text-foreground`.

### Where red (#E30613) is allowed
1. The single primary call to action per page: `<Button variant="accent">` (New post, Publish now).
2. Active nav indicator (2px left bar) and active filter tab underline.
3. Destructive actions/errors (`danger`/`destructive`, `Notice tone="error"`, failed status).
4. The 10px square in the wordmark.
Everything else (primary buttons, links, focus rings, headings) is black. Never use red as a large fill or background.

## Type scale (utilities in globals.css)
| Class | Size / weight | Use |
|---|---|---|
| `type-page` | 30px / 600, -0.02em | page title (PageHeader), stat figures |
| `type-section` | 20px / 600 | section heading (Section) |
| `type-body-lg` | 16px / 400 | long-form body |
| `type-body` | 14px / 400 | default body (set on `body`) |
| `type-label` | 13px / 500 | form labels, row labels |
| `type-meta` | 12px / 400 muted | timestamps, hints, IDs |
| `type-eyebrow` | 11px / 600, uppercase, 0.08em, muted | section eyebrows, table column heads, nav group labels |
| `tabular` | tabular-nums | any figure or time |

## Layout
Sidebar 240px (`SIDEBAR_WIDTH` = 15rem; sheet on mobile). Content: `max-w-[1200px]`, 32px padding desktop / 16px mobile, set in `dashboard/layout.tsx`. 12-col grid: `<Grid>` + `<Col span={n}>` (`src/components/grid.tsx`; 4 cols and full-width below md, 24px gutters). Inputs and buttons are 40px high (`sm` = 32px for dense table actions).

## Component inventory
- `ui/button` variants: `default` (black), `accent` (red CTA), `outline`, `secondary`, `ghost`, `destructive` (outlined red), `link`. Sizes: `default` 40, `sm` 32, `xs` 24, `lg` 44, `icon*`.
- `ui/input`, `ui/textarea`, `ui/select` (native, 40px), `ui/label`, `ui/badge` (generic label; not for status), `ui/card` (flat bordered; use sparingly), `ui/table`, dialogs/sheet/dropdown/sidebar (shadcn, de-shadowed).
- `PageHeader` `{ eyebrow?, title, description?, actions? }` top of every page. Actions render right on desktop.
- `Section` `{ eyebrow?, title?, description?, actions?, id? }` titled block, 20px heading.
- `StatusBadge` `{ status: string }` icon + text for every state (below).
- `PlatformIcon` `{ platform, className?, title? }` and `PlatformLabel` `{ platform }` (icon + name). `PLATFORM_NAME` map. Monochrome simple-icons glyphs; decorative unless `title` is given.
- `EmptyState` `{ icon?, title, description?, action?, className? }`.
- `StatRow` `{ stats: { label, value, hint? }[] }` one bordered metrics strip.
- `Notice` `{ tone: "error"|"success"|"info" }` inline feedback with icon and role alert/status.
- `LinkTabs` `{ items: {href,label,active}[], label }` URL-driven filter tabs (red underline on active).
- `Grid` / `Col`, `Wordmark`, `ConfirmForm`, `LocalTime`.

### Status badge mapping
| Status | Label | Icon | Tone |
|---|---|---|---|
| draft, pending | Draft / Pending | dashed circle | neutral |
| scheduled | Scheduled | clock | neutral |
| queued | Queued | dot-in-circle | warning |
| processing (post), publishing (target) | Publishing | spinner | warning |
| published | Published | check circle | success |
| partially_published | Partially published | half-filled circle | warning |
| failed | Failed | x circle | danger (red border + text) |
| unknown (target) | Unknown | question circle | danger |
| cancelled | Cancelled | ban | neutral |
| success / in_progress (attempt outcome) | Succeeded / In progress | check / spinner | success / warning |
| active / needs_reconnect / disconnected (account) | Connected / Needs reconnect / Disconnected | check / x / ban | success / danger / neutral |
| ready / setting_up (publishing setup) | Ready / Setting up | check / spinner | success / warning |
Unknown strings fall back to a neutral badge with the raw text. State is never conveyed by colour alone.

## Usage rules
- Table vs list: tabular data with 3+ attributes per record (posts, targets, accounts, attempts) uses `ui/table` (wrap rows in `Table`; hide secondary columns with `hidden md:table-cell`; wide tables set `min-w-[...]` and scroll). Short single-line records (upcoming queue, checkbox pickers) use `divide-y divide-border border-y` lists. Avoid cards; if used, they are flat bordered rectangles.
- One red CTA per page. Other actions are black (`default`) or `outline`.
- Every page starts with `PageHeader`; content blocks are `Section`s; page body spacing is `space-y-8`/`space-y-10`.
- Loading/empty/error: empty = `EmptyState`; errors and success banners = `Notice`; pending buttons show text like "Saving…" and are disabled.
- Focus: global `:focus-visible` 2px outline; form controls and buttons use a 2px ring with offset. Do not remove outlines.
- Clickables get `cursor-pointer` (global base rule covers buttons, links, summaries, labels, checkboxes).
- Dark mode: toggle in the user menu; use semantic tokens only (never raw hex in components).

## Calendar grid
`dashboard/calendar/calendar-view.tsx`. 7-column Monday-first grid built from 1px gridlines (no cards): `role=grid`, weekday heads in `type-eyebrow` on `surface-2`, adjacent-month days on `surface-2/50`, today = filled black square on the day number. Entries are compact one-line links (time, platform glyphs, title, left rule; red left rule only for failed; status also in sr-only text). Max 3 entries per day then "+N more". Below md the grid is replaced by an agenda list grouped by day with `StatusBadge`. Days are bucketed in the browser's time zone (`useSyncExternalStore`, UTC on server/hydration pass); pure helpers in `src/lib/calendar.ts`. Month nav is URL-driven (`?month=YYYY-MM`) with outline Prev / Today / Next buttons; the page CTA stays the single red "New post".

## Composer previews
`posts/composer-preview.tsx` (client, inside the composer `<form>`, buttons are `type="button"`). Platform switcher = `aria-pressed` button group (All + each selected platform; filled black when active). Each preview is a flat bordered article that sketches structure only, never platform branding: square initial avatar + account name (+N) + time, effective caption (override applied), image with platform aspect (Facebook full width, Instagram square crop, Threads compact 4:3 beside the avatar). A meter row shows characters vs limit and, for Instagram, hashtags vs 30. Exceeded = danger colour + icon + "(over the limit)" text. Limits: Threads 500 (emoji by byte size), Instagram 2200, Facebook 5000 (the app's own validation cap, stricter than Facebook's 63206). Helpers in `src/lib/preview.ts`. Empty state when no account is selected.

## AI assist: in-box button and popover (composer)
`posts/assist-field.tsx` wraps each caption textarea (main caption and every per-platform override) in a `relative` box with a ghost 40px icon button (`Sparkles`, 16px, `aria-label="AI assistant for <subject>"`, tooltip, 2px focus ring) in its top-right corner; the textarea gets `pr-14` so text never runs under it. Not configured: the button stays visible but `aria-disabled` and dimmed, tooltip "AI assistant is not configured". Running in the background shows a spinner in the button.
Caption boxes are `posts/caption-textarea.tsx` (auto-grow 5 lines to 60vh, hashtag/mention highlight as a `bg-foreground/10` 2px-radius tint on a mirror layer, never red; suggestion list is a flat 1px bordered listbox below the box). The top-right controls are three 40px ghost icon buttons: snippets (`Library`, `right-21`), emoji, AI; the textarea gets `pr-32`. The snippets popover (`posts/snippet-control.tsx`, list in `snippet-panel.tsx`) is search + two underlined tabs + a ruled list with inline edit / delete confirm; the same list is the Settings > Snippets section.
Clicking opens a modal `ui/popover` (flat 1px border, no shadow; `side=bottom align=end`, 380px wide, collision-aware, max height `min(70vh, available)` with the body scrolling) holding, top to bottom: a header "AI assistant · <subject>" with a close button; the options as a 2-column grid of outline `sm` buttons (Improve, Shorter, Casual, Professional, Adapt only when a platform applies, Hashtags, Translate, Write from brief); Translate and Write from brief expand a flat `surface-2` bordered group with the inline input and quick picks (Tiếng Việt / English) or the brief textarea; then a `role=status aria-live=polite` results area (spinner line, error `Notice`, language `Notice`, bordered suggestion items with caption, hashtags, note, per-platform meter, "Use this" / "Add hashtags" and "Copy"). One-click options run immediately; the running option shows a spinner and the others are disabled. Once results exist the options collapse to a "Last: <action>" row with an "Other options" toggle (`aria-expanded`). Results persist per box while the popover is reopened until a new action or until the caption changes significantly (`isStale`); only one popover is open at a time. Enter inside the inputs is intercepted (never submits the post). Esc closes and returns focus to the button; focus moves into the popover on open and Tab stays inside it. "Use this" applies to the box, closes the popover, returns focus to the textarea and shows the one-line "Applied · Undo" strip (green left rule, `AppliedBar`) under the box.
Below md the same panel opens in the bottom `Sheet` (max 70vh) from the same button. The right column is the preview only.

## Emoji picker (composer)
`AssistField` also renders an emoji button (`Smile`, 16px, 40px hit area, `aria-label="Insert emoji in <subject>"`, tooltip) in each caption box, just left of the AI button (`right-11`; AI is `right-1`); the textarea gets `pr-24` so text never runs under either button. Desktop opens a modal `ui/popover` (flat, 336px); below md the same body opens in a bottom `Sheet` (max 80vh) with a header and close button. Body (`posts/emoji-picker.tsx`, `frimousse`, loaded with `next/dynamic` only when opened): "Recently used" row (16 emoji, `localStorage` key `composer.emoji.recent`), a 40px search input, a ghost skin-tone cycle button (`composer.emoji.tone`), then the sticky-header category list in an 8-column grid of 36px ghost cells (active = `surface-2`, 2px focus ring). Emoji data is self-hosted in `public/emojibase/en/` (no CDN request). Picking inserts at the caret/replaces the selection (`insertAtCaret`, `src/lib/emoji.ts`), closes the popover, returns focus to the textarea with the caret after the emoji, and is refused (picker stays open) if it would pass the 5000-char box limit. Enter in the search never submits the form. The live counters (Threads counts emoji by UTF-8 bytes) update because the insert goes through the controlled state.

## Media manager (composer)
`posts/media-manager.tsx` (client, inside the composer `<form>`; every button is `type="button"`). A dashed 1px drop zone (solid foreground border while dragging files over it) holds an outline "Choose images or videos" / "Add more" button, a `n/10` counter and the format hints. Items are an ordered list (`<ol>`, 2 columns at 375px, 3 from sm): flat bordered tiles with a square thumbnail (image, or a `<video preload=metadata>` first frame), a position number top-left, a video glyph + `m:ss` bottom-right (text, not colour), a status line (spinner "Uploading video…" / "Processing…", "ready", or danger icon + message), and a footer of 32px ghost icon buttons: move earlier / later (arrow buttons, the keyboard path; drag-reorder of ready tiles is an extra), Retry (upload errors), "Pad to fit" (image ratio outside 4:5 to 1.91:1 while Instagram is selected), Remove. Failed/fix tiles get a danger border plus the icon and message. Reorder results are announced in an `aria-live` region. The form posts one hidden `media_id` per ready item in display order. Validation (`validateMediaSet`) runs on every change; issues are grouped by platform in an error `Notice` under the list (`id` referenced by `aria-describedby` on Publish/Schedule, which are disabled while issues, failed items exist; any upload in progress disables all submits; Save as draft stays available). Pure helpers: `src/lib/media/items.ts`; browser metadata readers: `src/lib/media/client-{image,video}.ts`.

## Media in previews and detail
Facebook: 1 photo full width; 2-4+ photos in a 2-column gap-0.5 grid (3 = wide first tile; 4+ = 2x2 with a `+N` overlay on the last tile); single video 16:9; photos mixed with video show the FB_MIX_MESSAGE alert instead. Instagram: 1 image square, single video as a 9:16 Reel frame (max 240px wide) with a "Published as a Reel" caption, 2+ items as a carousel. Threads: single image 4:3 / video natural, 2+ as a carousel. Carousel = one slide at a time, a `n/total` badge, prev/next outline buttons (32px, disabled at the ends), square position dots (decorative), touch swipe; `role=group aria-roledescription=carousel`. Videos always have controls, are muted and never autoplay. Post detail shows a read-only numbered thumbnail strip (`posts/[id]/media-strip.tsx`) with the video marker and length.

## Key-value list
Activity workflow status uses `<dl>` with `divide-y border-y` rows (200px label column on sm+, stacked on mobile).

## Overview bento grid (Swiss)
`dashboard/page.tsx` arranges the overview as a bento grid (4 columns from lg, 2 from sm, 1 on mobile; `grid-flow-dense`, `gap-5`) rendered strictly in the Swiss system: every tile is a flat white block with a 1px `border-border`, `rounded-md` (4px), no shadow, no gradient, hover = `surface-2/60`. The first KPI (Total posts) is the featured tile, 2x2 from lg (2 columns from sm), distinguished only by scale and one restrained mark: a 2px red (`brand`) top rule and a very large tabular numeral (`clamp(4rem,9vw,7rem)`, -0.04em); the other four KPIs (Published, Scheduled, Failed, Connected accounts) use the `type-page` numeral under a `type-eyebrow` label. Each KPI tile is a link to its filtered list. Upcoming scheduled (ruled list, links to Calendar and View all) and Recent publishing attempts (`Table` + `StatusBadge`, link to History) are 2-column wide panels with a ruled header. Tiles are local components in the page file, not shared primitives.

## Location combobox (composer)
`posts/location-field.tsx` (client, inside the composer `<form>`), placed under the media manager in the Content section. Label "Location (optional)", a 40px `ui/input` with a `MapPin` glyph at the left (`pl-9`, max width `max-w-xl`), implementing the ARIA combobox pattern: the input has `role=combobox`, `aria-expanded`, `aria-controls` (the listbox), `aria-autocomplete=list` and `aria-activedescendant`; options are `role=option` `li` rows (place name in `font-medium`, `type-meta` second line "street · city, country", `surface-2` for the active row, flat 1px bordered popup, no shadow, max height 18rem, scrolls). Keys: ArrowDown/Up (wrap) move the active option, Home/End jump, Enter selects and never submits the form, Esc closes the list (and is stopped from bubbling), Tab leaves. Typing is debounced 300 ms (min 2 chars, max 80) and aborts the previous request; options keep the input focused (mouse-down is prevented). A `role=status` `aria-live=polite` line under the field says "Searching…" (spinner), "N places found. Use the arrow keys, then Enter.", "No places found..." or the idle hint. Errors use `Notice`: error tone for unavailable / rate limited, info tone with a link to Accounts for "Reconnect Facebook to enable location search".
Selected state replaces the input with a removable chip: flat 1px bordered `surface-2` bar with the `MapPin` glyph, the label ("Thành phố Hồ Chí Minh · Ho Chi Minh City, Vietnam") and a 32px ghost "x" button (`aria-label="Remove location <label>"`; focus returns to the search input after removing). The two hidden fields `location_id` / `location_name` carry the value. Under the chip a `type-meta` line states per-platform availability, from `locationAvailability`: "Tagged on Facebook and Instagram · not available on Threads", plus "· not on Facebook videos" when Facebook is selected and the media set is a single video.
Previews: Facebook header reads "<Page> is at <place>" (place in semibold), Instagram shows the place with a `MapPin` under the account name; Threads and a single Facebook video show nothing (same rule as the dispatch payload, `locationIdForTarget`). The chip uses the glyph, not an emoji.

## Language switcher
Two-button EN / VI group (`role="group"`, `aria-pressed`, full language name as `aria-label`, check icon + filled background on the active one). Sidebar footer, top-right on public pages, Settings > Profile.
