# SOP: Monthly Report Refresh

Client-agnostic process for refreshing the evergreen `/reports/monthly-report/` dashboard
(Maximum Health is the worked example). Any operator — Victor or a teammate — should be able
to follow this end to end with no prior context, from a fresh clone of this repo.

**Why this doc exists and not just `reports-workspace/README.md`:** `reports-workspace/` is
entirely gitignored (it holds raw EHR exports with patient-adjacent data, never committed). That
means a fresh clone has none of it — no README, no instructions, no saved practitioner
classifications. This doc is the durable, git-tracked version so a new operator isn't blocked.

## Prerequisites (one-time, per operator)

- Repo cloned locally, `git` configured with push access (check `gh auth status`).
- Node.js installed (`node -v` — anything recent works; the build script uses the `xlsx` npm
  package already in this repo's `node_modules`, so `npm install` first if that folder is missing).
- Access to the client's EHR/booking system (for Maximum Health: Jane App) with permission to
  run reports.

## Step 1 — Pull three exports from the EHR

Pull fresh data **through the last fully-completed calendar month** — not through today. (If
today is mid-month, exporting through today mixes a partial month into otherwise-complete
monthly data, which skews month-over-month comparisons and can desync the availability snapshot
windows from the revenue/cancellation windows — see Gotcha #1 below.) Call that end date
`<END>` (e.g. `2026-10-31` if today is mid-November).

**Ending mid-month is allowed when the client wants the latest numbers** (Victor chose this
2026-11-28, ending Nov 28). The build then ends every window on `<END>` instead of month-end and
the header shows the exact day. Two rules still hold: all three report types end on the same
`<END>`, and the hours windows start on the 1st of the month (12 months ending Nov 28 =
Dec 1 → Nov 28; 4 months = Aug 1 → Nov 28; 1 month = Nov 1 → Nov 28). The current month's
bars will be partial against a full prior-year month. The next refresh starts the day after `<END>`.

For Maximum Health in Jane, the three reports are:

| # | Jane report | What it's for | Date range to export |
|---|---|---|---|
| 1 | **Sales by Practitioner (by date)** | Revenue, one row per transaction (columns: Purchase Date, Staff Member, Item, Total, Status, …) | From the day after your last export's end date, through `<END>` |
| 2 | **Appointment Status Report** | Cancellations (all appointment statuses — the build script filters to `state=cancelled` itself) | Same range as #1 |
| 3 | **Hours Scheduled vs. Booked** (a.k.a. "Available vs Booked") | Shift/appointment hours per staff member — this feeds the Schedule Utilization chart | Pull **three separate exports**: ending `<END>`, covering (a) the last 12 months, (b) the last 4 months, (c) just the last calendar month |

If Jane's menu uses different names, look for: a sales/transaction export with a Staff Member
column, an appointment-status/history export with a `state` column, and a staff
shift-vs-booked-hours summary report.

**If you're not sure the export went through cleanly**, open the CSV and sanity-check: does it
have real rows, real staff names, and dates in the range you asked for? If anything looks off
(empty, wrong columns, wrong dates), re-pull before moving on — garbage in, garbage in the
client's dashboard.

## Step 2 — Save the files into the repo's local workspace

These folders are gitignored (never pushed) — if this is your first time on this machine, they
won't exist yet. Create them:

```
reports-workspace/
  data/
    ehr-revenue/
    cancellations/
    availability/
    _archive/
  config/
  instructions/
```

Save each file with a name that includes the date range, matching the existing convention so
it's clear later what's in it, e.g.:
- `ehr-revenue/2026.11 revenues Sep 1 2026 to Oct 31 2026.csv`
- `cancellations/2026.11 appointment status Sep 1 2026 to Oct 31 2026.csv`
- `availability/Available vs Booked 12 months ending oct 31 2026.csv`
- `availability/Available vs Booked 4 months ending oct 31 2026.csv`
- `availability/2026.10 month snapshot.csv`

**Revenue and cancellations files accumulate** — the build script reads *every* file in those
two folders and concatenates them, so each new export should cover a date range that does **not**
overlap the ones already there. **Availability files replace** — the build script picks exactly
one file per window (matched by filename containing "12 month", "4 month", or "month
snapshot"/"1 month"), so move the previous month's three availability files into `_archive/`
before adding the new ones.

If `reports-workspace/config/practitioners.json` doesn't exist yet on this machine, create it
with the classification below (confirm with whoever last ran this that it's still current —
check `git log` on this SOP for a note if it's changed):

```json
{
  "focus": [
    "Brookelyn Brolly",
    "Charlotte Tooth",
    "Lindsey Stauffer",
    "Meagan Brown"
  ],
  "inDiscipline": [
    "Brookelyn Brolly",
    "Charlotte Tooth",
    "Lindsey Stauffer",
    "Meagan Brown",
    "Tracy Schneider-Steeves",
    "Kassandra Wilson",
    "Laura Craig-Conn",
    "Willow Blacker-STUDENT THERAPIST",
    "Tifila Henderson"
  ],
  "exclude": [
    "Juan Rojas",
    "Maela Gasiglia",
    "Paula Kent",
    "Front Desk"
  ],
  "otherDisciplines": [
    { "name": "Mike Viani", "label": "Osteopathy" },
    { "name": "Melissa Wecker", "label": "TCM" }
  ]
}
```
*(`focus` = the 4 highlighted therapists on the per-therapist tabs. `inDiscipline` = everyone who
counts toward "All Massage" totals. `exclude` = staff who shouldn't appear in the report at all —
left the clinic, non-massage role, admin accounts, etc. `otherDisciplines` = non-massage
practitioners who get their own side-rail section (not counted in massage totals) — added
2026-11-28 so Maximum Health can see whether the marketing work also moves osteopathy/TCM
numbers; a Maximum-specific choice (Victor: ad-hoc, not factory). If a brand-new staff name shows up that
isn't in any of these three lists, the build script will flag it as unclassified next step.)*

## Step 3 — Run the build

From the repo root:

```
npm run build:monthly
```

Run it **interactively** (don't set `NO_PROMPT=1`) the first time each month, so you see:

- Which files it read (confirm it picked up your new exports, not stale ones).
- Any practitioner names it detected that aren't yet in `focus`/`inDiscipline`/`exclude` — it'll
  ask `Edit classifications? [y/N]`. If a genuinely new staff member shows up, classify them (or
  if you're not sure, say **no** and flag it to Victor before pushing — don't guess on who's
  "in focus").
- It auto-strips PII columns (patient name/email/phone/etc.) from the source files in place
  before reading them — this is expected and already handled, not something to undo.

It writes `public/reports/monthly-report/data.json`.

## Step 4 — Verify before pushing

Open `public/reports/monthly-report/data.json` and check the top:
- `"dataThrough"` matches the month you expect (e.g. `"2026-10"`).
- `"lastDataDate"` is the last day of that month, not a future or partial date.
- `"snapshotRanges"` — the `1mo`/`4mo`/`12mo` windows should all end on the same date as
  `lastDataDate`. If they don't line up, the availability files and the revenue/cancellation
  files are covering different periods — go back and fix the mismatch (see Gotcha #1).

## Step 5 — Commit and push

```
git add public/reports/monthly-report/data.json
git commit -m "monthly report: refresh through <Month YYYY>"
git push
```

Never `git add -A` here — stay specific so nothing from `reports-workspace/` (gitignored, but
double-check `git status` anyway) or unrelated in-progress work gets swept in.

Cloudflare Pages auto-deploys from `main`; give it a minute, then open
`https://go.maximummassage.ca/reports/monthly-report/` and confirm the "Data through" line at the
top matches.

## Step 6 — Refresh the SEO report (search terms + Search Console)

The SEO report (`https://go.maximummassage.ca/reports/seo-report/`, listed in the report library)
is a separate page with its own small build — it doesn't touch the EHR data and can be refreshed
on its own. It answers: where does the website rank for the searches we care about, and who is
searching for each therapist by name?

**Why separate (decided 2026-12-05):** search positions come from Google Search Console, not the
EHR, and re-running the interactive EHR build just to update rankings is slow and risky. Victor
also wanted SEO as its own report in the library, not a tab inside the monthly report.

**Inputs** (both in the gitignored workspace):

| Folder | File | What it holds |
| --- | --- | --- |
| `reports-workspace/data/search-terms/` | The tracking workbook (newest `.xlsx` wins) | Sheet **Terms**: `Term \| Url Showing \| Group \| <one column per month>`. Month cells are optional once monthly exports exist (they override them); without an export, a cell = Search Console **average position** that month (lower = better), `n/a` or `0` = not ranking, **blank = not tracked yet**. Sheet **Practitioners**: `Practitioner \| Name searches \| Profile pages` — comma-separated *exact* searches and page paths (old redirected URLs too). Optional sheet **Totals** (`Month \| Clicks \| Impressions`) overrides the export's totals for a month. Optional sheet **Service pages** (`Service \| Page`): the service pages to show rankings for. Optional sheet **Milestones** (`Date \| Note`): site changes to mark on the weekly clicks chart (e.g. "New page titles live"). Optional sheet **Ignore**: words to leave out of new-term suggestions (brand names, "hiring"). |
| `reports-workspace/data/search-console/monthly/` | One Search Console export **per month** | The source of truth for each tracked search's monthly position and that month's clicks/impressions. A search missing from a month's export = not showing that month. |
| `reports-workspace/data/search-console/` | Search Console export (newest wins) | Search Console → Performance → **Export → Download Excel**. Use **Last 3 months**. Supplies monthly clicks/impressions, the weekly clicks trend (full weeks only), therapist name searches, profile-page and service-page stats, and phone vs computer. |

**Each month:**

1. In Search Console → Performance, set **Date → Custom** to **last month only** (e.g. Nov 1–30),
   **Export → Download Excel**, and save it into `reports-workspace/data/search-console/monthly/`.
   That one file gives every tracked search's position for the month — no typing positions by hand.
   (Missing a month? Export it the same way; each file must cover exactly one full month.)
2. Also export **Last 3 months** into `reports-workspace/data/search-console/` (therapist name
   searches, service pages, phone vs computer, weekly trend).
3. Run `npm run build:seo`. It prints the page-one count, monthly totals, and a list of
   **untracked searches already on page one** — review it and add real ones to the Terms sheet
   (term + group; month cells can stay blank, the monthly exports fill them). Skip brand names,
   phone numbers, job searches, first-name-only searches; add noise words to **Ignore**.
4. Open `public/reports/seo-report/` locally (any static server) and check it reads right.
5. Commit `public/reports/seo-report/data.json` and push (same rules as Step 5). Update the
   "Through <Month>" line on the SEO card in `public/reports/index.html`.

**Notes:**
- Therapist name searches and profile pages cover the export's whole date range (3 months), not a
  single month — Search Console's Excel export doesn't split queries by month.
- Name searches use **exact** matches on purpose: first-name-only searches ("laura massage",
  "charlotte massage") mostly belong to other businesses or places.
- A month the export only partly covers (e.g. starts on the 4th) is marked partial and isn't
  compared as if it were a full month.

## Step 7 — Refresh the Cancellations report (Maximum Health only)

`https://go.maximummassage.ca/reports/cancellations/` — trend since 2024, new vs. existing
clients, notice given, reasons, per-practitioner rates, day of week, and clients who cancelled
and never rebooked. **Maximum-only (Victor 2026-12-05: ad-hoc, not a factory piece).** Built
because cancellations looked like they spiked from May 2025; the real cause was a filtered export
(Gotcha #3), and the clinic wanted one place to watch cancellations going forward.

**Inputs:**
- The same `reports-workspace/data/cancellations/` files Step 1 already collects (nothing extra).
- Completed visits come from `public/reports/monthly-report/data.json` — so **run this after
  `npm run build:monthly`**, never before.
- **One extra Jane export:** the **Unscheduled Client** report (clients with no future booking +
  their last visit). Save to `reports-workspace/data/unscheduled-clients/` named with the export
  date, e.g. `unscheduled clients last visit 2026 as of 2026-12-05.csv`. **Replace** the previous
  month's file(s) (move them to `_archive/`) — it's a snapshot, not an accumulating log. The build
  strips everything except last-visit date, state, treatment and staff on every run (allow-list —
  it removes names, email, all phone columns and patient IDs).

**Each month:** `npm run build:cancellations` → check the printed "last 12 mo rate" looks sane →
commit `public/reports/cancellations/data.json` (and the unchanged rest) → push. Update the
"Through <Month>" line on the Cancellations card in `public/reports/index.html`.

**Why some views use fewer months:** new-client outcomes and day-of-week need every appointment
status (came in / cancelled / no-show), which only the full Appointment Status exports carry —
older "cancelled appointments" exports don't. Day of week deliberately does NOT use sales data:
sales are dated by purchase date, which lands on the wrong weekday.

## Gotchas (learned the hard way — read before your first run)

1. **Date-window mismatch.** The availability snapshots (shift/capacity hours) are only pulled
   as point-in-time exports — there's no way to get a "last 90 days" capacity number for a period
   you didn't export at the time. If your revenue/cancellation data runs later than your
   availability data (e.g. you exported revenue through today but availability only through last
   month-end), the build script's auto-computed `1mo`/`4mo`/`12mo` windows will be based on the
   *latest revenue date*, and will silently pair the wrong availability snapshot against the wrong
   cancelled-hours window. **Fix: always export all three report types through the same end date**
   (the last complete month), even if that means leaving a few recent days out until next month.
2. **Duplicate/overlapping revenue or cancellation files double-count.** Because every file in
   `ehr-revenue/` and `cancellations/` gets summed together, accidentally adding two exports that
   cover the same dates inflates revenue and bookings. Check the date range in the filename
   against what's already there before saving a new one.
3. **Cancellations must be exported for ALL staff — never filtered to a few practitioners.**
   Revenue is always all-staff, so a filtered cancellations file silently understates every
   aggregate cancellation rate. The May 2024–Apr 2025 file originally covered only 3 therapists
   (120 cancellations vs. 1,129 actual), which made cancellations look like they spiked from
   May 2025; re-pulled all-staff 2026-12-05 and the rate was flat (~20%) throughout. Sanity
   check: the cancellations file should list the same staff as the revenue file.
4. **Exported past month-end by mistake?** Revenue and appointment-status files can be trimmed
   back to `<END>` row-by-row (filter on `Purchase Date` / `start_at`). The three Hours Scheduled
   vs. Booked files cannot — they're pre-summed totals for the whole range — so re-pull them.
   Also compare the three hours files before using them: if two are byte-identical, Jane kept
   the previous date range on one of them (happened 2026-11-28).
5. **A full appointment-status export includes future bookings.** Appointments scheduled for
   days after your export date will be in the cancellations file with a status that isn't
   `cancelled` yet — harmless (the build script only counts rows where `state == "cancelled"`),
   but don't be alarmed seeing dates past "today" in that file.

## Out of scope for this SOP

The **"Focus-4 & Ad Funnel" tab** on the same report page is a separate, hand-built/static
analysis (lead-gen funnel data, quiz-answer trends, therapist-level deep dives) — it is *not*
regenerated by `npm run build:monthly` and has its own, more manual refresh process. See
`reports-workspace/instructions/focus4-ad-funnel-tab.md` if that tab also needs updating (that
file is local-only; ask whoever last refreshed it, or Victor, if you don't have a copy).
