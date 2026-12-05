#!/usr/bin/env node
/**
 * Search-terms ingestion for the SEO report (public/reports/seo-report/).
 *
 * Separate from build-monthly-report.mjs on purpose: search positions come from
 * Google Search Console (not the EHR), arrive on their own schedule, and must be
 * refreshable without re-running the interactive EHR build.
 *
 * Input:  newest .xlsx in reports-workspace/data/search-terms/ (gitignored workspace)
 * Output: public/reports/seo-report/data.json
 *
 * Sheet format — first sheet, or one named "Terms":
 *   Term | Url Showing | Group (optional) | <one column per month>
 *   - Month headers: a date (any day in the month), "YYYY-MM", or text like "Sep 2026".
 *   - Cells: Search Console average position for that query that month (lower = better).
 *     0, "n/a" or "-" = tracked but not ranking that month.
 *     Blank = not tracked yet (the term was added later). Keeps a newly added term from
 *     reading as "started ranking" when nobody was checking it before.
 *   - Group: free text (e.g. "Kensington & Hillhurst"); the page groups terms by it, in
 *     first-seen order. Leave the column out and every term sits in one table.
 * Optional sheet named "Totals" — site-wide Search Console totals:
 *   Month | Clicks | Impressions
 *   (Overrides the monthly totals read from the Search Console export, month by month.)
 * Optional sheet named "Practitioners" — who to report name searches for:
 *   Practitioner | Name searches | Profile pages
 *   - Name searches: comma-separated EXACT queries to count (e.g. "lindsey stauffer, lindsay stauffer").
 *     Exact match on purpose: first names alone ("laura massage") catch other businesses.
 *   - Profile pages: comma-separated paths or URLs (e.g. "/our-team/lindsey-stauffer, /lindseystauffer"),
 *     old redirected URLs included, since Google keeps showing those for a while.
 * Optional sheet named "Service pages" — which service pages to report on:
 *   Service | Page   (page = path or URL, e.g. "/services/osteopathy")
 * Optional sheet named "Milestones" — site changes to mark on the weekly trend chart:
 *   Date | Note   (e.g. 2026-11-16 | New page titles live)
 * Optional sheet named "Ignore" — one word or phrase per row (column A). Untracked page-one
 *   queries containing any of them are left out of the console suggestions (brand names, "hiring").
 *
 * Optional second input: the newest Search Console "Performance on Search" export (.xlsx) in
 * reports-workspace/data/search-console/ (Search Console → Performance → Export → Excel).
 * Monthly exports (recommended): one Search Console export per calendar month (Date → that month
 * only) in reports-workspace/data/search-console/monthly/. When present they are the source of
 * truth for every tracked term's monthly position (a term missing from a month's export = not
 * showing that month) and for that month's clicks/impressions — the Terms sheet's month columns
 * are only used for months with no export. So each month: export last month, drop it in, rebuild.
 *
 * Read from it: Chart (daily clicks/impressions → monthly totals + full-week trend), Queries
 * (name searches, suggestions), Pages (profile + service pages), Devices (phone vs computer),
 * Filters (the date range label).
 *
 * Run: node scripts/build-search-terms.mjs
 */

import XLSX from "xlsx";
import { readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const IN_DIR = join(ROOT, "reports-workspace", "data", "search-terms");
const SC_DIR = join(ROOT, "reports-workspace", "data", "search-console");
const MONTHLY_DIR = join(SC_DIR, "monthly");
const OUT_PATH = join(ROOT, "public", "reports", "seo-report", "data.json");

const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];

function fail(msg) {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

function latestXlsx(dir, required = true) {
  if (!existsSync(dir)) {
    if (!required) return null;
    fail(`No folder ${dir}. Create it and save the search-terms sheet there.`);
  }
  const files = readdirSync(dir)
    .filter(f => f.toLowerCase().endsWith(".xlsx") && !f.startsWith("~$"))
    .map(f => join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!files.length) {
    if (!required) return null;
    fail(`No .xlsx in ${dir}.`);
  }
  return files[0];
}

// Queries in Search Console exports can carry zero-width characters; normalise before matching.
const cleanQuery = (q) => String(q ?? "").replace(/[​-‍﻿]/g, "").trim().toLowerCase();
const splitList = (v) => String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
const pathOf = (u) => {
  const s = String(u).trim();
  let p;
  try { p = new URL(s).pathname; } catch { p = s.startsWith("/") ? s : `/${s}`; }
  return p.length > 1 ? p.replace(/\/+$/, "") : p; // "/our-team/" and "/our-team" are the same page
};
const round1 = (n) => Math.round(n * 10) / 10;

// Sum rows and impression-weight their average positions (how Search Console combines them).
function combine(rows) {
  const clicks = rows.reduce((s, r) => s + r.clicks, 0);
  const impressions = rows.reduce((s, r) => s + r.impressions, 0);
  const position = impressions ? round1(rows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions) : null;
  return { clicks, impressions, position };
}

function readSearchConsole(file) {
  const wb = XLSX.readFile(file);
  const sheet = (name) => wb.Sheets[wb.SheetNames.find(n => norm(n) === name)];
  const rowsOf = (ws) => ws ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }).slice(1) : [];
  const metric = (r) => ({ clicks: Number(r[1]) || 0, impressions: Number(r[2]) || 0, position: Number(r[4]) || 0 });

  // Chart: one row per day → monthly totals, flagging months the export only partly covers.
  const byMonth = new Map();
  const days = rowsOf(sheet("chart")).filter(r => r[0]);
  for (const r of days) {
    const d = r[0] instanceof Date ? r[0].toISOString().slice(0, 10) : String(r[0]).slice(0, 10);
    const m = d.slice(0, 7);
    const e = byMonth.get(m) || { month: m, clicks: 0, impressions: 0, days: 0, first: d, last: d };
    e.clicks += Number(r[1]) || 0; e.impressions += Number(r[2]) || 0; e.days += 1;
    if (d < e.first) e.first = d; if (d > e.last) e.last = d;
    byMonth.set(m, e);
  }
  const totals = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)).map(e => {
    const [y, mo] = e.month.split("-").map(Number);
    const inMonth = new Date(y, mo, 0).getDate();
    return { month: e.month, clicks: e.clicks, impressions: e.impressions, partial: e.days < inMonth, from: e.first, to: e.last };
  });
  const allDays = days.map(r => (r[0] instanceof Date ? r[0].toISOString() : String(r[0])).slice(0, 10)).sort();

  // Weekly trend (Monday-start weeks). Only full 7-day weeks are kept: the export's range
  // rarely starts on a Monday, and a 3-day week drawn next to full ones reads as a crash.
  const byWeek = new Map();
  for (const r of days) {
    const d = (r[0] instanceof Date ? r[0].toISOString() : String(r[0])).slice(0, 10);
    const dt = new Date(d + "T00:00:00Z");
    dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); // back to Monday
    const wk = dt.toISOString().slice(0, 10);
    const e = byWeek.get(wk) || { week: wk, clicks: 0, impressions: 0, days: 0 };
    e.clicks += Number(r[1]) || 0; e.impressions += Number(r[2]) || 0; e.days += 1;
    byWeek.set(wk, e);
  }
  const weekly = [...byWeek.values()].filter(w => w.days === 7)
    .sort((a, b) => a.week.localeCompare(b.week))
    .map(({ week, clicks, impressions }) => ({ week, clicks, impressions }));

  const devices = rowsOf(sheet("devices")).filter(r => r[0])
    .map(r => ({ device: String(r[0]), clicks: Number(r[1]) || 0, impressions: Number(r[2]) || 0, position: round1(Number(r[4]) || 0) }));

  const filters = rowsOf(sheet("filters"));
  const dateFilter = filters.find(r => norm(r[0]) === "date");

  return {
    totals,
    weekly,
    devices,
    period: allDays.length ? { from: allDays[0], to: allDays[allDays.length - 1], label: dateFilter ? String(dateFilter[1]) : null } : null,
    queries: rowsOf(sheet("queries")).filter(r => r[0]).map(r => ({ query: cleanQuery(r[0]), ...metric(r) })),
    pages: rowsOf(sheet("pages")).filter(r => r[0]).map(r => ({ url: String(r[0]), path: pathOf(r[0]), ...metric(r) })),
  };
}

function readPractitioners(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  if (!rows.length) return [];
  const header = rows[0].map(norm);
  const nCol = header.findIndex(h => h === "practitioner" || h === "name");
  const qCol = header.findIndex(h => h.startsWith("name search"));
  const pCol = header.findIndex(h => h.startsWith("profile"));
  if (nCol < 0) {
    console.warn(`  ! "Practitioners" sheet needs headers Practitioner | Name searches | Profile pages — skipped.`);
    return [];
  }
  return rows.slice(1).filter(r => r[nCol]).map(r => ({
    name: String(r[nCol]).trim(),
    variants: qCol >= 0 ? splitList(r[qCol]).map(cleanQuery) : [],
    paths: pCol >= 0 ? splitList(r[pCol]).map(pathOf) : [],
  }));
}

// Month header → "YYYY-MM", or null if the header isn't a month.
function toMonth(h) {
  if (h == null || h === "") return null;
  if (h instanceof Date && !isNaN(h)) {
    return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
  }
  if (typeof h === "number" && h > 20000 && h < 80000) { // Excel serial date
    const d = XLSX.SSF.parse_date_code(h);
    return `${d.y}-${String(d.m).padStart(2, "0")}`;
  }
  const s = String(h).trim().toLowerCase();
  let m = s.match(/^(\d{4})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  m = s.match(/^([a-z]{3})[a-z]*\.?\s+'?(\d{2,4})$/);
  if (m && MONTHS.includes(m[1])) {
    const y = m[2].length === 2 ? `20${m[2]}` : m[2];
    return `${y}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}`;
  }
  return null;
}

// Cell → average position, or null for "not ranking".
function toPosition(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).trim());
  if (!isFinite(n) || n <= 0) return null; // 0, "n/a", "-" → not ranking
  return Math.round(n * 10) / 10;
}

function toCount(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return isFinite(n) ? n : null;
}

const norm = (h) => String(h ?? "").trim().toLowerCase();

function readTerms(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  if (!rows.length) fail("The terms sheet is empty.");
  const header = rows[0];
  const termCol = header.findIndex(h => norm(h) === "term" || norm(h) === "search term" || norm(h) === "query");
  if (termCol < 0) fail(`No "Term" column in the header row: ${JSON.stringify(header)}`);
  const urlCol = header.findIndex(h => /^(url|page)/.test(norm(h)));
  const groupCol = header.findIndex(h => norm(h) === "group");
  const monthCols = header
    .map((h, i) => ({ i, month: toMonth(h) }))
    .filter(c => c.month);
  if (!monthCols.length) fail(`No month columns found in the header row: ${JSON.stringify(header)}`);
  monthCols.sort((a, b) => a.month.localeCompare(b.month));

  const terms = [];
  for (const row of rows.slice(1)) {
    const term = row[termCol] == null ? "" : String(row[termCol]).trim();
    if (!term) continue;
    terms.push({
      term,
      url: urlCol >= 0 && row[urlCol] ? String(row[urlCol]).trim() : null,
      group: groupCol >= 0 && row[groupCol] ? String(row[groupCol]).trim() : null,
      positions: monthCols.map(c => toPosition(row[c.i])),
      // false = blank cell = not tracked that month (vs. null position = tracked, not ranking)
      tracked: monthCols.map(c => !(row[c.i] == null || String(row[c.i]).trim() === "")),
    });
  }
  return { months: monthCols.map(c => c.month), terms };
}

function readTotals(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  if (!rows.length) return [];
  const header = rows[0].map(norm);
  const mCol = header.indexOf("month");
  const cCol = header.indexOf("clicks");
  const iCol = header.indexOf("impressions");
  if (mCol < 0 || (cCol < 0 && iCol < 0)) {
    console.warn(`  ! "Totals" sheet needs headers Month | Clicks | Impressions — skipped.`);
    return [];
  }
  return rows.slice(1)
    .map(r => ({
      month: toMonth(r[mCol]),
      clicks: cCol >= 0 ? toCount(r[cCol]) : null,
      impressions: iCol >= 0 ? toCount(r[iCol]) : null,
    }))
    .filter(r => r.month)
    .sort((a, b) => a.month.localeCompare(b.month));
}

// One export per calendar month → Map(month → { file, queries: Map(query → row), totals }).
// Exports that don't cover exactly one full month are skipped with a warning.
function readMonthlyExports() {
  const out = new Map();
  if (!existsSync(MONTHLY_DIR)) return out;
  const files = readdirSync(MONTHLY_DIR)
    .filter(f => f.toLowerCase().endsWith(".xlsx") && !f.startsWith("~$"))
    .map(f => join(MONTHLY_DIR, f))
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs); // oldest first → newest wins a duplicate month
  for (const f of files) {
    const sc = readSearchConsole(f);
    const full = sc.totals.length === 1 && !sc.totals[0].partial;
    if (!full) {
      console.warn(`  ! ${basename(f)} doesn't cover exactly one full month (${sc.period ? `${sc.period.from} → ${sc.period.to}` : "no dates"}) — skipped`);
      continue;
    }
    const m = sc.totals[0].month;
    if (out.has(m)) console.warn(`  ! Two exports for ${m}; using the newer one, ${basename(f)}`);
    out.set(m, { file: basename(f), queries: new Map(sc.queries.map(q => [q.query, q])), totals: sc.totals[0] });
  }
  return out;
}

function main() {
  const file = latestXlsx(IN_DIR);
  console.log(`Reading ${basename(file)}`);
  const wb = XLSX.readFile(file, { cellDates: true });

  const find = (name) => wb.SheetNames.find(n => norm(n) === name);
  const termsName = find("terms") || wb.SheetNames[0];
  const totalsName = find("totals");
  const practName = find("practitioners");
  const ignoreName = find("ignore");
  const serviceName = find("service pages");
  const milestoneName = find("milestones");
  let { months, terms } = readTerms(wb.Sheets[termsName]);

  // Monthly exports override the sheet's month columns (and add months the sheet lacks).
  const monthly = readMonthlyExports();
  if (monthly.size) {
    const allMonths = [...new Set([...months, ...monthly.keys()])].sort();
    for (const t of terms) {
      const old = new Map(months.map((m, i) => [m, { p: t.positions[i], tr: t.tracked[i] }]));
      const key = cleanQuery(t.term);
      t.positions = []; t.tracked = []; t.impressions = [];
      for (const m of allMonths) {
        const e = monthly.get(m);
        if (e) {
          const q = e.queries.get(key);
          t.positions.push(q ? round1(q.position) : null); // absent from the export = not showing
          t.tracked.push(true);
          t.impressions.push(q ? q.impressions : 0);
        } else {
          const o = old.get(m);
          t.positions.push(o ? o.p : null);
          t.tracked.push(o ? o.tr : false);
          t.impressions.push(null);
        }
      }
    }
    months = allMonths;
    console.log(`Monthly exports: ${[...monthly.entries()].map(([m, e]) => `${m} (${e.file})`).join(", ")}`);
  }
  const sheetTotals = totalsName ? readTotals(wb.Sheets[totalsName]) : [];
  const practitionerConfig = practName ? readPractitioners(wb.Sheets[practName]) : [];
  const ignoreWords = ignoreName
    ? XLSX.utils.sheet_to_json(wb.Sheets[ignoreName], { header: 1, defval: null }).map(r => cleanQuery(r[0])).filter(Boolean)
    : [];

  const serviceConfig = serviceName
    ? XLSX.utils.sheet_to_json(wb.Sheets[serviceName], { header: 1, defval: null }).slice(1)
        .filter(r => r[0] && r[1]).map(r => ({ service: String(r[0]).trim(), path: pathOf(r[1]) }))
    : [];

  const milestones = milestoneName
    ? XLSX.utils.sheet_to_json(wb.Sheets[milestoneName], { header: 1, defval: null, raw: true }).slice(1)
        .filter(r => r[0] && r[1])
        .map(r => {
          const d = r[0] instanceof Date ? r[0] : typeof r[0] === "number" ? new Date(Math.round((r[0] - 25569) * 864e5)) : new Date(String(r[0]));
          return isNaN(d) ? null : { date: d.toISOString().slice(0, 10), note: String(r[1]).trim() };
        }).filter(Boolean)
    : [];

  const known = [termsName, totalsName, practName, ignoreName, serviceName, milestoneName].filter(Boolean);
  const ignored = wb.SheetNames.filter(n => !known.includes(n));
  if (ignored.length) console.warn(`  ! Ignored sheet(s): ${ignored.join(", ")} (read: Terms, Totals, Practitioners, Service pages, Milestones, Ignore)`);

  // Search Console export (optional): monthly totals, name searches, profile pages.
  const scFile = latestXlsx(SC_DIR, false);
  const sc = scFile ? readSearchConsole(scFile) : null;
  if (scFile) console.log(`Reading ${basename(scFile)} (Search Console ${sc.period ? `${sc.period.from} → ${sc.period.to}` : "export"})`);

  // Totals: the export's monthly sums, with any hand-entered Totals row winning for its month.
  // Precedence: multi-month export < full monthly export < hand-entered Totals row.
  const totalsMap = new Map((sc ? sc.totals : []).map(t => [t.month, t]));
  for (const [m, e] of monthly) totalsMap.set(m, e.totals);
  for (const t of sheetTotals) totalsMap.set(t.month, { ...t, partial: false });
  const totals = [...totalsMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  let practitioners = [];
  if (sc && practitionerConfig.length) {
    practitioners = practitionerConfig.map(p => {
      const qs = sc.queries.filter(q => p.variants.includes(q.query));
      const ps = sc.pages.filter(pg => p.paths.includes(pg.path));
      return {
        name: p.name,
        nameSearches: { ...combine(qs), queries: qs.sort((a, b) => b.impressions - a.impressions) },
        profile: { ...combine(ps), pages: ps.map(pg => ({ path: pg.path, clicks: pg.clicks, impressions: pg.impressions, position: round1(pg.position) })) },
      };
    });
  } else if (practitionerConfig.length) {
    console.warn(`  ! Practitioners sheet found but no Search Console export in ${SC_DIR} — name searches skipped.`);
  }

  // Service pages: same page can appear on www and bare domain — pathOf merges them.
  const servicePages = sc ? serviceConfig.map(s => {
    const rows = sc.pages.filter(pg => pg.path === s.path);
    return { service: s.service, path: s.path, ...combine(rows) };
  }) : [];
  for (const s of servicePages) if (!s.impressions) console.warn(`  ! No Search Console data for service page ${s.path} (${s.service})`);

  const out = {
    updatedAt: new Date().toISOString(),
    source: basename(file),
    months,
    terms,
    totals,
    searchConsole: sc ? { source: basename(scFile), period: sc.period } : null,
    practitioners,
    servicePages,
    devices: sc ? sc.devices : [],
    weekly: sc ? sc.weekly : [],
    milestones,
  };
  writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + "\n");

  const last = months.length - 1;
  const ranking = terms.filter(t => t.positions[last] != null).length;
  const pageOne = terms.filter(t => t.positions[last] != null && t.positions[last] <= 10).length;
  console.log(`✓ ${terms.length} terms × ${months.length} months (${months[0]} → ${months[last]})`);
  console.log(`  ${months[last]}: ${ranking} ranking, ${pageOne} on page one`);
  console.log(`  Totals: ${totals.length ? totals.map(t => `${t.month}${t.partial ? " (partial)" : ""} ${t.clicks} clicks`).join(", ") : "none"}`);
  if (practitioners.length) console.log(`  Name searches for ${practitioners.length} practitioner(s)`);

  // Suggestions: page-one queries not yet tracked. Printed for the operator to review; never auto-added,
  // because the tracking sheet needs a monthly position and the export is a multi-month average.
  if (sc) {
    const tracked = new Set(terms.map(t => cleanQuery(t.term)));
    const nameQs = new Set(practitionerConfig.flatMap(p => p.variants));
    const MIN_IMPR = 3;
    const sugg = sc.queries
      .filter(q => q.position <= 10 && q.impressions >= MIN_IMPR && !tracked.has(q.query) && !nameQs.has(q.query))
      .filter(q => !/^[\d\s\-().+]+$/.test(q.query)) // phone numbers
      .filter(q => !ignoreWords.some(w => q.query.includes(w)))
      .sort((a, b) => b.impressions - a.impressions);
    if (sugg.length) {
      console.log(`\n  Untracked searches on page one (≥${MIN_IMPR} impressions over the export's range) — consider adding to the Terms sheet:`);
      for (const q of sugg) console.log(`    ${q.query.padEnd(40)} position ${round1(q.position)}  · ${q.impressions} impressions · ${q.clicks} clicks`);
    }
  }
  console.log(`\n  Wrote ${OUT_PATH}`);
}

main();
