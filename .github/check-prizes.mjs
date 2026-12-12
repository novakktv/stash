// Asks the public NS&I prize checker about one holder's number and writes the answers to prizes.enc,
// encrypted with a key derived from that holder's number, so only the holder's own Stash app can read them.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { webcrypto as crypto, createHmac } from 'node:crypto';

const holder = String(process.env.NSI_HOLDER || '').replace(/[\s-]/g, '').toUpperCase();
if (!/^[A-Z0-9]{4,20}$/.test(holder)) {
  console.log(holder ? '::error::The NSI_HOLDER secret is not a valid holder number (4-20 letters or digits).'
    : '::error::No NSI_HOLDER secret found. Add it under Settings > Secrets and variables > Actions > Repository secrets, named exactly NSI_HOLDER.');
  process.exit(1);
}
const prizeKey = String(process.env.STASH_PRIZE_KEY || '').trim();
if (!/^[A-Za-z0-9_-]{43}$/.test(prizeKey)) { console.log('::error::No valid STASH_PRIZE_KEY secret found. Add it under Settings > Secrets and variables > Actions > Repository secrets.'); process.exit(1); }
const force = process.env.FORCE === 'true';
const STATE = 'prizes-state.json';
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};

// Results are published around the 2nd working day; a month is "done" once checked on or after the 3rd.
const pad = n => String(n).padStart(2, '0');
const now = new Date(), ym = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;
function workingDay(n) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); let c = 0;
  for (;;) { const wd = d.getUTCDay(); const hol = d.getUTCMonth() === 0 && d.getUTCDate() === 1;
    if (wd && wd !== 6 && !hol && ++c === n) return d; d.setUTCDate(d.getUTCDate() + 1); }
}
if (!force && state.doneMonth === ym && now.getUTCDate() <= 7) { console.log('Already checked this month.'); process.exit(0); }

async function ask(period) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch('https://www.nsandi.com/premium-bonds-have-i-won-ajax', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
        body: new URLSearchParams({ field_premium_bond_number: holder, field_premium_bond_period: period }),
        signal: AbortSignal.timeout(20000),
      });
      const text = await r.text();
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = JSON.parse(text);
      if (!d || !Array.isArray(d.history)) throw new Error('unexpected reply');
      return d;
    } catch (e) {
      console.log(`Request ${attempt} failed (${e.message})`);
      if (attempt === 3) return { error: String(e.message || e) };
      await new Promise(r => setTimeout(r, 4000 * attempt));
    }
  }
}

const results = {};
for (const p of ['this_month', 'last_six_month', 'unclaimed_prize']) { results[p] = await ask(p); await new Promise(r => setTimeout(r, 1500)); }
if (results.this_month.error && results.last_six_month.error) { console.log('NS&I could not be reached; will try again at the next scheduled run.'); process.exit(1); }
if (results.this_month.holder_number === 'is invalid') console.log('NS&I says the holder’s number is invalid. Check the NSI_HOLDER secret.');

const body = JSON.stringify(results);
const hash = createHmac('sha256', prizeKey).update(holder + body).digest('hex');
const done = now >= workingDay(3) ? ym : state.doneMonth;
if (hash === state.hash && done === state.doneMonth) { console.log('No change.'); process.exit(0); }

const key = await crypto.subtle.importKey('raw', Buffer.from(prizeKey, 'base64url'), 'AES-GCM', false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const plain = JSON.stringify({ v: 1, checkedAt: now.toISOString(), results });
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
writeFileSync('prizes.enc', Buffer.concat([Buffer.from(iv), Buffer.from(ct)]));
writeFileSync(STATE, JSON.stringify({ hash, doneMonth: done, updated: now.toISOString().slice(0, 10) }, null, 2) + '\n');
console.log('Saved results.');
