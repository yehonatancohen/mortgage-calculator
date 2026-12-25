# תכל'ס משכנתא: Israeli mortgage refinance calculator

A Hebrew RTL site with free mortgage calculators. The money page (`/`) is a refinance calculator that shows a result first and asks for contact details last. Visitors who opt in become exclusive leads for one mortgage advisor. (Phone verification by SMS is built but currently disabled — see "Phone verification" below.)

Stack:
- **Site:** Astro, with static pages and small vanilla-TS islands.
- **Hosting:** Cloudflare Workers with static assets.
- **Database:** Cloudflare D1.

**🌐 Live, free calculator: [תכל'ס משכנתא – tachles-mashkanta.co.il](https://tachles-mashkanta.co.il/)**

## The math of Israeli mortgages / המתמטיקה של משכנתאות בישראל

The pure, tested maths lives in [`lib/mortgage/`](lib/mortgage/) (no I/O, no framework), so it can be read or reused on its own. Rates are **nominal annual, compounded monthly** (monthly rate `i = annual / 12`), which is how Israeli banks quote them.

### שפיצר (annuity / Spitzer)

Equal monthly payments; the interest share falls and the principal share grows over time.

```
payment = P · i / (1 − (1 + i)^−n)          P = principal, n = months
balance after k payments = P · (1+i)^k − payment · ((1+i)^k − 1) / i
```

See [`annuity.ts`](lib/mortgage/annuity.ts) and `spitzerSchedule` in [`schedule.ts`](lib/mortgage/schedule.ts).

### קרן שווה (equal principal)

A fixed principal share of `P / n` each month plus interest on the remaining balance, so the first payment is the highest and payments fall over time. Total interest is lower than שפיצר at the same rate, in exchange for a higher starting payment. See `equalPrincipalSchedule` in [`schedule.ts`](lib/mortgage/schedule.ts).

### ריבית קבועה מול משתנה, צמודה ולא צמודה

- **קבועה (fixed):** the rate is set for the life of the track.
- **משתנה (variable):** the rate resets on a schedule (for example every 5 years, or prime-linked "פריים").
- **צמודה למדד (CPI-linked):** the balance is multiplied by the change in the Consumer Price Index each month, then the rate applies to the linked balance. Real cost = rate + inflation. **The calculator does not model CPI linkage, and the site says so.**
- **לא צמודה (unlinked):** no inflation adjustment; usually a higher nominal rate.

### Solving for the current rate

When a borrower knows the balance, monthly payment and months left but not the rate, [`solveRate.ts`](lib/mortgage/solveRate.ts) solves for it (Newton's method inside a bisection bracket) and returns a reason instead of throwing when the combination is impossible.

### Refinance economics

Savings = old remaining cost − new cost − switching costs − estimated prepayment fee (עמלת פירעון מוקדם, a simplified model of the Banking Order in [`prepaymentFee.ts`](lib/mortgage/prepaymentFee.ts)). Results are shown as a range, rounded down. Full methodology, with every figure and its source: [tachles-mashkanta.co.il/methodology](https://tachles-mashkanta.co.il/methodology/).

---

## Development notes

This repo is the source of the live site above.

## Quick start

```sh
npm install
cp .dev.vars.example .dev.vars                            # local secrets (mock SMS, admin password)
npx wrangler d1 migrations apply mortgage-leads --local   # create the local DB
npm run dev                                               # http://localhost:4321
```

In development, the SMS provider is a mock. The code is logged in the terminal and shown under the code boxes.

| Command | What it does |
|---|---|
| `npm run dev` / `npm run build` / `npm run preview` | Dev server / static build + worker / preview on workerd |
| `npm test` | Unit tests: maths, formatting, data-file schema, scoring, lead validation, OTP tokens |
| `npm run check` | Type check (Astro + TypeScript) |
| `npm run seo-check` | After a build: every page has a query-free canonical, the sitemap is clean, no internal link carries `?b=…&p=…&y=…` |
| `npm run todo-verify` | Lists every data value still marked `TODO_VERIFY` (`-- --md` prints a table) |
| `npm run contrast` | WCAG contrast of every colour token pair, both themes |
| `npm run build:fonts` | Rebuilds the self-hosted Heebo subsets |
| `npm run cf-typegen` | Regenerates Worker binding types after editing `wrangler.jsonc` |

## Where things live

```
src/config/site.ts        [BRAND], [DOMAIN], origin, contact, editorial names, Clarity/GSC/Turnstile slots
src/config/calculator.ts  Refinance defaults and input ranges
src/config/consent.ts     Consent wording (versioned) and "what happens next" copy
config/scoring.ts         Lead scoring thresholds, weights, tiers (server-only)
lib/mortgage/             Pure maths: annuity, rate solver, savings range, prepayment fee,
                          schedules, affordability, purchase tax, formatting, phone
lib/scoring/              Pure lead scoring
lib/data/                 Loads data/*.json into typed inputs
data/*.json               Market numbers and methodology parameters (each with source + lastUpdated)
src/ui/                   View models shared by the static HTML and the browser (no hydration drift)
src/scripts/              Client islands: refinance flow, fields, chips, lead gate, analytics, motion
src/server/               Worker code: OTP, SMS providers, lead intake, notifications, guards, admin auth
src/pages/api/            POST /api/otp/send/, /api/otp/verify/, /api/lead/, /api/alert/
src/pages/lead/[token]    Advisor's private status link (contacted / meeting / closed / not relevant)
src/pages/admin/          Operator review of Tier B leads, outcomes per tier, CSV export (Basic auth)
src/config/calculators.ts The calculator hub registry (groups, related links): add a new calculator here
src/config/questions.ts   Question pages (/questions/…), every figure computed from lib + data
src/content/guides/       Guides (draft: true stays noindex until written)
src/seo/                  JSON-LD builders and the page registry (sitemap, llms.txt, OG images)
migrations/               D1 schema
```

## How a lead flows

1. The visitor sees a result without giving any details. Opting in asks for first name, mobile, timing and an unchecked contact consent (plus a separate optional marketing consent), then submits directly.
2. `POST /api/lead/`:
   - Validates the payload.
   - Recomputes every number on the server, so client figures are never trusted, and scores the lead.
   - Stores it with inputs, results, score breakdown, UTM and entry page.
3. Routing:
   - **Tier A:** delivered to the single advisor, with email plus a signed webhook and a private status link.
   - **Tier B:** held for `/admin`, and the operator is emailed.
   - **Tier C:** nurture list.
   - A repeat phone within 30 days is marked as a duplicate and not redelivered.
4. The visitor never sees the score or tier.

Rate alerts (`/api/alert/`) collect only an email or WhatsApp number, from visitors below the threshold.

### Phone verification (currently disabled)

The lead form used to gate submission behind an SMS one-time code (`/api/otp/send/` → `/api/otp/verify/` → a signed 30-minute token that `/api/lead/` required). That's disabled for now since no SMS provider is configured — leads are stored with `phone_verified = 0` and delivered/held the same as before. All the OTP code and endpoints are still in place; to turn it back on:
1. Configure an SMS provider (`SMS_PROVIDER=http`, `SMS_HTTP_URL`, `SMS_HTTP_AUTH`, `SMS_SENDER` — see `src/server/sms.ts`).
2. In `src/scripts/leadgate.ts`, restore the `sendCode()` + `showStage(root, 'otp')` call in the main form's submit handler (in place of `submitLead()`), so the form goes through the OTP stage before submitting.
3. In `src/pages/api/lead.ts`, restore the hard `if (!verified) return json({ ok: false, error: 'not_verified' }, 401)` check.
4. Set `requireVerifiedPhone: true` back in `config/scoring.ts`.

## Testing on production (test mode)

To check that leads really arrive without polluting the numbers, open `/admin/test-mode/` (same Basic auth as `/admin/`) and press **הפעלה בדפדפן הזה**. That browser now carries a signed, HttpOnly cookie, and a red "מצב בדיקה" bar shows at the top of every page. While it's on:

- `/api/t` drops the visit on the server, so nothing reaches `tachles-analytics`. This doesn't depend on the page's JS; a forged or missing cookie simply gets counted.
- `/api/lead` runs the real pipeline (validation, recompute, scoring, tier routing, email) but stores the lead with `is_test = 1`. The advisor's email goes to `ADMIN_EMAIL` instead, marked `[בדיקה]`, and the webhook is skipped.
- The browser skips GA4 and Clarity. These are third-party tools, so the server can't filter them. That's why the red bar is there: no bar, no test.
- Test leads are left out of `/admin/`, the CSV export and every tachles-admin query and snapshot.

`/admin/test-mode/` lists recent test leads with their delivery log. For each lead it also counts the rows `tachles-analytics` holds for its session, which should be 0. Operator pages (`/admin/`, `/lead/<token>/`) are never tracked, whether test mode is on or off. The cookie is per browser, so turn it on again on your phone or in a private window. Requires migration `0004_test_leads.sql`.

## Going live checklist

1. **Brand:** set `SITE` in `src/config/site.ts` (brand, domain, `url`, contact, legal name, editorial names).
2. **D1:**
   - Run `npx wrangler d1 create mortgage-leads` and put the id in `wrangler.jsonc`.
   - Run `npx wrangler d1 migrations apply mortgage-leads --remote`.
3. **Secrets:** add each with `npx wrangler secret put <NAME>`:
   - `OTP_SECRET`, `ADMIN_PASSWORD`, `ADMIN_EMAIL`
   - `ADVISOR_NAME`, `ADVISOR_EMAIL`, `ADVISOR_WEBHOOK_URL`, `WEBHOOK_SECRET`
   - `RESEND_API_KEY`, `EMAIL_FROM`
   - `TURNSTILE_SECRET`, `PUBLIC_ORIGIN`
4. **SMS:**
   - Set `SMS_PROVIDER=http` with `SMS_HTTP_URL`, `SMS_HTTP_AUTH` and `SMS_SENDER`.
   - Or implement `SmsProvider` in `src/server/sms.ts` for your Israeli provider.
   - Never set `EXPOSE_DEV_OTP` in production.
5. **Turnstile:** put the public site key in `INTEGRATIONS.turnstileSiteKey`.
6. **Analytics:** put the Clarity id and the Search Console token in `INTEGRATIONS`. Funnel events are pushed to `window.dataLayer`:
   - `step1_complete`, `result_view`
   - `question_taken`, `question_fixed`, `question_goal`, `question_skipped`
   - `lead_gate_view`, `otp_sent`, `otp_verified`, `lead_submitted`
   - `rate_alert_view`, `rate_alert_submitted`, `calculator_used`
   - Every event carries `entry_page`.
7. **Data:** market values are verified (see [Market data and sources](#market-data-and-sources)). Refresh `rates.json` monthly.
8. **Legal:** have a lawyer review `/privacy/` and `/terms/`, then remove `draft` and `noindex`. Fill in the accessibility coordinator in `/accessibility/`.
9. **Content:** the guides (`src/content/guides/*.md`) and bank pages are written. Have them reviewed, fill in the reviewer in `SITE.editorial`, then set `draft: false`. Drafts are noindex and kept out of the sitemap and `llms.txt`.
10. **Deploy:** `npm run build && npx wrangler deploy`.

## Market data and sources

All 22 market values in `data/*.json` were verified on 2026-09-26; `npm run todo-verify` prints 0. Each value carries its exact source URL and a note on how it was derived.

| File | What | Source | Refresh |
|---|---|---|---|
| `rates.json` | Average rates on new loans by track | Bank of Israel monthly report on housing loans (`boi_files/Pikuah/dyYYMMDD.xlsx`, tables 877-1 and 877-2) | Monthly, about two weeks after month end. The guides (`src/content/guides/`) quote these rates with the month; update them too. |
| `rates.json` | `fixedRateByOriginBucket` | BOI series `BNK_99034_LR_BIR_MRTG_467` (edge.boi.gov.il SDMX API) and `mashfix.xls` for loans before 2013 | Only `since2023` moves |
| `purchase-tax.json` | Brackets | Tax Authority real-estate instruction 1/2026 | Single home frozen to 15.1.2028; additional home valid to 31.12.2026, so recheck in January 2027 |
| `prepayment-fee.json` | Operational fee, time discounts, no-notice fee | Banking Order (Early Repayment of Housing Loans), 2002 | When the order is amended |
| `regulation.json` | LTV, payment-to-income, term | Directive 329, version 13 (circular 2852, 30/06/2026) | When the directive is amended |

`assumptions.json` → `switchingCosts` is our own estimate (`internal:methodology`), because no official source publishes a total for appraisal, file opening and lien registration.

When you refresh a value, update `value`, `source`, `lastUpdated` and `note`. If you can't confirm it, set `TODO_VERIFY: true` so the tests flag it.

## Modelling notes

- **Rates:** nominal annual, monthly compounding.
- **Savings range:**
  - The low end uses a higher new rate and the highest fee and switching costs; the high end the reverse. The rate band narrows as the optional questions are answered.
  - Both ends are rounded down to ₪1,000.
  - When the low end is not a meaningful saving, the page shows "עד ₪Y" ("up to ₪Y").
- **Prepayment fee:** estimated for fixed tracks only. The contract rate is capped by the loan's own solved rate.
- **CPI:** linkage is not modelled, and the site says so.
- Full details are on `/methodology/`, which renders live from the data files.

## SEO notes

- **Calculator URL variants.** Typed figures are kept in `history.state`, not in the address, because Google Analytics and Clarity send the address (and the referrer, and the address of a clicked link). `/?b=…&p=…&y=…` and `#a=…` links still open with their figures, and the page then removes them from the address. Such URLs are never linked or in the sitemap, and every page's canonical is built from the pathname, so all variants point at the clean URL. We deliberately add no `noindex` (canonical plus noindex sends mixed signals) and no robots.txt block (crawlers must be able to read the canonical). `npm run seo-check` enforces this after each build.
- **Financial pages** show data source, update date and method: `SourceBox` on prose pages, the sources block and `method` prop on `CalculatorPage`.
- **IndexNow** (Bing, Yandex, Naver, Seznam recrawl within minutes; Google does not take part). The key file is `public/37258c742ccd41c4764665584bf86dc1.txt` — don't delete or rename it. After a deploy that changes pages is live, run `npm run indexnow -- <paths...>` for the pages you changed, or `npm run indexnow -- --days=2` to send every sitemap URL whose `lastmod` is recent. `--dry-run` prints the payload without sending.
