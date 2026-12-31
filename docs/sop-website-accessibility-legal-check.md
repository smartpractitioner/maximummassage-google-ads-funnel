# SOP: Website accessibility and legal check (every client)

> **Decision (Victor, 2026-12-31): this check is part of the factory and is run for every client website,** not ad-hoc for one client. It runs **once before a client's site launches (or when we take over an existing site), then once a year**, and again after any big redesign. Maximum Health (Dec 2026) is the worked example throughout.
>
> **Why:** the first run on Maximum found real problems nobody had noticed: a contact form that never actually sent anything, a homepage rating claim that didn't match Google, no privacy policy, and menus a keyboard or screen-reader user couldn't open. None of these are visible in normal use, so they only get caught if someone looks on purpose.
>
> **Not legal advice.** This is a checklist that finds likely problems and fixes the clear ones. The client approves their own legal pages (same liability model as [`sop-legal-jurisdiction-ledger.md`](sop-legal-jurisdiction-ledger.md)). Anything high-stakes goes to the client's lawyer.

---

## 1. What the check covers

| Part | Question it answers |
|---|---|
| **A. Accessibility** | Can a blind visitor using a screen reader, someone using only a keyboard, or a low-vision visitor use the site? Measured against **WCAG 2.1 AA** (plus 2.2 AA where cheap), the standard every Canadian accessibility law points to. |
| **B. Laws for the client's province** | Which accessibility, privacy, advertising and professional rules apply to this client, and does the site meet them? |
| **C. Things that are quietly broken** | Do the forms, booking links, phone and email links actually work? Do the claims on the page match reality? |

---

## 2. Part A: accessibility

### A1. Run the automated test (about 10 minutes)

```
npm i --no-save axe-core puppeteer-core
node scripts/a11y-audit.mjs https://www.<client-site>
```

It tests every page in the sitemap at desktop and phone width and groups the problems by rule. To test changes before they go live, run a local preview and point the script at it: `node scripts/a11y-audit.mjs http://127.0.0.1:8767 https://www.<client-site>/sitemap.xml`.

Automated tools catch roughly a third of real accessibility problems, so A2 is not optional.

### A2. Manual checks the tool can't do (about 20 minutes)

- [ ] **Keyboard only:** unplug the mouse. Press Tab from the top of the homepage. Does the first Tab land on a "Skip to main content" link? Can you open every dropdown menu, reach every link and button, and always see where you are?
- [ ] **Mobile menu:** does the menu button say whether it's open or closed (`aria-expanded`)?
- [ ] **Image descriptions:** read the `alt` text of real photos. "Portrait of [name]" is fine; file names, "image", or a missing description are not. Purely decorative images should have `alt=""`.
- [ ] **Links that make sense out of context:** a screen reader can list all links. Lots of identical "Read more" / "View profile" links with no context is a minor issue; note it, don't block on it.
- [ ] **Forms:** every field has a visible label; errors are announced in text, not just colour.
- [ ] **Third-party widgets** (review sliders, chat bubbles, embedded maps, booking widgets): note their problems separately. We usually can't fix them, only choose to keep, replace or remove them.
- [ ] **Optional final pass:** listen to the homepage and one service page with a free screen reader (NVDA on Windows, VoiceOver on Mac/iPhone).

### A3. Sort what you found

| Bucket | Examples (Maximum, Dec 2026) | Who decides |
|---|---|---|
| **Invisible code fixes**: no visual change | Skip link + `<main>` landmark; dropdowns open on keyboard focus (`:focus-within`); `aria-expanded` on the menu button; heading levels in order | We just do them, then tell the client |
| **Visible design changes** | Colour contrast: white text on light peach buttons (1.9:1), light blue active menu item (2:1); the standard is 4.5:1 for normal text, 3:1 for large text | Mock up first, client approves |
| **Third-party** | Tiny slider dots in the Elfsight Google-reviews widget | Note it; replace the widget only if it's a big problem |

**Maximum's fixes are reusable:** the scripts that made them (`a11y_fixes.py`, `privacy.py`, kept with the website work) are written to be safe to re-run, so they can be applied to new pages or branches built later.

---

## 3. Part B: laws by province

Check each row for the client's province **at the time of the check**. These change; Alberta's accessibility bill and its RMT regulation were both pending in Dec 2026.

### B1. Accessibility law

| Where | Applies to a private clinic's website? |
|---|---|
| **Ontario (AODA)** | **Yes**, for businesses with 50+ employees in Ontario (WCAG 2.0 AA). Under 50: customer-service accessibility rules still apply. |
| **Manitoba (AMA)** | Customer-service and information standards apply to businesses; check the current Information and Communications standard. |
| **Federal (Accessible Canada Act)** | Only federally regulated businesses (banks, telecom, airlines). Not clinics. |
| **Alberta** | **No accessibility law for private businesses as of Dec 2026** (Bill 206, the proposed Accessible Alberta Act, had not passed). |
| **Everywhere** | **Provincial human rights law**: the duty to accommodate people with disabilities can reach a business's website. This is the real risk for small clinics, and it's what Part A protects against. |

### B2. Privacy law

Use the existing factory references; don't redo them here:
- **Alberta, non-regulated professions** (e.g. massage therapy in AB): [`sop-privacy-consent-alberta.md`](sop-privacy-consent-alberta.md), which covers PIPA.
- **Other provinces, federal PIPEDA, BC PIPA, Quebec Law 25, CASL:** [`sop-privacy-canadian-multi-jurisdiction.md`](sop-privacy-canadian-multi-jurisdiction.md).
- **Health information:** check whether the practitioner is a health-information custodian in that province (Alberta HIA, Ontario PHIPA, etc.). In Alberta, unregulated RMTs are not HIA custodians, so PIPA applies.

What to check on the site:
- [ ] **A privacy policy page exists, is linked in the footer of every page, and describes what this site actually does**: what it collects (forms, email, phone), where booking and payments happen (e.g. Jane, Cal.com) with a link to that provider's policy, any embeds that may set cookies (Google Maps, review widgets), any analytics or ad tracking, how to request access or correction, and the privacy commissioner to complain to.
- [ ] **If the site has analytics or ad tracking**, consent and the cookie banner follow the privacy SOPs above. (Maximum's main site has none, which keeps its policy short; its ad funnel does, and is covered separately.)
- [ ] **Every form that collects personal details** has a one-line notice of why, linked to the policy.
- [ ] **Marketing email sign-ups** meet CASL (express consent, unsubscribe).

Maximum's live policy is a good starting template: <https://www.maximumhealth.ca/privacy-policy/>. **Always rewrite it to match the new client's real setup** (their booking system, embeds, tracking, province, commissioner), and the client must read and approve it.

### B3. Advertising claims (federal Competition Act, all provinces)

- [ ] **Every number on the site is true and current**: star ratings (match Google exactly, or say where the number comes from), client counts, years in business, retention or success rates.
- [ ] **No guarantees of results** or "best in Calgary"-type claims that can't be backed up.
- [ ] **Reviews quoted on the site are real**, attributed, and not edited in a way that changes their meaning.

Maximum, Dec 2026: the homepage said "5/5 Client Rating" while Google showed 4.9, so it was changed to "4.9 Google Rating".

### B4. Professional regulator rules (by profession and province)

This is the one that varies most. Check the regulator for the client's profession in their province **every time**.

| Example | Rule that matters for the website |
|---|---|
| **Ontario massage therapy (CMTO)** | **RMTs may not use client testimonials in advertising, and that includes their website.** A Maximum-style site full of Google reviews would break this in Ontario. |
| **BC massage therapy** | Restrictions on how occupational titles are used in advertising. |
| **Alberta physiotherapy (CPTA)** | Testimonials allowed within its standards; no guarantees of success. |
| **Alberta massage therapy** | **Not regulated by a college as of Dec 2026** (an application to regulate was under government review). Follow the advertising standards of whichever association the RMTs belong to (e.g. MTAA), and re-check when regulation arrives. |

Log anything new a client's lawyer or regulator tells us in the [jurisdiction ledger](sop-legal-jurisdiction-ledger.md).

### B5. Other

- [ ] **Language:** French is required only for businesses in Quebec (Charter of the French Language / Bill 96). Not in other provinces.
- [ ] **Business licence or bylaw wording** the city requires on advertising (e.g. municipal massage bylaws), if any.

---

## 4. Part C: things that are quietly broken

- [ ] **Contact forms actually deliver.** Submit a real test and confirm it arrives. A form whose `action` is `mailto:` does not really send: it just tries to open the visitor's email app, which on most phones and work computers does nothing. (Maximum, Dec 2026: replaced with an "Email Us" button.)
- [ ] **Booking buttons** go to the right booking page, including each practitioner's own page.
- [ ] **Phone links** (`tel:`) and email links (`mailto:`) are correct.
- [ ] **Hours, address and opening year** match the Google Business Profile.

---

## 5. Deliverable and record-keeping

1. **Findings for the client**, written in plain language: what we checked, what we fixed, what needs their approval (design changes, legal pages), and what we can't fix (third-party widgets). Recommend an order. Don't show internal hours.
2. **Fix the invisible code issues**, re-run the audit, confirm they're gone, publish.
3. **Client approves** the privacy policy and any visible design change before it goes live.
4. **Put the visible changes** (e.g. colour contrast) on the client's to-do list if they defer them.
5. **Diary the next annual check.**

## 6. Maximum Health worked example (Dec 31, 2026)

| Found | Done |
|---|---|
| No skip link or main landmark; dropdowns mouse-only; menu button silent; heading levels skipped | Fixed on all pages, re-tested clean |
| Colour contrast fails on buttons and menu highlight (every page) | Deferred by Victor; on the to-do list under "Later" with a mock-up first |
| No privacy policy; contact form collected name, email and phone | `/privacy-policy/` added (PIPA), linked in every footer and both sitemaps |
| Contact form was `mailto:` (never really sent) | Replaced with an Email Us button |
| "5/5 Client Rating" vs Google's 4.9 | Changed to "4.9 Google Rating" |
| Reviews used throughout the site | Fine in Alberta (no massage college yet); would not be fine for an Ontario RMT client |
| Elfsight review widget's slider buttons are too small | Third-party; noted, left as is |
