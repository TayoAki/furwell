# Baking: what we need to add for the bakery layer

Status: **built** (December 2026), except where section 0 says otherwise. This doc covers what the bakery apps you listed actually offer, what home and small bakeries need, what Furwell already has that carries over, and what we'd build, in order.

## 0. What's built

| Phase | Status | Where |
|---|---|---|
| 1. Industry entry, starter menu, custom cake quotes | Built | `packages/core/src/industries.ts` (baking), quote form wording |
| 2. Menu shop: options, blocked combos, cart, pickup/delivery times with cutoffs and caps, daily limits, ready texts | Built | `/b/[slug]` shop, `services/bakery.ts` (priceCart, placeOrder, orderStep) |
| 3. Recipe costing, sub-recipes, suggested price, AI recipe import | Built | Recipes & costs page, `core/baking.ts` |
| 4. Bake list, order tickets, shopping list, ingredient stock | Built | Orders & bake list page |
| 5. Labels, state presets (FL, MD, MN, OR, AL), sales cap alerts at 80/100% | Built | Pickup times & labels, Labels page. Other states enter their own statement |
| 6. Drops, per-customer caps, waitlist, "text me when orders open", countdown, service fee | Built | Drops page; alert list is clients tagged `drop_alerts` |
| 7. Venmo/Zelle/Cash App/PayPal, tips, iCal feed, expenses and profit | Built | Orders (mark paid), Money page |
| 8. Weekly / every-other-week pickups | Built | Weekly pickups page; orders made 8 days ahead |
| 9. Sales tax | **Partly**: default rate plus rates by ZIP prefix, not Stripe Tax | Pickup times & labels |
| Later | Not built: wholesale, standing orders, counter POS, shipping | |

**Bakers plan: $29/month**, offered only to bakeries (and the plan a bakery falls back to when its trial ends). 150 texts and 75 AI messages a month, 2 team members, 1 location, AI receptionist, own domain, automations, campaigns and bring-your-own AI key. No business phone number. Card payments carry a 0.5% markup to cover Connect, so the plan stays above the 70% margin floor (checked in `test/plans.test.ts`). Growth and Pro stay available to bakeries.

Prices and features below come from each company's own pages or app store listings, or from comparison articles, as of late 2026. Some comparisons were written by competitors (Homegrown, Batch52), so treat their numbers as a starting point and check each vendor's pricing page before quoting them.

---

## 1. The market in one paragraph

Home bakers sell in three different ways, and most tools only handle one of them:

1. **Custom orders.** A customer describes a cake, the baker quotes, takes a deposit, and bakes for a date. Bakesy, MyCustomBakes, CakeBoss and BakeSmart are built for this.
2. **Drops / bake days.** The baker posts a menu with limited quantities, orders open and close at set times, and everyone picks up in a window. Hotplate built its business on this.
3. **An always-open shop.** A menu that's always orderable, with pickup times, local delivery and sales tax. Homegrown, Batch52 and Square Online do this.

Under all three sits **costing**: what a recipe really costs and what to charge. CakeCost and CakeBoss built their products around it, and a whole category of small apps does nothing else.

Furwell can cover all three selling modes plus costing in one product. No one in this list does that today.

---

## 2. The apps, one by one

| App | Core offer | Price | Strengths | Gaps we can win on |
|---|---|---|---|---|
| **CakeCost** | Recipe cost and price calculator for bakers and cake decorators. It works out a price from ingredients, expenses and the baker's time at the margin they choose. | Free app; Premium about $8.99/mo, or $99.99 one-time (US App Store). | Ingredient prices carry across recipes. Simple. | Costing only: no orders, no shop, no payments. Reviewers want recipe photo import, default labor and overhead rates, and pricing by weight. |
| **Bakesy** | Phone-first app for running a home bakery: storefront, order request forms, branded invoices, availability, receipts, reviews, QR code, custom domain, in-app chat. Premium adds tips, instant checkout, revenue dashboard, inventory, automated reminders, calendar sync and discount codes. | Standard $9.99/mo, Premium $17.99/mo, 30-day trial, no commission. Optional card payments at 3.9% + $0.30. | Purpose-built for custom orders. The daily order limit blocks a date once it's full. 4.9 stars from about 5.5K App Store ratings. | Card rate is a full point above the usual 2.9%. Customers can't pay up front except on Premium. Quotes are shallow. Delivery happens outside the app. Deposits aren't described in the comparison we found (the "Deposit Paid" button you mentioned is a manual mark). Seller side is phone-only. |
| **CakeBoss** | Costing, orders, scheduling and invoices for cake decorators and small shops: recipe and labor costing, branded quotes and invoices, shopping list, calendar export, terms attached to invoices, referral tracking. | $149 first year, then about $20/yr (Paytronix); otherwise listed as a one-time $149. | Costing "down to the penny," a well-liked shopping list, good reports. | One reviewer pays for separate software for billing and contracts and uses CakeBoss only for costing. PayPal is the only payment integration. No online storefront or checkout. |
| **BakeSmart** | Software for retail and wholesale bakeries: orders, production, inventory, nutrition, costing. Its custom cake module prices by size, tiers and add-ons and blocks flavor-filling-icing combinations the bakery doesn't offer. Deposits through its POS, rental tracking, production planned from past sales or par levels. | Not public; reviewers call the subscription high for small shops. | The deepest custom cake builder. Wholesale. | Too heavy and expensive for home bakers. Support complaints in reviews. |
| **BakeOnyx** | Order management, recipe scaling, a wholesale portal and AI-generated storefronts (one review listing; no official pricing found). | Unknown. | AI storefront and scaling. | Not enough public detail to judge. Revisit before launch. |
| **Batch52** | Browser-based shop for home bakers and cottage food makers. Standard includes a shop site, card checkout, order and payment tracking, a subdomain and a QR code. Pro adds Batch Days with pre-orders, custom pages, email announcements, 50 trackable QR codes, ratings and reviews. Carts can be sent as quote requests. | Standard $0, Pro $17/mo, no commission or platform fee. Still in beta. | Free entry tier with card checkout. Free costing and cake-pricing calculators that bring in search traffic. | Beta service. Thin on custom quotes, production lists, labels and automation. |
| **Homegrown** | An always-open pre-order shop: pickup windows, one shareable link, delivery planning (radius, fees, minimums, daily caps), messages, a market QR code, AI writing tools, and sales tax collection in all 50 states. | $10/mo yearly or $12.50/mo monthly, no commission, 2.9% + $0.30 cards. | Sales tax and delivery are built in. Flat price. | By its own admission it has no timed drops, no per-release caps, no subscriptions, no discount codes, no SMS campaigns and no custom quoting with deposit schedules. |
| **Hotplate** | Timed drops for pop-up chefs and bakers: open/close times, inventory caps per product, per customer or per pickup time, a waitlist when sold out, prep lists and order tickets, a text to subscribers when a drop opens, pickup reminders, an inbox and discount codes. | No subscription. The customer pays 5% + $0.55 per order by default (the baker can absorb it), and the baker pays 2.9% + $0.30. | The best drop experience. 5,000+ chefs. Its texts and countdowns create demand. | Closed between drops. No custom quoting, no sales tax filing, no delivery routing. Fees grow with volume. |
| **Square (free plan)** | A general online store and POS: free plan with pickup, local delivery and shipping. Pickup settings cover prep time, how far ahead people can order and how many pickups overlap. | $0/mo. Online cards run 2.9% + 30¢ on the Online Store free plan; Square's ordering-profile page lists 3.3% + 30¢ on Square Free. In person 2.6% + 15¢. | Free; strong in-person POS for markets. | Not built for bakers: no quotes, deposits, recipe costing, labels or cottage food rules. |

Others that came up and are worth knowing:
- **MyCustomBakes** ($10/mo): the best quote workflow for custom orders according to The Food Corridor's review, with presales, order chat and adjustable deposits.
- **Bakeshop** (bake.shop): pickup and delivery windows with per-slot limits.
- **Simply Bread**: bake days, plus a slider for who pays the fees.
- **Shopify standing-order apps**: weekly pickup or delivery orders with a cutoff and a daily list.

### What bakers say they need most

From The Food Corridor's review of cottage food software and the comparisons above:
1. **One place for orders**, instead of DMs, texts, email and spreadsheets.
2. **Payments collected automatically**, with reminders, so they never chase money.
3. **Quotes customers approve**, for custom work.
4. **Availability customers can see**, so nothing gets overbooked: daily limits and slot limits.
5. **A professional checkout** that's easy for the customer.
6. **A platform that will still be here.** Castiron shutting down is the cautionary tale.

### The rules: cottage food laws

These rules shape the product, because most home bakers sell under their state's cottage food law:
- **Labels:** product name, business name and address (or registration number), ingredients in order of weight, and the major allergens.
  - Many states require a set statement in at least 10-point type, such as "Made in a cottage food operation that is not subject to Florida's food safety regulations."
  - Minnesota requires the date it was made.
  - California spells out how allergens must be declared.
- **Sales caps vary widely:** Maryland $25,000, Oregon $51,200 (2025), Minnesota $78,000, Florida $250,000, and Alabama has removed its cap.
- **Direct to the consumer:** typically no wholesale or reselling, and often no sales outside the state.
  - Florida and Maryland both forbid out-of-state sales.
  - Maryland does allow sales to a retail food store.
- **Some states require training or registration** (Minnesota, for example).

---

## 3. What Furwell already has that carries over

A lot of this is already built for other trades:

| Bakery need | Already in Furwell | Notes |
|---|---|---|
| Custom cake quotes with options, approval, e-signature, deposit | **Quotes** (balloons): 1–3 options, `/q/<token>`, agreement signing, deposit, follow-ups, expiry | Needs a cake builder in front of it (see §4.1) |
| Inquiry form with inspiration photos | **Quote request form** with photo uploads, lead and fast auto-reply | Add cake-specific questions (servings, flavors, inscription, allergies) |
| Daily order limit, notice days, closed dates | **Jobs per day**, lead days, blackout dates, locked against overbooking | Bakesy's "daily limit" feature, already done |
| Non-refundable deposit, balance charged before the date | **Event payments**: card on file or a pay link N days out | |
| Shopping list | **Materials per catalog item → shopping list with order-by dates** | Becomes ingredients × recipes (§4.4) |
| Website, reviews, gallery, custom domain, QR | **Site builder**, reviews, gallery, own domain, marketplace | Add menu/shop sections |
| Card checkout at pass-through Stripe rates | Destination charges at cost (2.9% + 0.25% + 30¢, no markup by default) | Undercuts Bakesy's 3.9% |
| Cash, check, Venmo-style "mark paid" | Checkout methods: cash, check, other, gift card, terminal | Add Venmo/Zelle/Cash App labels |
| In-person sales at markets | **Stripe Terminal** readers | |
| Promo codes, gift cards, memberships | Promos, gift cards, membership plans | Hotplate includes discounts; Bakesy keeps them on Premium |
| Texts, reminders, two-way inbox, AI receptionist, missed-call text-back | All built | Hotplate and Bakesy have only parts of this |
| Sales tax on retail | `taxPct` setting in checkout | Flat rate only; no address-based rates or filing (Homegrown has 50-state collection) |
| QuickBooks, reports, payroll exports | Built | |
| Delivery fee by distance, maximum distance, crew run | **Rentals**: delivery pricing + Deliveries page | Reuse for local cake and order delivery |
| Weekly recurring orders | **Route plans** (weekly/biweekly visits, auto-billing) | Reuse for a "weekly bread share" pickup subscription |

---

## 4. What we need to add

### 4.1 Cake builder: custom orders with set options (BakeSmart's "cake matrix")
- **Builder:** size/shape → servings → tiers → flavor → filling → frosting → decorations/add-ons, each with its own price.
- **Combination rules:** the baker blocks combinations they don't make ("no ganache filling with lemon cake").
- **Price:** the builder shows a starting price. Simple orders can be booked directly; anything custom becomes a **quote request** with the builder answers attached.
- **Order details:** inscription text, colors, design photos, allergies, servings needed, pickup or delivery, date and time.
- **Engine:** the existing event/quote engine. A "job" becomes an order due on a date in a pickup or delivery window, instead of an install.

### 4.2 Menu shop: always open, with pickup windows (Homegrown, Batch52, Square)
- **Cart:** a menu of products with variants ("Half dozen / Dozen", "Chocolate chip / Snickerdoodle") and a multi-item cart.
- **Pickup windows:** set by day and location ("Sat 9–11 at the porch", "Farmers market booth").
- **Limits and lead time:** an order cutoff (for example, 24 hours before the window), and a cap per window and per day.
- **Delivery:** radius, fee by distance, order minimum and a daily cap. The rental delivery pricing carries over.
- **Status texts:** "ready for pickup", plus porch-pickup instructions.

### 4.3 Drops / bake days (Hotplate, Batch52 Pro, Simply Bread)
- **A drop:** menu, quantity per item, opens at, closes at, pickup windows.
- **Limits:** sold-out handling, a cap per customer, and a waitlist that gets offered spots from cancellations. Our grooming waitlist does this already.
- **Subscribers:** a "Get a text when orders open" list, sent when the drop opens (SMS is metered on our plans), with a countdown on the site.
- **Option:** the baker can choose who pays fees, adding a small service fee to the customer's order (Hotplate and Simply Bread do this).

### 4.4 Recipe costing and pricing (CakeCost, CakeBoss)
- **Ingredients:** purchase size and price (for example, a 25 lb bag at $18.99), unit conversions (g, kg, oz, lb, cup, tbsp, tsp, each), cost per unit, and allergens.
- **Recipes:**
  - Ingredient quantities, yield (servings, pieces or weight), and labor minutes.
  - Packaging, and a share of overhead.
  - Sub-recipes, such as a frosting used in several cakes.
- **Prices:** cost per item → suggested price at a target margin, using the formula batch52 shows: (materials + labor + overhead) ÷ (1 − margin).
  - The product page shows margin against the current price.
  - When an ingredient price changes, every recipe using it updates.
- **AI:** read a pasted recipe or a photo of a recipe card. CakeCost reviewers asked for exactly this, and we already have AI and uploads.

### 4.5 Production and prep (Hotplate prep lists, Microbakery)
- **Bake list:** per day, units of each product across every order, scaled to the ingredients to measure out.
- **Order tickets:** printable, with name, items, inscription and allergies.
- **Shopping list:** replaces the balloon supplies list, using ingredients × recipes for orders in a date range minus stock on hand.
- **Ingredient stock:** optional, with a low-stock alert.

### 4.6 Labels and cottage food compliance
- **State presets:** the label statement text, the sales cap, whether shipping or out-of-state sales are allowed, whether wholesale is allowed, and whether the date made is required.
  - Start with the 10 largest states plus the four researched here: MD, OR, MN, FL.
- **Label printing (PDF):** product name, business name and address or registration number, ingredients in order of weight (from the recipe), allergens (from the ingredients), net weight, date made, and the state statement.
- **Sales cap tracker:** sales this year against the cap, with an alert at 80% and 100%. Shopify-type tools don't track this natively, per The Food Corridor.
- **Guardrails:** when the state preset says no, shipping and wholesale are off by default, with a short explanation.
- **Not legal advice:** presets are starting points the baker confirms. Each one links to the state's own page.

### 4.7 Payments and money details
- **Offline payment labels:** Venmo, Zelle, Cash App and PayPal as named "marked paid" methods. Bakesy supports all of these.
- **Tips at checkout:** Bakesy keeps tips on Premium.
- **Sales tax by pickup or delivery address:** Homegrown collects tax in all 50 states. For us this is Stripe Tax, or start with tax rates by ZIP.
- **Expenses and profit:** log ingredient purchases and see profit per order and per month. Bakesy lists finances among its features, and CakeBoss reviewers praise its reports.
- **Calendar sync:** an iCal feed of orders (Bakesy Premium and CakeBoss both have this).

### 4.8 Weekly subscriptions (bread shares, cookie of the month)
- Reuse route plans as **pickup plans**: weekly or biweekly, at a chosen pickup window, charged automatically, with pause and skip.
- Homegrown lists subscriptions and CSA boxes as "on the roadmap, not live." Shopify standing-order apps show the demand.

### 4.9 Licensed bakeries, later (BakeSmart's ground)
- **Wholesale accounts:** price lists, standing orders, net-terms invoices, delivery routes.
- **Counter POS:** for storefront bakeries.
- Not for cottage bakers, who usually can't sell wholesale. This is phase 2, for licensed kitchens.

---

## 5. Industry entry (packages/core)

- `baking` industry with two kinds:
  - **Home bakery:** cottage food, with custom, menu and drop selling.
  - **Bakery shop:** licensed; adds wholesale later.
- **Terms:** baker; order; "Your order is ready" as the done text.
- **Starter catalog:**
  - **Cakes:** 6", 8" and two-tier, priced by servings.
  - **Cupcakes:** half dozen and dozen.
  - **Cookies:** dozen.
  - **Cookie box.**
  - **Sourdough loaf.**
  - **Add-ons:** inscription, fresh flowers, gluten-free swap.
- **Request-a-quote fields:** occasion, servings, flavors, design photos, inscription, allergies, pickup or delivery.
- **Website copy:** "Order ahead" and "Custom cakes" calls to action.
- **AI rules:** never claim "allergen-free", "nut-free kitchen", "organic" or "gluten-free" unless the product data says so; never promise shipping across state lines.

---

## 6. Build order

| Phase | What ships | Reuses | Rough size |
|---|---|---|---|
| 1 | Baking industry entry, starter catalog, site copy; custom cake quotes with cake-specific request fields; pickup or delivery window on the order | Quotes, request form, jobs per day, deposits/balance, delivery pricing | 2–3 days |
| 2 | Menu shop: products with variants, cart, pickup windows with per-window/day caps and cutoff, delivery, ready-for-pickup texts | Event booking, rental delivery, checkout, promos, gift cards | 4–5 days |
| 3 | Recipe costing: ingredients, units, recipes with sub-recipes, labor/overhead/packaging, suggested price at margin, margin on each product, AI recipe import | AI, uploads, catalog | 4 days |
| 4 | Bake list + order tickets + shopping list from recipes, optional ingredient stock | Materials list on Jobs | 2 days |
| 5 | Labels (PDF) with allergens from ingredients; state presets; sales cap tracker; shipping/wholesale guardrails | Recipes (phase 3) | 3 days |
| 6 | Drops: open/close times, per-item and per-customer caps, sold-out waitlist, "text me when it opens" list, countdown, optional customer service fee | Waitlist, SMS, usage metering | 3–4 days |
| 7 | Venmo/Zelle/Cash App labels, tips, iCal feed, expenses and profit per order | Checkout, reports | 2 days |
| 8 | Pickup subscriptions (bread share) | Route plans, auto-billing | 2 days |
| 9 | Sales tax by address (Stripe Tax) | Checkout | 2–3 days |
| Later | Wholesale accounts, standing orders, counter POS for licensed bakeries | Invoices, Terminal | 1–2 weeks |

Phases 1–2 make Furwell a better Bakesy for custom-order bakers (about a week). Phases 3–5 match CakeBoss and CakeCost on costing and add what none of them have, labels and cottage food compliance (about 2 weeks). Phase 6 covers Hotplate's market.

---

## 7. Pricing: the real risk

Bakers are used to cheap tools: Batch52 is free, Bakesy is $9.99–$17.99, Homegrown $10–$12.50, MyCustomBakes $10, CakeBoss about $149 once. Our cheapest plan is **$49**. The sale only works if we sell what those tools can't do together: quotes, deposits, texts, an AI front desk, costing, labels and compliance in one place, with card fees at cost.

Options to decide on:
1. **A bakery Starter at $19–29.** Lower text and AI limits, a shared messaging number instead of the business's own, and no AI receptionist.
   - By our earlier cost model (Stripe on the subscription about $1.20 at $29, hosting $2–3, texts at 1.44¢, AI at about 1¢, no $4.30 own-number cost), a $29 plan with 100 texts and 50 AI messages costs about $7–8 (around 75% margin) for a baker who doesn't take cards through us.
   - Taking cards adds Connect's $2 plus about $1 for weekly payouts: about $10–11 total, or a 62–65% margin.
   - That's below our 70% floor at full limits. To keep it, either price it at $35+, or cut the limits and make sure the payment fees pass to the business.
2. **Keep $49/$99/$149**, and lead with the costing, label and compliance features plus the lower card fee.
   - Example: at $2,000/month of card sales, Bakesy's 3.9% + 30¢ against our 3.15% + 30¢ saves the baker about $15/month. That closes part of the gap, not all of it.
3. **A free tier, like Batch52:** shop and card checkout only, with paid upgrades. It brings people in, but costs us hosting and support.

My recommendation is option 1 at about **$29**, sold only to home bakeries (we can check the industry when they subscribe). It should include quotes, the shop, costing and labels, with a small text allowance, and leave the AI front desk and drops to Growth. Decide this before phase 2 ships.

---

## 8. Open questions

- Which states to ship presets for first. Should it be where our first bakers are?
- Whether to offer shipping (non-perishable cookies) for licensed bakeries only.
- Whether drops should come before costing, if early users are pop-up bakers rather than cake decorators.
- Whether to build a free cake pricing calculator page for search traffic, the way Batch52 did.

---

## Sources

- Bakesy: App Store listing (apps.apple.com/app/id1515139393); Homegrown, "Hotplate vs Bakesy" and "Bakesy pricing" (findhomegrown.com)
- Hotplate: hotplate.com, help.hotplate.com, blog.hotplate.com
- CakeCost: App Store listing (apps.apple.com/us/app/cakecost/id1555897547)
- CakeBoss: cakeboss.com, Capterra, SourceForge, Paytronix bakery software guide
- BakeSmart: SourceForge, Capterra, Paytronix; Guideflow "7 best bakery software for 2026"
- BakeOnyx: WifiTalents bakery order management roundup
- Batch52: batch52.com (home, Learn articles, cake pricing calculator)
- Homegrown: findhomegrown.com blog (Homegrown vs Hotplate, cottage food platform comparisons)
- Square: square.com online store plans; squareup.com online ordering and pickup help
- The Food Corridor, "The honest guide to cottage food software" (June 2026)
- Cottage food rules: UF/IFAS (Florida), Minnesota Dept. of Agriculture and UMN Extension, Oregon State Extension (EM 9192), University of Maryland Extension and Maryland Dept. of Health, UC ANR (California labels), Alabama Dept. of Public Health
