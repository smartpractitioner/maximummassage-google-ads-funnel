// Accessibility audit for a client website: runs axe-core (WCAG 2.0/2.1/2.2 A + AA + best practice)
// on every URL in the site's sitemap, at desktop and phone width, and prints a summary per rule.
//
// Usage (from the repo root; nothing is added to package.json, so the Cloudflare build is unaffected):
//   npm i --no-save axe-core puppeteer-core
//   node scripts/a11y-audit.mjs https://www.example.com            # live site
//   node scripts/a11y-audit.mjs http://127.0.0.1:8767 https://www.example.com/sitemap.xml   # local preview, live sitemap
//
// Writes a11y-audit.json next to where you run it (gitignore-friendly; don't commit client results).
// Needs a local Chrome or Edge install (puppeteer-core does not download a browser).
// See docs/sop-website-accessibility-legal-check.md for how to read and act on the results.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const base = (process.argv[2] || '').replace(/\/$/, '');
if (!base) { console.error('Usage: node scripts/a11y-audit.mjs <site-base-url> [sitemap-url]'); process.exit(1); }
const sitemapUrl = process.argv[3] || base + '/sitemap.xml';
const browserPath = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find(p => fs.existsSync(p));
if (!browserPath) { console.error('No Chrome/Edge found; edit browserPath in this script.'); process.exit(1); }

const xml = await (await fetch(sitemapUrl)).text();
const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
if (!paths.length) { console.error('No URLs found in', sitemapUrl); process.exit(1); }

const browser = await puppeteer.launch({ executablePath: browserPath, headless: 'new' });
const rules = {};
for (const path of paths) {
  for (const [width, height, label] of [[1366, 900, 'desktop'], [390, 844, 'phone']]) {
    const page = await browser.newPage();
    await page.setViewport({ width, height });
    await page.goto(base + path, { waitUntil: 'networkidle2', timeout: 60000 });
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => (await window.axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    })).violations.map(v => ({
      id: v.id, impact: v.impact, help: v.help, tags: v.tags.filter(t => t.startsWith('wcag')),
      nodes: v.nodes.map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 160), why: (n.failureSummary || '').slice(0, 240) })),
    })));
    for (const v of violations) {
      const r = (rules[v.id] ??= { id: v.id, impact: v.impact, help: v.help, tags: v.tags, elements: 0, pages: new Set(), examples: [] });
      r.elements += v.nodes.length;
      r.pages.add(`${path} (${label})`);
      for (const n of v.nodes) if (r.examples.length < 4) r.examples.push({ page: path, ...n });
    }
    await page.close();
  }
}
await browser.close();

const out = Object.values(rules).sort((a, b) => b.elements - a.elements).map(r => ({ ...r, pages: [...r.pages] }));
fs.writeFileSync('a11y-audit.json', JSON.stringify({ base, checked: paths.length, rules: out }, null, 1));
console.log(`Checked ${paths.length} pages x 2 widths on ${base}\n`);
if (!out.length) console.log('No issues found.');
for (const r of out) {
  console.log(`## ${r.id} [${r.impact}] ${r.tags.join(',')}: ${r.help}`);
  console.log(`   ${r.elements} elements on ${r.pages.length} page-views`);
  for (const e of r.examples) console.log(`   - ${e.page} | ${e.html.replace(/\s+/g, ' ')}`);
  console.log();
}
console.log('Full detail: a11y-audit.json');
