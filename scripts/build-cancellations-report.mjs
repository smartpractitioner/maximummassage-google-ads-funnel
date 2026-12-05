#!/usr/bin/env node
/**
 * Cancellations report ingestion (public/reports/cancellations/). Maximum Health only —
 * Victor 2026-12-05: ad-hoc for this client, not a factory piece.
 *
 * Run AFTER `npm run build:monthly` — completed-visit counts (the denominator of every
 * cancellation rate) come from public/reports/monthly-report/data.json, so the two reports
 * always agree and excluded staff stay excluded.
 *
 * Inputs (gitignored workspace):
 *   reports-workspace/data/cancellations/*.csv|xlsx   — Jane appointment exports (same folder the
 *       monthly build reads). Rows with state == "cancelled" are counted; files that also carry
 *       other states (arrived, no_show, rescheduled…) additionally feed the new-client outcome view.
 *       Exports MUST cover all staff (see SOP gotcha #3).
 *   reports-workspace/data/unscheduled-clients/*.csv  — Jane "Unscheduled Client" report(s): clients
 *       with no future booking, one row per client with their last visit. Optional. Name each file
 *       with the export date, e.g. "unscheduled clients 2026 as of 2026-12-05.csv". Sanitized in
 *       place on every run with an ALLOW-list (only the columns below survive) — the generic PII
 *       sanitizer would miss "Home Phone" / "Mobile Phone" / "Work Phone".
 *   reports-workspace/config/practitioners.json       — exclude list + otherDisciplines labels.
 *
 * Output: public/reports/cancellations/data.json
 * Run:    npm run build:cancellations
 */

import XLSX from "xlsx";
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { resolve, join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DATA_DIR = join(ROOT, "reports-workspace", "data");
const CANC_DIR = join(DATA_DIR, "cancellations");
const UNSCHED_DIR = join(DATA_DIR, "unscheduled-clients");
const CONFIG_PATH = join(ROOT, "reports-workspace", "config", "practitioners.json");
const MONTHLY_PATH = join(ROOT, "public", "reports", "monthly-report", "data.json");
const OUT_PATH = join(ROOT, "public", "reports", "cancellations", "data.json");

const UNSCHED_KEEP = ["Last Visit Date", "Last Visit State", "Treatment", "Staff Member"];

// --- helpers ----------------------------------------------------------------

const filesIn = (dir) => existsSync(dir)
  ? readdirSync(dir).filter((f) => /\.(csv|xlsx)$/i.test(f)).sort().map((f) => join(dir, f))
  : [];

function readRows(path) {
  const wb = XLSX.readFile(path, { raw: true });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: true, defval: "" })
    .map((r) => { const o = {}; for (const k in r) o[k.trim()] = r[k]; return o; });
}

// Jane exports mix ISO strings ("2026-09-01 07:00:00 -0600") and Excel serials (number or numeric string).
// Clinic-local wall-clock time is kept (offset dropped) so months/weekdays match the clinic's calendar.
function toMs(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (typeof v === "number" || /^\d+(\.\d+)?$/.test(s)) return Math.round((Number(s) - 25569) * 864e5);
  const t = Date.parse(s.replace(/\s*[+-]\d{4}$/, "").replace(" ", "T") + (s.length <= 10 ? "T00:00:00Z" : "Z"));
  return Number.isFinite(t) ? t : null;
}
const ymOf = (ms) => (ms == null ? null : new Date(ms).toISOString().slice(0, 7));
const addMonths = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const r1 = (x) => Math.round(x * 10) / 10;

// Allow-list sanitizer for the Unscheduled Client export: everything but UNSCHED_KEEP is dropped.
function sanitizeUnscheduled(path) {
  const wb = XLSX.readFile(path, { raw: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
  if (!rows.length) return [];
  const headers = rows[0].map((h) => String(h).trim());
  const keep = headers.map((h, i) => (UNSCHED_KEEP.includes(h) ? i : -1)).filter((i) => i >= 0);
  const dropped = headers.filter((h) => !UNSCHED_KEEP.includes(h));
  if (!dropped.length) return [];
  const out = rows.map((r) => keep.map((i) => r[i]));
  const nb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(nb, XLSX.utils.aoa_to_sheet(out), "Sheet1");
  XLSX.writeFile(nb, path, { bookType: /\.csv$/i.test(path) ? "csv" : "xlsx" });
  return dropped;
}

// Normalize Jane's cancellation reasons (patient-entered "I …" and front-desk "Patient …" variants).
function reasonBucket(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "none";
  if (s.includes("cannot make this time")) return "reschedule";
  if (s.includes("no longer require")) return "noLonger";
  if (s.includes("practitioner no longer available")) return "practitioner";
  if (s.includes("sick") || s.includes("emergency")) return "illness";
  if (s.includes("unsatisfied")) return "unsatisfied";
  if (s === "test" || s.includes("trial booking")) return "test";
  return "other";
}

function noticeBucket(hours) {
  if (hours == null || !Number.isFinite(hours)) return "unknown";
  if (hours < 24) return "under24h";
  if (hours < 72) return "d1to3";
  if (hours < 168) return "d3to7";
  return "over7d";
}

// --- main ---------------------------------------------------------------------

function main() {
  if (!existsSync(MONTHLY_PATH)) { console.error("✗ Run `npm run build:monthly` first (need monthly-report/data.json)."); process.exit(1); }
  const monthly = JSON.parse(readFileSync(MONTHLY_PATH, "utf8"));
  const config = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, "utf8")) : {};
  const exclude = new Set(config.exclude || []);
  const focus = new Set(config.focus || []);
  const massage = new Set(config.inDiscipline || []);
  const otherLabel = Object.fromEntries((config.otherDisciplines || []).map((o) => [o.name, o.label]));
  const discipline = (n) => otherLabel[n] || (massage.has(n) ? "Massage" : "Other");

  // Window: everything up to the monthly report's last data date.
  const lastDate = monthly.lastDataDate;
  const dataThrough = monthly.dataThrough;
  const lastMs = toMs(lastDate) + 864e5 - 1;

  // ---- appointments ----
  const cancelled = new Map();       // id -> row (dedupe across overlapping files)
  const outcomes = new Map();        // id -> row, only from full-status files (for new-client outcomes)
  const fullStatusMonths = new Set();
  const files = filesIn(CANC_DIR);
  if (!files.length) { console.error("✗ No files in reports-workspace/data/cancellations/"); process.exit(1); }
  console.log("Appointment files:");
  for (const f of files) {
    const rows = readRows(f);
    const states = new Set(rows.map((r) => r.state));
    const full = [...states].some((s) => s && s !== "cancelled");
    console.log(`  ${basename(f)} (${rows.length} rows${full ? ", all statuses" : ", cancelled only"})`);
    for (const r of rows) {
      const staff = String(r.staff_member_name || "").trim();
      if (exclude.has(staff)) continue;
      const startMs = toMs(r.start_at);
      if (startMs == null || startMs > lastMs) continue;
      const row = {
        id: r.id, staff, startMs, ym: ymOf(startMs),
        bookedMs: toMs(r.booked_at), cancelledMs: toMs(r.cancelled_at),
        firstVisit: String(r.first_visit).toLowerCase() === "true",
        online: String(r.booked_online).toLowerCase() === "true",
        reason: r.cancelled_reason, state: r.state,
      };
      if (r.state === "cancelled") cancelled.set(r.id, row);
      if (full && ["arrived", "cancelled", "no_show", "rescheduled", "archived", "booked"].includes(r.state)) {
        outcomes.set(r.id, row); fullStatusMonths.add(row.ym);
      }
    }
  }
  const C = [...cancelled.values()];

  // ---- completed visits (denominator) from the monthly report ----
  const completedByMonth = {}, completedByWeekday = {};
  for (const d of monthly.segments["whole-clinic"].daily) {
    if (d.date > lastDate) continue;
    const ym = d.date.slice(0, 7);
    completedByMonth[ym] = (completedByMonth[ym] || 0) + (d.completed || 0);
  }
  const staffCompleted = {}; // name -> ym -> completed
  for (const [name, days] of Object.entries(monthly.practitionerDaily || {})) {
    const m = (staffCompleted[name] = {});
    for (const d of days) { if (d.date <= lastDate) m[d.date.slice(0, 7)] = (m[d.date.slice(0, 7)] || 0) + (d.completed || 0); }
  }

  // Months covered = first month with cancellation data → dataThrough.
  const firstMonth = C.map((c) => c.ym).sort()[0];
  const months = [];
  for (let m = firstMonth; m <= dataThrough; m = addMonths(m, 1)) months.push(m);

  // Periods: last 12 months vs the 12 before (by calendar month, ending dataThrough).
  const last12 = [addMonths(dataThrough, -11), dataThrough];
  const prior12 = [addMonths(dataThrough, -23), addMonths(dataThrough, -12)];
  const inP = (ym, [a, b]) => ym >= a && ym <= b;

  // ---- monthly series ----
  const monthlyRows = months.map((ym) => {
    const rs = C.filter((c) => c.ym === ym);
    const completed = completedByMonth[ym] || 0;
    const notice = { under24h: 0, d1to3: 0, d3to7: 0, over7d: 0, unknown: 0 };
    const reasons = {};
    for (const c of rs) {
      notice[noticeBucket((c.startMs - c.cancelledMs) / 36e5)]++;
      const b = reasonBucket(c.reason); reasons[b] = (reasons[b] || 0) + 1;
    }
    return {
      month: ym, cancelled: rs.length, completed,
      rate: rs.length + completed ? r1((100 * rs.length) / (rs.length + completed)) : null,
      newClient: rs.filter((c) => c.firstVisit).length,
      onlineBooked: rs.filter((c) => c.online).length,
      notice, reasons,
      medianNoticeHours: median(rs.map((c) => (c.startMs - c.cancelledMs) / 36e5).filter(Number.isFinite)),
    };
  });

  // ---- period summaries ----
  const summarize = (p) => {
    const rs = C.filter((c) => inP(c.ym, p));
    const completed = months.filter((m) => inP(m, p)).reduce((a, m) => a + (completedByMonth[m] || 0), 0);
    const notice = { under24h: 0, d1to3: 0, d3to7: 0, over7d: 0, unknown: 0 };
    const reasons = {};
    for (const c of rs) {
      notice[noticeBucket((c.startMs - c.cancelledMs) / 36e5)]++;
      const b = reasonBucket(c.reason); reasons[b] = (reasons[b] || 0) + 1;
    }
    const monthsIn = months.filter((m) => inP(m, p)).length;
    return {
      start: p[0], end: p[1], months: monthsIn,
      cancelled: rs.length, completed,
      rate: rs.length + completed ? r1((100 * rs.length) / (rs.length + completed)) : null,
      newClient: rs.filter((c) => c.firstVisit).length,
      notice, reasons,
      medianDaysBookedAhead: (() => { const v = median(rs.map((c) => (c.startMs - c.bookedMs) / 864e5).filter(Number.isFinite)); return v == null ? null : r1(v); })(),
    };
  };
  const periods = { last12: summarize(last12), prior12: summarize(prior12) };

  // ---- per staff ----
  const staffNames = [...new Set([...C.map((c) => c.staff), ...Object.keys(staffCompleted)])].filter((n) => n && !exclude.has(n));
  const staffRows = staffNames.map((name) => {
    const per = (p) => {
      const rs = C.filter((c) => c.staff === name && inP(c.ym, p));
      const completed = Object.entries(staffCompleted[name] || {}).filter(([m]) => inP(m, p)).reduce((a, [, v]) => a + v, 0);
      return {
        cancelled: rs.length, completed,
        rate: rs.length + completed ? r1((100 * rs.length) / (rs.length + completed)) : null,
        newClient: rs.filter((c) => c.firstVisit).length,
        under24h: rs.filter((c) => (c.startMs - c.cancelledMs) / 36e5 < 24).length,
      };
    };
    return { name, discipline: discipline(name), focus: focus.has(name), last12: per(last12), prior12: per(prior12) };
  }).filter((s) => s.last12.cancelled + s.last12.completed > 0)
    .sort((a, b) => b.last12.cancelled - a.last12.cancelled);

  // ---- day of week ----
  // Only from all-statuses exports: sales are dated by PURCHASE date, not appointment date, so
  // revenue-based "completed" lands on the wrong weekday. Here both sides are appointment rows:
  // rate = cancelled / (arrived + cancelled + no_show), by the weekday the appointment was for.
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const wdC = Array(7).fill(0), wdA = Array(7).fill(0);
  for (const o of outcomes.values()) {
    const i = new Date(o.startMs).getUTCDay();
    if (o.state === "cancelled") wdC[i]++;
    else if (o.state === "arrived" || o.state === "no_show") wdA[i]++;
  }
  const weekday = WD.map((label, i) => ({ day: label, cancelled: wdC[i], attended: wdA[i], rate: wdC[i] + wdA[i] ? r1((100 * wdC[i]) / (wdC[i] + wdA[i])) : null }))
    .filter((d) => d.cancelled + d.attended >= 20);

  // ---- new-client first visits: outcomes (only months covered by an all-statuses export) ----
  const fv = [...outcomes.values()].filter((o) => o.firstVisit);
  const outcomeCount = (rs) => {
    const t = { arrived: 0, cancelled: 0, no_show: 0, rescheduled: 0, other: 0 };
    rs.forEach((o) => { t[o.state in t ? o.state : "other"]++; });
    return { total: rs.length, ...t };
  };
  const ex = [...outcomes.values()].filter((o) => !o.firstVisit);
  const newClientOutcomes = {
    months: [...fullStatusMonths].sort(),
    newClients: outcomeCount(fv),
    existingClients: outcomeCount(ex),
  };

  // ---- lost clients (Unscheduled Client exports) ----
  let lost = null;
  const uFiles = filesIn(UNSCHED_DIR);
  if (uFiles.length) {
    console.log("Unscheduled-client files:");
    const rows = [];
    let asOf = null;
    for (const f of uFiles) {
      const dropped = sanitizeUnscheduled(f);
      console.log(`  ${basename(f)}${dropped.length ? ` → stripped ${dropped.length} column(s): ${dropped.join(", ")}` : ""}`);
      const m = basename(f).match(/as of (\d{4}-\d{2}-\d{2})/i);
      const fileAsOf = m ? m[1] : new Date(statSync(f).mtimeMs).toISOString().slice(0, 10);
      if (!asOf || fileAsOf > asOf) asOf = fileAsOf;
      for (const r of readRows(f)) {
        const staff = String(r["Staff Member"] || "").trim();
        if (exclude.has(staff)) continue;
        const ms = toMs(r["Last Visit Date"]);
        if (ms == null) continue;
        rows.push({ ym: ymOf(ms), staff, state: String(r["Last Visit State"] || "").trim() });
      }
    }
    const lm = [...new Set(rows.map((r) => r.ym))].sort().filter((m) => m <= dataThrough);
    const byMonth = lm.map((ym) => {
      const rs = rows.filter((r) => r.ym === ym);
      return { month: ym, total: rs.length, lastCancelled: rs.filter((r) => r.state === "cancelled").length, lastNoShow: rs.filter((r) => r.state === "no_show").length };
    });
    const byStaff = [...new Set(rows.map((r) => r.staff))].filter(Boolean).map((name) => {
      const rs = rows.filter((r) => r.staff === name);
      const lc = rs.filter((r) => r.state === "cancelled").length;
      return { name, discipline: discipline(name), total: rs.length, lastCancelled: lc, share: r1((100 * lc) / rs.length) };
    }).sort((a, b) => b.lastCancelled - a.lastCancelled);
    const all = rows.filter((r) => r.ym <= dataThrough);
    lost = {
      asOf, firstMonth: lm[0], lastMonth: lm.at(-1),
      total: all.length, lastCancelled: all.filter((r) => r.state === "cancelled").length,
      lastNoShow: all.filter((r) => r.state === "no_show").length,
      byMonth, byStaff,
    };
  } else {
    console.log("(no unscheduled-client files — lost-client section will be hidden)");
  }

  const out = {
    updatedAt: new Date().toISOString(),
    dataThrough, lastDataDate: lastDate,
    firstMonth, months: monthlyRows, periods, staff: staffRows, weekday,
    newClientOutcomes, lost,
    sourceFiles: { appointments: files.map((f) => basename(f)), unscheduled: uFiles.map((f) => basename(f)) },
  };
  writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + "\n");
  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`  ${C.length} cancellations · ${firstMonth} → ${dataThrough} · last 12 mo rate ${periods.last12.rate}% vs prior ${periods.prior12.rate}%`);
}

main();
