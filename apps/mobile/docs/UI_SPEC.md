# Fetch & Fluff Grooming — UI Specification

## 1. Overview

- **Product:** booking app for one dog grooming salon, "Fetch & Fluff Grooming", 412 Elm Street, Brooklyn, NY.
- **Target:** mobile-web, 390px frame (`mx-auto max-w-[390px] min-h-dvh`).
- **Flow built:** salon home → choose dog(s) → choose services → choose date & time → review & pay → booking confirmed. Plus: add a dog, and an appointments list.
- **Refs:** see `refs/INDEX.md` (Fresha booking, Fresha booking detail, Fresha appointments, Rover service dates, Rover add pet).
- **Brand:** none given, so neutral tokens. Source brand colors (Fresha violet `#6950f2`, Rover blue `#3e64c7`) are reference only and are **not** used.

## 2. Flow map

| # | Route | Screen | Moves on when | Back / close | Pattern from | Why |
|---|---|---|---|---|---|---|
| 0 | `/` | Salon home | "Book now" (sticky footer) | — | Fresha 01 | Clear venue header with a single sticky CTA |
| 1 | `/book/dogs` | Who's coming in? | ≥1 dog toggled on → Continue | ← to `/`, × to `/` | Rover service-dates 01 (Pets group with toggles + "Add a pet" row) | Rover's toggle-per-pet row suits multi-dog households; Fresha has no pet concept |
| 1a | `/dogs/new` | Add a dog | Save (valid) → back to `/book/dogs` with the new dog toggled on | ‹ back | Rover add-pet 02–11 | Only ref with a full pet form; chip groups fit temperament questions |
| 2 | `/book/services` | Select services | ≥1 service → Continue | ← to step 1, × to `/` | Fresha 02–05 | Category chips + service cards with a + toggle and a running total footer |
| 3 | `/book/time` | Select date and time | slot chosen → Continue | ← step 2, × | Fresha 06–10 (08 month sheet) | Horizontal date strip + slot list beats Rover's range calendar for single appointments |
| 4 | `/book/review` | Review and confirm | "Pay now" / "Book" → `/book/confirmed` (or error toast) | ← step 3, × | Fresha 12–19 | Summary card, notes, policy, pay-option radio card, card form |
| 5 | `/book/confirmed` | Booking status | Actions; "Done" → `/appointments` | ← `/appointments` | Fresha 22 + booking-detail 02–05 | Status pill + big date + action list + overview |
| 6 | `/appointments` | Appointments | Card → `/book/confirmed?id=` ; "Book again" → step 2 | tab bar | Fresha appointments 02–03 | Empty, upcoming and past sections |

Skipped from refs: Fresha 11 ("first visit?") becomes a toggle on the review screen. Fresha 20 full-screen success animation is replaced by the status screen loading directly (no gradient art).

## 3. Tokens

Measured on refs at scale 3.02. Hex values are the measured source values; the project token is what we build with.

| Role | Measured | From ref | Project token |
|---|---|---|---|
| primary (CTA bg, selected) | `#0d0d0d` (button), `#6950f2` (selected date, slot border) | Fresha 10 | `--color-primary: #111111` |
| on-primary | `#ffffff` | Fresha 10 | `--color-on-primary: #ffffff` |
| page bg (flow screens) | `#f5f5f5` | Fresha 02/10/15 | `--color-surface-alt: #f5f5f5` |
| surface (cards, footer, inputs) | `#ffffff` | Fresha 10/15 | `--color-surface: #ffffff` |
| page bg (status screen) | `#f9f9f9` | Fresha 22 | use `--color-surface-alt` |
| border | `#e5e5e5` (cards, footer top), `#c9cdd0` (inputs) | Fresha 15, Rover 05 | `--color-border: #e5e5e5`, `--color-border-strong: #c9cdd0` |
| text | `#0d0d0d` | Fresha 10 | `--color-text: #111111` |
| text-muted | `#777777`–`#868686` | Fresha 10 footer, 22 | `--color-text-muted: #6b6b6b` |
| disabled text (date tile) | `#d8d8d8` | Fresha 10 | `--color-text-disabled: #c4c4c4` |
| selected tint (icon circles, pill bg) | `#f1f0fe` | Fresha 22 | `--color-selected-tint: #f0f0f0` |
| success | `#6550e9` "Confirmed" pill (brand) | Fresha 22 | `--color-success: #1f7a4d`, tint `#e6f4ec` |
| warning | `#fff6d6` "Action required" card | Fresha 21 | `--color-warning-tint: #fff6d6`, `--color-warning: #8a5a00` |
| danger | `#e5383b` error toast | Fresha 18 | `--color-danger: #d92d20` |

**Type** (Inter, via `next/font/google`; Fresha's geometric sans is unavailable, so Inter for body and Plus Jakarta Sans for headings).

| Token | Size / line | Weight | Used for |
|---|---|---|---|
| display | 28 / 34 | 700 | Screen titles ("Select date and time"), confirmed date |
| title | 22 / 28 | 700 | Salon name on home |
| section | 17 / 22 | 600 | "Select a date", "Pick a time", "Payment method" |
| body | 15 / 20 | 500 | Row labels, slot times, service names |
| body-regular | 15 / 20 | 400 | Descriptions |
| caption | 13 / 18 | 400 | Durations, helper text, muted lines |
| micro | 11 / 14 | 500 | Date tile weekday/month |
| date-num | 22 / 26 | 700 | Date tile number |

**Spacing:** base unit 4. Screen side margin 20 (measured 20.5–20.8). Card internal padding 16. Gap between stacked cards 12 (slot rows: 52 tall + 12 gap). Section heading → content 12. Section → section 32.

**Radii:** card 12, slot row 12, date tile 12, input 8 (Rover measured 4; rounded up to match card language), chip 999, button 999, icon circle 999, sheet 20 (top corners).

**Shadows:** none on cards (1px border instead). Bottom sheet: `0 -8px 24px rgba(0,0,0,.12)`. Rover's round header buttons use `0 1px 4px rgba(0,0,0,.12)`.

## 4. Components

| Component | Spec |
|---|---|
| **TopBar** | Height 56 below safe area. Left: back icon button 44×44 (icon 22, `ArrowLeft`). Right: close 44×44 (`X`). Optional centered title 15/500 (form screens, Rover style). Transparent on `surface-alt`. Not sticky on flow screens (scrolls away); sticky on `/dogs/new` with white bg. |
| **ScreenTitle** | display token, margin 8 top, 24 bottom, side 20. |
| **Button primary** | Height 48, padding x 24, radius 999, bg primary, text on-primary 15/600, optional trailing `ArrowRight` 16. Pressed: opacity .85. Disabled: bg `#d4d4d4`, text white. Full-width variant for home/dog form. |
| **Button secondary** | Height 40, padding x 16, radius 999, border 1px border, bg surface, text 13/600. Used for "Add", "Edit", "Get directions", "Book again". |
| **IconButton outline** | 40×40 → spec 44×40, radius 999, border 1px border, bg surface. Calendar button on date screen (measured 52×36 at right edge; built 48×40). |
| **StickyFooter** | Fixed to bottom of 390 frame. bg surface, border-top 1px border, padding 16 20, bottom `max(16px, env(safe-area-inset-bottom))`. Left: total 17/700 + caption line ("2 services · 1 hr 30 mins"). Right: primary button (measured 130×48). |
| **Chip (filter)** | Height 32, padding x 14, radius 999, 13/500. Default: bg surface, border 1px border. Selected: bg primary, text on-primary, no border. Horizontal scroll row, gap 8, side padding 20, trailing list icon button 32×32. |
| **ServiceCard** | bg surface, border 1px border, radius 12, padding 16. Name 15/600; caption duration (+ "for {size} dogs"); description 13/400 muted, 2 lines clamped, margin 8; price 15/600 margin 16; add button 32×32 circle bottom-right, border 1px border, `Plus` 16. Selected: border 2px primary, add button becomes filled primary with `Check`. Gap between cards 12. |
| **DateTile** | 64×88, radius 12, centered column: weekday micro, number date-num, month micro. Default: bg surface. Selected: bg primary, all text on-primary. Unavailable: bg surface, text disabled, not tappable. Strip: horizontal scroll, gap 8, side padding 20, snaps. |
| **SlotRow** | Height 52, full width (350), radius 12, bg surface, border 1px border, text body 15/500 left, padding x 16. Selected: border 2px primary (measured 2px). Gap 12. |
| **SectionLabel** | section token, margin 32 top, 12 bottom. |
| **Card** | bg surface, border 1px border, radius 12, padding 16. |
| **ListRowToggle** | Height 72 (avatar rows) or 52 (text rows). Avatar 44 circle; title 15/600; two caption lines muted. Trailing Toggle. Divider 1px border inset 16. |
| **Toggle** | 52×32, radius 999. Off: track `#e5e5e5`, white 28 knob left. On: track primary, knob right with `Check` 14 in primary. Transition 150ms. |
| **RadioCard** | Card with stacked options, each 58 tall: title 15/600, caption muted; trailing 22 radio (outer ring 2px border-strong; selected ring primary with 10 dot). Divider between. |
| **TextField** | Label 15/600 above, gap 8. Input height 48, radius 8, border 1px border-strong, padding x 14, 15/400. Focus: border 2px primary. Error: border danger + caption danger below. Placeholder `#9a9a9a`. |
| **Segmented (big)** | 2 equal boxes, height 56 (measured 58), radius 8, border 1px border-strong, text 15/500 centered, gap 12. Selected: border 2px primary. Pet-type variant 96 tall with icon 28 above label. |
| **ChoiceChip (form)** | Height 40, padding x 16, radius 999, border 1px border-strong, 14/500. Selected: border 2px primary, 600. Wrap, gap 8 row and column. |
| **ActionRow** | Height 56, icon circle 36 bg selected-tint with 18 icon, label 15/500, trailing `ChevronRight` 18 muted. Dividerless inside a Card (padding 8 16). |
| **StatusPill** | Height 32, padding x 12, radius 999, 13/600, leading 16 icon. Confirmed: bg success, text white, `CheckCircle2`. Action required: bg warning-tint, text warning, `AlertCircle`. |
| **BottomSheet** | Fixed within frame, top radius 20, bg surface, padding 20, backdrop `rgba(0,0,0,.4)`. Close × 44 top-right. Focus trapped, Esc closes, backdrop tap closes. Slide-up 200ms ease-out. |
| **Toast (error)** | Top of frame, margin 12, radius 12, bg danger, white 14/500, padding 12 16, trailing ×. Auto-hide 5s. |
| **TabBar** | Floating pill: height 64, margin 12 20, radius 999, bg surface, shadow `0 4px 20px rgba(0,0,0,.08)`. 3 items (Home, Appointments, Dogs), icon 22 + 11/500 label. Active: bg surface-alt pill behind item, text primary; inactive muted. |

## 5. Screen-by-screen

All flow screens: bg surface-alt, side margin 20, content bottom padding 120 so the sticky footer never covers it.

### 0. Salon home `/`
- Hero: 390×240 photo area; the body panel overlaps it by 20 with top radius 20 (Fresha 01) → **placeholder**: bg `#e9e4dc` with a centered `PawPrint` 64 icon at 30% opacity. Floating back-less header: share and heart icon buttons 40 circle white, top-right, 16 from edges. Image counter pill "1/3" bottom-right (12/500, bg rgba(0,0,0,.5), white).
- Body bg surface, padding 20:
  - Name: title token, "Fetch & Fluff Grooming".
  - Caption: "Dog grooming · Bath & spa".
  - Meta row 13: `Star` filled + "4.9 (212)" · `Clock` "Open · closes 6:00 pm" (open in success color).
  - Address chip: full-width, bg surface-alt, radius 12, height 44, `MapPin` 16 + "412 Elm Street, Brooklyn".
  - Section "About" + 15/400 paragraph: "Calm, one-on-one grooming for dogs of every size. Each visit is with one groomer from start to finish, and we use hypoallergenic shampoos as standard."
  - Section "Groomers": 3 avatars 56 (initial placeholders) with names 13.
- Sticky footer: left caption "24 services" muted; right primary "Book now".

### 1. Who's coming in? `/book/dogs`
- TopBar ← ×. Title "Who's coming in?".
- Caption under title (13 muted): "Pick every dog you're booking for."
- Card "Your dogs": ListRowToggle per dog: avatar (initial in circle, bg selected-tint), name 15/600, "{breed}", "{weight} lb · {size label}". Final row "Add a dog" right-aligned 15/500 with `ChevronRight` → `/dogs/new`.
- **States:** `?state=empty` → no dogs: Card with `Dog` icon 40, "No dogs yet" 15/600, caption "Add your dog so your groomer knows who's coming.", secondary button "Add a dog".
- Footer: caption "{n} dog(s) selected"; Continue disabled when 0.

### 1a. Add a dog `/dogs/new`
- Sticky TopBar on white: ‹ (40 circle with shadow), centered "Add a dog", right "Save" text button (15/600; disabled muted until name + size).
- Photo header 390×140, bg `#e7ebee` with a faint `PawPrint` pattern (3 icons at 8% opacity), centered pill button "Add photo" (`Camera` 16, 40 tall, bg white, border border-strong).
- Section header on surface-alt: `PawPrint` 20 + "Dog details" 20/700, caption "Tell your groomer about your dog".
- White card group (radius 12, margin 16, padding 20), fields stacked with 20 gap:
  - Name (TextField)
  - Weight (lb) (TextField, numeric) → derives size: ≤20 Small, 21–50 Medium, 51–90 Large, >90 Giant (shown as caption "Size: Medium").
  - Age row: Years | Months (two TextFields, 50/50, gap 24)
  - Sex: Segmented Male / Female
  - Breed(s) (TextField, helper "If mixed, add 'Mixed' too.")
- Section "Coat & grooming": ChoiceChip groups:
  - Coat type: Short · Double · Curly · Wire · Long & silky
  - Matting right now? Yes · No · Not sure
- Section "Temperament":
  - Okay with other dogs? Yes · No · Not sure
  - Okay with the dryer? Yes · Nervous · Not sure
  - Handling notes (textarea 120 tall, placeholder "Sensitive paws, nervous with nail trims…")
- Section "Health": Rabies vaccine expiry (date input with `Calendar` icon), Vet info (textarea, placeholder "Vet name, clinic and phone").
- **Validation:** Save → if name empty: field error "Add your dog's name". Weight not a number → "Enter weight in pounds". Scroll to first error.

### 2. Select services `/book/services`
- TopBar ← ×. Title "Select services".
- Chip row: Popular · Full groom · Bath & tidy · Add-ons (+ list icon button). Selecting a chip scrolls to that section (sticky chip row once title scrolls off: bg surface-alt, height 56, with title shrunk to centered 15/600 in TopBar — Fresha 03 pattern).
- Section label per category, then ServiceCards. Price and duration are priced per dog size and summed across the selected dogs. One dog: "$85" with caption "1 hr 30 mins · Medium dog". Two or more: "$195" with caption "3 hrs 30 mins · for Biscuit & Juno".
- Footer appears only when ≥1 selected (slide up 200ms): "$170" / "2 services · 2 hrs 15 mins", Continue.
- **States:** `?state=loading` → 3 skeleton cards (bg `#ececec`, pulse).

### 3. Select date and time `/book/time`
- TopBar ← ×. Title "Select date and time".
- Right-aligned outline IconButton `CalendarDays` → month BottomSheet.
- Optional groomer chip row under title: "Any groomer" (selected) · Maya · Theo · Priya.
- SectionLabel "Select a date"; DateTile strip of next 21 days starting today; Mondays closed (disabled).
- SectionLabel "Pick a time"; SlotRows for chosen date (15-min starts 9:00 am–4:45 pm minus booked). Time format "1:45 pm".
- Below list (13): "Can't find a time that works? **Join the waitlist**" (link 13/600 underline).
- **Month sheet:** title "August 2026" with ‹ › 40 buttons; 7-col grid, cell 44, weekday header 11/500 muted; selected day: 36 circle primary with white text; today: 600 weight; disabled days muted. Tapping a day closes sheet and selects it.
- **States:** `?state=empty` → date with no slots: Card with `CalendarX` 32 + "Fully booked on Wed 19 Aug" + secondary "Join the waitlist" + link "See next available: Thu 20 Aug".
- Footer (when slot selected): total + "{n} services · {duration}", Continue.

### 4. Review and confirm `/book/review`
- TopBar ← ×. Title "Review and confirm".
- **Summary Card:** salon row: 48 rounded-8 placeholder thumb + name 15/600 + "★ 4.9 · 412 Elm Street" caption. Divider. `Calendar` 16 + "Wednesday, 19 August"; `Clock` 16 + "1:45 – 3:15 pm (1 hr 30 mins)". Divider. Line items: per dog a 13/600 dog name header, then service rows "Full groom" left, "$85" right, caption "1 hr 30 mins with Maya". Divider. "Total" 15/700 left, amount right.
- **First visit** Card row: "First visit with us?" + Toggle (replaces Fresha 11).
- SectionLabel "Notes for your groomer"; Card row: placeholder "Anything we should know?" muted + secondary "Add" → inline textarea (keeps text, button becomes "Edit").
- SectionLabel "Payment"; RadioCard: "Pay now" / "Card charged today" · "Pay at the salon" / "No deposit needed".
- Policy Card: "Cancellation policy" 15/600 + 13 muted "Free to cancel up to 24 hours before. Later cancellations are charged 50% of the booking, and no-shows are charged in full."
- If Pay now: SectionLabel "Payment method"; Card with TextFields Name on card, Card number (trailing `CreditCard` icon), Expiry (MM / YY) | Security code (2 col, gap 12); caption row "Pay securely with" + 4 generic card-brand placeholders (36×24 radius 4 bg surface-alt). After a valid card: collapsed row card-chip + "Card · •••• 4242" + secondary "Edit".
- Footer: total / "Pay now in full" or "Pay at the salon"; button "Pay now" or "Book".
- **States:** `?state=error` → top Toast "We couldn't process your card. Try another one." with card fields kept and focused. Submitting with card number `4000 0000 0000 0002` also triggers it.

### 5. Booking status `/book/confirmed`
- No hero photo; TopBar ← on surface-alt (back goes to `/appointments`).
- StatusPill "Confirmed". Margin 16 below.
- Date heading display token, two lines: "Wed, 19 Aug 2026" / "at 1:45 pm". Caption "1 hr 30 mins · with Maya".
- `?state=pending` → StatusPill "Action required" + warning Card: "Fill in your dog's intake form before the visit." + link "Complete now →".
- Actions Card (ActionRows): Add to calendar (`CalendarPlus`), Get directions (`Navigation`), Message the salon (`MessageCircle`), Salon details (`Store`).
- SectionLabel "Overview"; Card with line items, total, "Paid with Visa •••• 4242 · Tue, 12 Aug at 8:01 am" (or "Pay at the salon").
- SectionLabel "Before you come"; Card: `ClipboardList` "Intake form" / caption warning "Complete before 19 Aug" + `ChevronRight`.
- SectionLabel "Changes"; Card: policy text 13 muted + ActionRows without icon circles: "Reschedule" (`CalendarClock`), "Cancel appointment" (`CalendarX`, danger text).
- SectionLabel "Getting there"; Card: map placeholder 350×160 radius 8 (bg `#e9eef0`, grid lines, centered `MapPin` 28 in primary circle 44) + 13 text "Street parking on Elm. Ring the bell by the blue door." + address with "Get directions" link.
- Caption centered muted: "Booking ref: FF-3K82Q".
- Footer: full-width primary "Done".

### 6. Appointments `/appointments`
- Large title "Appointments" (display), right avatar initials 32 circle.
- Chip row: Upcoming (count badge) · Past.
- Upcoming card: header band 350×96 placeholder bg `#e9e4dc` with `PawPrint`, overlaid caption "In 7 days" 12/500 white on dark gradient + salon name 17/600 white. Body padding 16: "Wed, 19 Aug at 1:45 pm" 15/500, caption "1 hr 30 mins · $85 · Full groom for Biscuit", row of secondary "Get directions" + outline icon button `CalendarPlus`.
- Past section (Past chip): compact rows: 56 thumb, dog name(s) 15/600, "Tue, 3 Jun · Bath & tidy", secondary "Book again" (prefills dogs + services, goes to step 2).
- **States:** `?state=empty` → Card centered: `CalendarDays` 40, "No appointments yet" 17/600, caption "Your upcoming and past visits will show here.", secondary "Book a groom".
- TabBar floating.

## 6. Interactions

- Route changes: no custom animation (browser navigation). Back buttons use `router.back()` with fallback route.
- Bottom sheet: slide up 200ms ease-out, backdrop fade 150ms.
- Footer appear: translateY 100% → 0, 200ms.
- Selection feedback: border width change only (no animation), 100ms color transition.
- Date strip scrolls selected tile into view (`scrollIntoView({inline:'center'})`).
- Toast: slide down 200ms, auto-hide 5s.
- Inputs: numeric fields use `inputMode="numeric"`; card number formats in groups of 4; expiry auto-inserts " / ".
- Validation runs on submit, then live per field after the first submit.
- Booking state (dogs, services, groomer, date, slot, notes, payment) lives in a React context, saved to `localStorage` in try/catch so a refresh keeps progress. Opening a later step with missing state redirects to the first incomplete step.

## 7. Assets

| Ref area | Replacement |
|---|---|
| Fresha venue photos (01, 21, 22, activity cards) | Warm neutral placeholder `#e9e4dc` + `PawPrint` icon |
| Fresha logo, wordmark, violet brand | None; neutral tokens |
| Rover pet photo (Tilda) | Initials avatar on selected-tint |
| Rover paw photo header | `#e7ebee` + low-opacity `PawPrint` icons |
| Apple Maps tile (detail 04–05) | Styled placeholder: grid lines + pin |
| Card brand logos | 4 neutral rounded rects |
| Fresha success gradient (20) | Not used |
| Rover chat FAB, insurance promo | Not used |

## 8. Data model

```ts
type DogSize = 'small' | 'medium' | 'large' | 'giant';
interface Dog { id: string; name: string; breed: string; weightLb: number; size: DogSize;
  ageYears?: number; ageMonths?: number; sex?: 'male' | 'female'; coat?: string;
  matting?: string; okWithDogs?: string; okWithDryer?: string; handlingNotes?: string;
  rabiesExpiry?: string; vetInfo?: string; }
interface Service { id: string; categoryId: string; name: string; description: string;
  durationMin: Record<DogSize, number>; price: Record<DogSize, number>; }
interface Category { id: string; name: string; }
interface Groomer { id: string; name: string; }
interface Appointment { id: string; ref: string; dogIds: string[]; serviceIds: string[];
  groomerId: string; start: string; durationMin: number; total: number;
  payment: 'now' | 'in_salon'; status: 'confirmed' | 'action_required' | 'past'; notes?: string; }
```

Mock data (`src/lib/data.ts`):
- Dogs: Biscuit (Cavapoo, 22 lb, medium), Juno (Golden Retriever, 68 lb, large).
- Categories: Popular, Full groom, Bath & tidy, Add-ons.
- Services: Full groom ($65/$85/$110/$140; 75/90/120/150 min), Puppy intro groom, Bath & brush, Bath & tidy (face, feet, sanitary), Deshedding treatment, Hand scissoring, Nail trim ($18 flat, 15 min), Teeth brushing ($12, 10 min), Blueberry facial ($10, 10 min), Paw balm ($8, 5 min). Popular = Full groom, Bath & brush, Nail trim.
- Groomers: Maya, Theo, Priya.
- Availability: deterministic from date (closed Mondays; some slots booked by a seeded hash; one date 3 days out fully booked for the empty state).
- Appointments: one upcoming (Biscuit, Full groom, 7 days out, confirmed), two past.

## 9. Build notes

- Next.js App Router, Tailwind 4 (`@theme inline`), `lucide-react`, `clsx`. No backend.
- Routes: `/`, `/book/dogs`, `/book/services`, `/book/time`, `/book/review`, `/book/confirmed`, `/dogs/new`, `/appointments`.
- `src/components/ui/*` one file per component in §4; `src/lib/{types,data,booking-context,format}.ts`.
- State viewing: `?state=empty|loading|error|pending` as listed in §5.
- Fixed footers, sheets and toasts are positioned inside the 390 frame (`fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[390px]`).
