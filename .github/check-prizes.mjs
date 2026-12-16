// Asks the public NS&I prize checker about each holder's number and writes the answers to prizes.enc, encrypted with
// the random STASH_PRIZE_KEY secret, which only the (encrypted) Stash app also holds.
// Holder's numbers come from:
//   - the numbers the app saved (Settings → Premium Bonds): encrypted with a key derived from the prize key and kept on
//     glasses-apps (?action=backup&kind=holders); only the prize key reads them
//   - and/or the NSI_HOLDER secret: one or more numbers, separated by commas, spaces or new lines
// The file is version 2: {v:2, checkedAt, holders: {HMAC(prize key, "holder:"+number): answers}, results: <the first
// holder's answers, for older copies of the app>}. Draw dates and NS&I's answers are read by draws.js, a copy of the
// app's js/draws.js, so the app and this check agree on when a month is in.
// The same script checks a separate copy's holders (the friend's job in prizes.yml) with:
//   PRIZES_FILE / PRIZES_STATE  its own output files (prizes-friend.enc, prizes-friend-state.json)
//   SECRETS     the suffix of its secret names in messages (_FRIEND)
//   OPTIONAL    'true': skip with success while it isn't set up (no prize key, or no numbers yet)
// These logs are public: every line printed is fixed text. Nothing here prints a holder's number, a result, an
// amount or anything NS&I sent (not even a digit).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { webcrypto as crypto, createHmac, hkdfSync, createDecipheriv } from 'node:crypto';

await import('./draws.js');
const D = globalThis.StashDraws;
const SUF = String(process.env.SECRETS || ''), OUT = process.env.PRIZES_FILE || 'prizes.enc', STATE = process.env.PRIZES_STATE || 'prizes-state.json';
const OPTIONAL = process.env.OPTIONAL === 'true', force = process.env.FORCE === 'true';
const HOLDERS_URL = process.env.HOLDERS_URL || 'https://glasses-apps.vercel.app/api/stash?action=backup&kind=holders';
const DAY = 864e5, WAIT = process.env.TEST_FAST === '1' ? 0 : 1; // TEST_FAST: tests only (no pauses)
const clean = h => String(h || '').replace(/[\s-]+/g, '').toUpperCase();
const valid = h => /^[A-Z0-9]{9,12}$/.test(h) && (h.match(/\d/g) || []).length >= 8;

const prizeKey = String(process.env.STASH_PRIZE_KEY || '').trim();
if (!prizeKey && OPTIONAL) { console.log(`STASH_PRIZE_KEY${SUF} isn’t set: skipping this check.`); process.exit(0); }
if (!/^[A-Za-z0-9_-]{43}$/.test(prizeKey)) { console.log(`::error::No valid STASH_PRIZE_KEY${SUF} secret found. Add it under Settings > Secrets and variables > Actions > Repository secrets.`); process.exit(1); }
const raw = Buffer.from(prizeKey, 'base64url');
const hmac = msg => createHmac('sha256', raw).update(msg).digest('hex');
// A damaged state file must not stop the check: start again from nothing (it only holds dates and hashes).
let state = {};
try { if (existsSync(STATE)) { const s = JSON.parse(readFileSync(STATE, 'utf8')); if (s && typeof s === 'object' && !Array.isArray(s)) state = s; } }
catch { console.log('::warning::The state file couldn’t be read; starting it again.'); }

const now = process.env.STASH_NOW ? new Date(process.env.STASH_NOW) : new Date(), ym = D.ymOf(now); // STASH_NOW: tests only

// Win notifications: STASH_PUSH is a setup code made by the app (Settings > Win Notifications): this phone's
// push subscription plus a VAPID key pair it generated. The message is end-to-end encrypted to the phone. The same
// secret gets the monthly "review is ready" notification (below); go: 'home' makes it open Portfolio.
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
  } catch (e) {
    const why = e?.code === 'ERR_MODULE_NOT_FOUND' ? 'the push library isn’t installed' : e?.statusCode === 404 || e?.statusCode === 410 ? 'the phone unsubscribed: make a new setup code in the app' : e?.statusCode ? 'the push service refused it' : `bad STASH_PUSH${SUF} secret`;
    console.log(`Notification not sent (${why}).`); return false;
  }
}
if (process.env.TEST_PUSH === 'true') {
  const sent = await push({ title: 'Stash', body: 'Notifications are working. You’ll hear from Stash when you win on Premium Bonds.', tag: 'test' });
  if (!pushCode) console.log(`${OPTIONAL ? '' : '::error::'}No STASH_PUSH${SUF} secret found. Make a setup code in the app (Settings > Win Notifications) and add it as the secret STASH_PUSH${SUF}.`);
  process.exit(sent || (OPTIONAL && !pushCode) ? 0 : 1);
}
// Month in Review: early in each month one notification that last month's review is ready in the app (js/review.js
// works it out on the phone; the card shows the 1st to the 8th). Only with a push secret, so only for whoever turned
// on notifications, and generic: the month's name and no figure (nothing here can read the app's data). Sent on the
// 1st, or the 2nd or 3rd if GitHub's schedule ran late, once: the marker is keyed (the public state file says
// nothing) and saved straight away, so a run that stops early below still keeps it. Only once results have been
// saved before (save.sh needs the results file to commit the state file, else the marker would be lost).
if (pushCode && now.getDate() <= 3 && existsSync(OUT)) {
  const rmark = hmac(`review:${ym}`).slice(0, 24);
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12).toLocaleString('en-GB', { month: 'long' });
  if (state.reviewed !== rmark && await push({ title: 'Stash', body: `Your ${last} review is ready.`, tag: 'review-' + ym, go: 'home' })) {
    state.reviewed = rmark;
    try { writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n'); } catch { console.log('::warning::The state file couldn’t be written.'); }
  }
}
if (!force && state.doneMonth === ym && now.getDate() <= 10) { console.log('Already checked this month.'); process.exit(0); }

/* ---------- the holder's numbers ---------- */
const fromSecret = String(process.env.NSI_HOLDER || '').split(/[,;\n\r]+|\s{2,}/).map(clean).filter(Boolean);
if (fromSecret.some(h => !valid(h))) console.log(`::warning::Something in the NSI_HOLDER${SUF} secret isn’t a holder’s number (ten or eleven letters and digits); it was skipped.`);
// the app's list: null when it couldn't be read (so this run changes nothing), [] when the app never saved one
async function fromApp() {
  try {
    const r = await fetch(HOLDERS_URL, { headers: { 'X-Backup-Auth': hmac('holders-auth'), Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return [];
    if (!r.ok) throw new Error('http');
    const j = await r.json(), buf = Buffer.from(String(j?.blob || ''), 'base64');
    if (buf.length < 29) throw new Error('short');
    const key = Buffer.from(hkdfSync('sha256', raw, Buffer.from('stash-holders-v1'), Buffer.from('holders'), 32));
    const dc = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12)); dc.setAuthTag(buf.subarray(buf.length - 16));
    const d = JSON.parse(Buffer.concat([dc.update(buf.subarray(12, buf.length - 16)), dc.final()]).toString('utf8'));
    return (Array.isArray(d?.list) ? d.list : []).map(clean).filter(valid);
  } catch { return null; }
}
const app = await fromApp();
if (app === null) console.log('::warning::The holder’s numbers saved by the app couldn’t be read just now.');
const holders = [...new Set([...fromSecret.filter(valid), ...(app || [])])].slice(0, 20);
if (!holders.length) {
  if (app === null) { console.log(`${force ? '::error::' : ''}Nothing checked; will try again at the next scheduled run.`); process.exit(force ? 1 : 0); }
  const how = `Add a holder’s number in the app (Settings → Premium Bonds), or as the secret NSI_HOLDER${SUF}.`;
  if (OPTIONAL) { console.log(`No holder’s numbers yet: skipping this check. ${how}`); process.exit(0); }
  console.log(`::error::No holder’s numbers found. ${how}`); process.exit(1);
}
console.log(holders.length === 1 ? 'Checking one holder’s number.' : 'Checking each holder’s number.');

/* ---------- bank holidays ---------- */
// draws.js bundles a copy of gov.uk's England and Wales list; the newest one comes from gov.uk itself (a short wait,
// and the bundled list and standing rules if it doesn't answer). Fixed text only in the logs.
const HOLIDAYS_URL = 'https://www.gov.uk/bank-holidays.json';
try {
  const r = await fetch(HOLIDAYS_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw 0;
  const took = D.setHolidays(D.parseGovUk(await r.json()), Date.now());
  console.log(took ? 'Bank holidays read from gov.uk.' : 'Bank holidays: gov.uk’s list didn’t check out; using the copy in draws.js.');
} catch { console.log('Bank holidays: gov.uk not reached; using the copy in draws.js.'); }

/* ---------- NS&I ---------- */
// Errors are fixed text: a reply that isn't JSON must never reach the logs (it can echo the number back).
async function ask(holder, period) {
  let why = 'NS&I could not be reached';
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
      if (!r.ok) { why = 'NS&I answered with an error'; throw 0; }
      let d; try { d = JSON.parse(text); } catch { why = 'NS&I sent a page instead of results'; throw 0; }
      if (d && typeof d === 'object' && d.holder_number === 'is invalid') return { invalid: true, holder_number: 'is invalid', history: [] };
      if (!D.usable(d)) { why = 'NS&I sent an unexpected reply'; throw 0; }
      return d;
    } catch (e) {
      if (e !== 0) why = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'NS&I took too long to answer' : 'NS&I could not be reached';
      console.log(`A request failed (${why}); ${attempt < 3 ? 'retrying' : 'giving up for now'}.`);
      if (attempt < 3) await new Promise(r => setTimeout(r, 4000 * attempt * WAIT));
    }
  }
  return { error: why };
}
const answers = {};
for (const h of holders) {
  const r = {};
  for (const p of ['this_month', 'last_six_month', 'unclaimed_prize']) { r[p] = await ask(h, p); await new Promise(z => setTimeout(z, 1500 * WAIT)); }
  answers[h] = r;
}
const invalid = holders.filter(h => answers[h].this_month.invalid || answers[h].last_six_month.invalid);
const answered = holders.filter(h => !invalid.includes(h) && (D.usable(answers[h].this_month) || D.usable(answers[h].last_six_month)));
if (invalid.length) console.log(`::warning::NS&I didn’t recognise ${invalid.length === 1 && holders.length === 1 ? 'the' : 'a'} holder’s number. Check the numbers in the app (Settings → Premium Bonds)${fromSecret.length ? ` and the NSI_HOLDER${SUF} secret` : ''}.`);

// NS&I down or slow: a scheduled run waits for the next one; it goes red (so GitHub emails) once this month's
// results are missing and NS&I hasn't answered for three days, and a manual run fails at once.
if (!answered.length && !invalid.length) {
  const last = Date.parse(state.lastOk || state.updated || '') || 0, stale = state.doneMonth !== ym && last && now - last > 3 * DAY;
  console.log(`${force || stale ? '::error::' : '::warning::'}NS&I could not be reached${stale ? ' for three days' : ''}; will try again at the next scheduled run.`);
  process.exit(force || stale ? 1 : 0);
}

/* ---------- the file ---------- */
const ids = {}; for (const h of holders) ids[h] = hmac('holder:' + h).slice(0, 32);
const byId = {}; for (const h of holders) byId[ids[h]] = answers[h];
const body = JSON.stringify(Object.keys(byId).sort().map(k => [k, byId[k]]));
const hash = hmac('state:' + body);
// done once NS&I's this-month answer is for this month for every holder it answered for
const done = answered.length && answered.every(h => D.monthDone(answers[h].this_month, now)) ? ym : state.doneMonth;
const lateMsg = () => { if (now.getDate() >= 15 && done !== ym) { console.log('::error::This month’s results still aren’t in for every holder. Check the prize checker on nsandi.com.'); return 1; } return 0; };
if (hash === state.hash && done === state.doneMonth) { console.log('No change.'); process.exit(lateMsg()); }

// a win in this month's draw that hasn't been announced yet: notify (the marker is keyed, so the public state file
// says nothing; it's saved with the results, and save.sh keeps this run's copy when it meets another)
const wins = answered.flatMap(h => { const tm = answers[h].this_month; return D.usable(tm) && D.drawMonth(tm) === ym ? D.entries(tm).filter(e => !e.month || e.month === ym) : []; });
const total = Math.round(wins.reduce((a, e) => a + e.amount, 0) * 100) / 100;
const mark = hmac(`push:${ym}:${total}`).slice(0, 24);
let pushed = state.pushed;
if (total > 0 && pushed !== mark && pushCode) {
  const money = '£' + total.toLocaleString('en-GB', { minimumFractionDigits: total % 1 ? 2 : 0, maximumFractionDigits: 2 });
  if (await push({ title: 'You won on Premium Bonds! 🎉', body: `${money} in the ${now.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })} draw. It’s been added to your savings in Stash.`, tag: 'win-' + ym })) pushed = mark;
}

const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const first = answers[holders[0]];
const plain = JSON.stringify({ v: 2, checkedAt: now.toISOString(), holders: byId, results: first });
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
writeFileSync(OUT, Buffer.concat([Buffer.from(iv), Buffer.from(ct)]));
writeFileSync(STATE, JSON.stringify({ hash, doneMonth: done, updated: now.toISOString().slice(0, 10), lastOk: answered.length ? now.toISOString().slice(0, 10) : state.lastOk, ...(pushed ? { pushed } : {}), ...(state.reviewed ? { reviewed: state.reviewed } : {}) }, null, 2) + '\n');
console.log('Saved results.');
process.exit(lateMsg());
