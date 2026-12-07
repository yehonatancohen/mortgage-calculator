#!/usr/bin/env node
/**
 * Updates `policyRate` in `data/rates.json` from the Bank of Israel official JSON endpoint:
 *   https://www.boi.org.il/PublicApi/GetInterest
 *   -> { currentInterest: 3.25, nextInterestDate: "2027-01-04T00:00:00Z", lastPublishedDate: "2026-11-23T15:59:58.253Z" }
 *
 * Sanity guards (matching tachles-content/server/boi.mjs):
 * - Rate must be finite, between 0 and 20, in 0.05/0.25 percentage-point increments, and within ±2pp of the stored rate.
 * - `nextDecision` must be strictly after `decided`.
 * - No-ops cleanly (exit 0) when `decided`, `nextDecision`, and `value` already match `data/rates.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GET_INTEREST = 'https://www.boi.org.il/PublicApi/GetInterest';
const RATES_PATH = fileURLToPath(new URL('../data/rates.json', import.meta.url));

function toIsraelDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date from BOI: ${iso}`);
  // Format YYYY-MM-DD in Asia/Jerusalem so 22:00Z..23:59Z UTC timestamps land on the right IL calendar day.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function ddmmyyyy(ymd) {
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const rates = JSON.parse(fs.readFileSync(RATES_PATH, 'utf8'));
  const prev = rates.policyRate;
  if (!prev) throw new Error('policyRate block missing in data/rates.json');

  const res = await fetch(GET_INTEREST, {
    headers: { accept: 'application/json', 'user-agent': 'tachles-mashkanta-rate-updater/1.0' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`BOI GetInterest HTTP ${res.status}`);
  const payload = await res.json();

  const rate = Number(payload.currentInterest);
  const decided = toIsraelDate(payload.lastPublishedDate);
  const nextDecision = String(payload.nextInterestDate ?? '').slice(0, 10);

  if (!Number.isFinite(rate) || rate < 0 || rate > 20 || Math.round(rate * 100) % 5 !== 0) {
    throw new Error(`Implausible BOI rate: ${payload.currentInterest}`);
  }
  if (Math.abs(rate - Number(prev.value)) > 2) {
    throw new Error(`Rate jump > 2pp (${prev.value}% -> ${rate}%): refusing automatic update`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDecision) || !(nextDecision > decided)) {
    throw new Error(`Announcement not finalized yet (decided=${decided}, nextDecision=${nextDecision})`);
  }

  if (prev.value === rate && prev.decided === decided && prev.nextDecision === nextDecision) {
    console.log(`BOI policyRate unchanged: ${rate}% (decided ${decided}, next ${nextDecision})`);
    return;
  }

  const today = toIsraelDate(new Date().toISOString());
  const delta = Math.round((rate - Number(prev.value)) * 100) / 100;
  const action =
    prev.decided === decided
      ? `rate at ${rate}%`
      : delta === 0
        ? `rate left unchanged at ${rate}%`
        : delta > 0
          ? `rate raised by ${delta}pp to ${rate}%`
          : `rate cut by ${Math.abs(delta)}pp to ${rate}%`;

  // Verify whether BOI's standard press-release URL (`dd-mm-yy`) already resolves; otherwise cite PublicApi/BOI page.
  const [yy, mm, dd] = decided.split('-');
  const prUrl = `https://www.boi.org.il/publications/pressreleases/${dd}-${mm}-${yy.slice(2)}/`;
  let source = 'https://www.boi.org.il/roles/monetary-policy/interest-rate-announcements/';
  try {
    const pr = await fetch(prUrl, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(8_000) });
    if (pr.ok) source = prUrl;
  } catch {
    /* keep monetary-policy announcements hub URL */
  }

  rates.policyRate = {
    ...prev,
    value: rate,
    decided,
    nextDecision,
    source,
    lastUpdated: today,
    note: `Monetary Committee decision of ${ddmmyyyy(decided)}: ${action}. Next decision announced for ${nextDecision.split('-').reverse().join('.')}. Prime = this + 1.5 points (Israeli banking convention).`,
  };

  if (dryRun) {
    console.log('Dry run — would update policyRate to:', JSON.stringify(rates.policyRate, null, 2));
    return;
  }

  fs.writeFileSync(RATES_PATH, JSON.stringify(rates, null, 2) + '\n');
  console.log(`Updated policyRate: ${prev.value}% (${prev.decided}) -> ${rate}% (${decided}, next ${nextDecision})`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=true\nrate=${rate}\ndecided=${decided}\n`);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
