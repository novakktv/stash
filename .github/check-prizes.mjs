// Asks the public NS&I prize checker about one holder's number and writes the answers to prizes.enc,
// encrypted with the random STASH_PRIZE_KEY secret, which only the (encrypted) Stash app also holds.
// The same script checks a separate copy's holder (the friend's job in prizes.yml) with:
//   PRIZES_FILE / PRIZES_STATE  its own output files (prizes-friend.enc, prizes-friend-state.json)
//   SECRETS     the suffix of its secret names in messages (_FRIEND)
//   OPTIONAL    'true': skip with success while its secrets aren't set
// These logs are public: nothing here prints a holder's number, a result or an amount.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { webcrypto as crypto, createHmac } from 'node:crypto';

const SUF = String(process.env.SECRETS || ''), OUT = process.env.PRIZES_FILE || 'prizes.enc', STATE = process.env.PRIZES_STATE || 'prizes-state.json';
const OPTIONAL = process.env.OPTIONAL === 'true';
const holder = String(process.env.NSI_HOLDER || '').replace(/[\s-]/g, '').toUpperCase();
if (OPTIONAL && (!holder || !String(process.env.STASH_PRIZE_KEY || '').trim())) { console.log(`NSI_HOLDER${SUF} or STASH_PRIZE_KEY${SUF} isn’t set: skipping this check.`); process.exit(0); }
if (!/^[A-Z0-9]{4,20}$/.test(holder)) {
  console.log(holder ? `::error::The NSI_HOLDER${SUF} secret is not a valid holder number (4-20 letters or digits).`
    : `::error::No NSI_HOLDER${SUF} secret found. Add it under Settings > Secrets and variables > Actions > Repository secrets, named exactly NSI_HOLDER${SUF}.`);
  process.exit(1);
}
const prizeKey = String(process.env.STASH_PRIZE_KEY || '').trim();
if (!/^[A-Za-z0-9_-]{43}$/.test(prizeKey)) { console.log(`::error::No valid STASH_PRIZE_KEY${SUF} secret found. Add it under Settings > Secrets and variables > Actions > Repository secrets.`); process.exit(1); }
const force = process.env.FORCE === 'true';
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};

// Results are published around the 2nd working day; a month is "done" once NS&I's this-month answer is for this
// month (a late draw still shows last month's, so the next runs keep checking), or, if the answer names no month,
// once checked on or after the 3rd working day. Runs are scheduled on days 1-10 and the 15th.
const pad = n => String(n).padStart(2, '0');
const now = new Date(), ym = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;
function workingDay(n) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); let c = 0;
  for (;;) { const wd = d.getUTCDay(); const hol = d.getUTCMonth() === 0 && d.getUTCDate() === 1;
    if (wd && wd !== 6 && !hol && ++c === n) return d; d.setUTCDate(d.getUTCDate() + 1); }
}
if (!force && state.doneMonth === ym && now.getUTCDate() <= 10) { console.log('Already checked this month.'); process.exit(0); }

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

// Win notifications: STASH_PUSH is a setup code made by the app (Settings > Win Notifications): this phone's
// push subscription plus a VAPID key pair it generated. The message is end-to-end encrypted to the phone.
// Nothing about prizes is printed: these logs are public.
const pushCode = String(process.env.STASH_PUSH || '').trim();
async function push(msg) {
  if (!pushCode) return false;
  try {
    const c = JSON.parse(Buffer.from(pushCode, 'base64url').toString('utf8'));
    const webpush = (await import('web-push')).default;
    webpush.setVapidDetails('https://github.com', c.pub, c.priv);
    await webpush.sendNotification(c.s, JSON.stringify(msg), { TTL: 3 * 86400, urgency: 'high' });
    console.log('Notification sent.');
    return true;
  } catch (e) { console.log(`Notification not sent (${e.statusCode === 404 || e.statusCode === 410 ? 'the phone unsubscribed: make a new setup code in the app' : e.statusCode ? 'push service said ' + e.statusCode : `bad STASH_PUSH${SUF} secret`}).`); return false; }
}
if (process.env.TEST_PUSH === 'true') {
  const sent = await push({ title: 'Stash', body: 'Notifications are working. You’ll hear from Stash when you win on Premium Bonds.', tag: 'test' });
  if (!pushCode) console.log(`${OPTIONAL ? '' : '::error::'}No STASH_PUSH${SUF} secret found. Make a setup code in the app (Settings > Win Notifications) and add it as the secret STASH_PUSH${SUF}.`);
  process.exit(sent || (OPTIONAL && !pushCode) ? 0 : 1);
}

const results = {};
for (const p of ['this_month', 'last_six_month', 'unclaimed_prize']) { results[p] = await ask(p); await new Promise(r => setTimeout(r, 1500)); }
// NS&I down or slow: a scheduled run just waits for the next one (no red run five times a day); a manual run fails
if (results.this_month.error && results.last_six_month.error) { console.log(`${force ? '::error::' : '::warning::'}NS&I could not be reached; will try again at the next scheduled run.`); process.exit(force ? 1 : 0); }
if (results.this_month.holder_number === 'is invalid') console.log(`NS&I says the holder’s number is invalid. Check the NSI_HOLDER${SUF} secret.`);

const body = JSON.stringify(results);
const hash = createHmac('sha256', prizeKey).update(holder + body).digest('hex');
// which draw NS&I's this-month answer is for: a dated row, else its header or tagline ("December 2026" or "2026-12")
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = t => { t = String(t || ''); let m = /(\d{4})-(\d{2})/.exec(t); if (m) return `${m[1]}-${m[2]}`; m = /([a-z]+)\s+(\d{4})/i.exec(t); const i = m ? MON.indexOf(m[1].slice(0, 3).toLowerCase()) : -1; return i >= 0 ? `${m[2]}-${pad(i + 1)}` : null; };
const tm = results.this_month, drawMonth = tm.error ? null : [...(tm.history || []).map(h => h && h.date), tm.header, tm.tagline].map(monthOf).find(Boolean) || null;
const done = tm.error ? state.doneMonth : drawMonth ? (drawMonth === ym ? ym : state.doneMonth) : now >= workingDay(3) ? ym : state.doneMonth;
if (hash === state.hash && done === state.doneMonth) { console.log('No change.'); process.exit(0); }

// a win in this month's draw that hasn't been announced yet: notify (marker is keyed, so the public state file says nothing)
const wins = (tm.error || (drawMonth && drawMonth !== ym) ? [] : tm.history || []).filter(h => h && !(String(h.prize) === '0' && String(h.bond_number) === '0'))
  .map(h => Math.round(parseFloat(String(h.prize).replace(/[^0-9.]/g, '')) * 100) / 100).filter(a => a > 0);
const total = wins.reduce((a, b) => a + b, 0);
const mark = createHmac('sha256', prizeKey).update(`push:${ym}:${total}`).digest('hex').slice(0, 24);
let pushed = state.pushed;
if (total > 0 && pushed !== mark && pushCode) {
  const money = '£' + total.toLocaleString('en-GB', { minimumFractionDigits: total % 1 ? 2 : 0, maximumFractionDigits: 2 });
  if (await push({ title: 'You won on Premium Bonds! 🎉', body: `${money} in the ${now.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })} draw. It’s been added to your savings in Stash.`, tag: 'win-' + ym })) pushed = mark;
}

const key = await crypto.subtle.importKey('raw', Buffer.from(prizeKey, 'base64url'), 'AES-GCM', false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const plain = JSON.stringify({ v: 1, checkedAt: now.toISOString(), results });
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
writeFileSync(OUT, Buffer.concat([Buffer.from(iv), Buffer.from(ct)]));
writeFileSync(STATE, JSON.stringify({ hash, doneMonth: done, updated: now.toISOString().slice(0, 10), ...(pushed ? { pushed } : {}) }, null, 2) + '\n');
console.log('Saved results.');
