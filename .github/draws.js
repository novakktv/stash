/* draws: Premium Bonds draw dates and NS&I answers, shared word for word by the app (js/bonds.js, js/bonds-winnings.js)
 * and the GitHub prize check (build/github/.github/draws.js is an exact copy that check-prizes.mjs loads;
 * tests/bonds/draws.js fails if the two differ). Plain script: in the app it sets window.StashDraws; in Node it is
 * also module.exports. No storage, no network: the callers fetch and pass lists in with setHolidays().
 *
 * Dates: the draw is on the 1st working day of the month and results are out from the 2nd. Working days skip
 * weekends and England and Wales bank holidays. For each year the newest published list wins:
 *   1. GOVUK below, a copy of gov.uk's bank-holidays.json bundled with the code (read at 0, so anything fetched wins);
 *   2. lists passed to setHolidays(years, readAt): the app's device-only cache (stash.hol) and the glasses server's
 *      ?action=holidays (glasses-apps apps/wallet-tracker/api/_lib/stash/holidays.ts, a validated, KV-kept copy of
 *      gov.uk's list), and in the prize check gov.uk itself. A year's list replaces the year as a whole (gov.uk moves
 *      holidays, e.g. VE Day 2020), only when it passes validYear() and is not older than the one in use; a year the
 *      fetched list lacks keeps its bundled or cached list, never dropped;
 *   3. beyond every published year: the standing rules (New Year, Good Friday, Easter Monday, early May, spring,
 *      summer, Christmas, Boxing Day, with weekend substitutes), plus one-off changes in EXTRA.
 * Nothing here has an end date: any year works (tests/bonds/draws.js checks 2019-2035 and runs with the clock in
 * 2029 and 2031). Calendar dates are read with local getters: the app runs in the UK and GitHub Actions runs in UTC.
 */
(function (g) {
  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`; // m is 0-based
  // gov.uk bank-holidays.json, England and Wales (copied December 2026)
  const GOVUK = {
    2019: ['01-01', '04-19', '04-22', '05-06', '05-27', '08-26', '12-25', '12-26'],
    2020: ['01-01', '04-10', '04-13', '05-08', '05-25', '08-31', '12-25', '12-28'],
    2021: ['01-01', '04-02', '04-05', '05-03', '05-31', '08-30', '12-27', '12-28'],
    2022: ['01-03', '04-15', '04-18', '05-02', '06-02', '06-03', '08-29', '09-19', '12-26', '12-27'],
    2023: ['01-02', '04-07', '04-10', '05-01', '05-08', '05-29', '08-28', '12-25', '12-26'],
    2024: ['01-01', '03-29', '04-01', '05-06', '05-27', '08-26', '12-25', '12-26'],
    2025: ['01-01', '04-18', '04-21', '05-05', '05-26', '08-25', '12-25', '12-26'],
    2026: ['01-01', '04-03', '04-06', '05-04', '05-25', '08-31', '12-25', '12-28'],
    2027: ['01-01', '03-26', '03-29', '05-03', '05-31', '08-30', '12-27', '12-28']
  };
  // one-off changes for years with no published list (only the standing rules): { 2029: { add: ['06-04'], drop: ['05-28'] } }
  const EXTRA = {};

  // Easter Sunday (Gregorian, anonymous algorithm): [month 0-based, day]
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const gg = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - gg + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return [Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1];
  }
  const dow = (y, m, d) => new Date(Date.UTC(y, m, d)).getUTCDay();
  const shift = (y, m, d, n) => { const t = new Date(Date.UTC(y, m, d + n)); return iso(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); };
  const firstMon = (y, m) => { const w = dow(y, m, 1); return 1 + ((8 - w) % 7); };
  const lastMon = (y, m) => { const n = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), w = dow(y, m, n); return n - ((w + 6) % 7); };
  // the standing rules
  function rules(y) {
    const out = [];
    const ny = dow(y, 0, 1); out.push(iso(y, 0, ny === 6 ? 3 : ny === 0 ? 2 : 1));
    const [em, ed] = easter(y); out.push(shift(y, em, ed, -2), shift(y, em, ed, 1));
    out.push(iso(y, 4, firstMon(y, 4)), iso(y, 4, lastMon(y, 4)), iso(y, 7, lastMon(y, 7)));
    const xw = dow(y, 11, 25); // Christmas: Sat -> Mon 27 + Tue 28; Sun -> Mon 26 + Tue 27; Fri -> Boxing Day Mon 28
    if (xw === 6) out.push(iso(y, 11, 27), iso(y, 11, 28));
    else if (xw === 0) out.push(iso(y, 11, 26), iso(y, 11, 27));
    else if (xw === 5) out.push(iso(y, 11, 25), iso(y, 11, 28));
    else out.push(iso(y, 11, 25), iso(y, 11, 26));
    return out;
  }
  const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  // A year's published list ('MM-DD' strings) when it is a whole, believable England and Wales year, else null:
  // 6-13 real, distinct dates, with one in January and one in December (a complete year), and Good Friday and
  // Easter Monday (never moved; a list without them is not England and Wales's, or was misread).
  function validYear(y, list) {
    y = +y;
    if (!Number.isInteger(y) || y < 2000 || y > 2199 || !Array.isArray(list) || list.length < 6 || list.length > 13) return null;
    const out = [...new Set(list.map(String))].sort();
    if (out.length !== list.length) return null;
    for (const d of out) {
      if (!MMDD.test(d)) return null;
      const m = +d.slice(0, 2) - 1, t = new Date(Date.UTC(y, m, +d.slice(3)));
      if (t.getUTCMonth() !== m) return null; // 02-30 and the like
    }
    const [em, ed] = easter(y), mmdd = x => x.slice(5);
    if (!out.some(d => d.startsWith('01-')) || !out.some(d => d.startsWith('12-'))) return null;
    if (!out.includes(mmdd(shift(y, em, ed, -2))) || !out.includes(mmdd(shift(y, em, ed, 1)))) return null;
    return out;
  }
  // gov.uk's bank-holidays.json → { year: ['MM-DD', …] } for England and Wales; a year with any malformed event is
  // left out whole (setHolidays still checks each year with validYear)
  function parseGovUk(j) {
    const ev = j && typeof j === 'object' && j['england-and-wales'] && j['england-and-wales'].events, out = {}, bad = new Set();
    if (!Array.isArray(ev)) return out;
    for (const e of ev) {
      const m = /^(\d{4})-(\d{2}-\d{2})$/.exec(e && typeof e === 'object' ? String(e.date) : '');
      if (!m) { const y = /^(\d{4})-/.exec(e && e.date); if (y) bad.add(y[1]); continue; }
      (out[m[1]] = out[m[1]] || []).push(m[2]);
    }
    for (const y of bad) delete out[y];
    return out;
  }
  // the published list in use for each year: { list, at } (at = when it was read, 0 for the bundled copy)
  const known = {};
  for (const y of Object.keys(GOVUK)) known[y] = { list: GOVUK[y], at: 0 };
  const cache = {};
  // Merge published lists in: { year: ['MM-DD', …] } read at `at` (ms). A valid year replaces the one in use unless
  // that was read later; years it lacks are kept. Returns how many years it took.
  function setHolidays(years, at) {
    let n = 0; at = +at || 0;
    if (!years || typeof years !== 'object') return 0;
    for (const y of Object.keys(years)) {
      const list = validYear(y, years[y]);
      if (!list || (known[+y] && known[+y].at > at)) continue;
      known[+y] = { list, at }; delete cache[+y]; n++;
    }
    return n;
  }
  // where a year's holidays come from: 'bundled', 'fetched' or 'rules'
  const holidaySource = y => known[y] ? (known[y].at ? 'fetched' : 'bundled') : 'rules';
  // the published years in use, for a cache: { year: { list: ['MM-DD', …], at } } (at 0: the bundled copy)
  const publishedYears = () => Object.fromEntries(Object.keys(known).map(y => [y, { list: known[y].list.slice(), at: known[y].at }]));
  function holidays(y) {
    if (!cache[y]) {
      let l = known[y] ? known[y].list.map(d => `${y}-${d}`) : rules(y);
      const x = !known[y] && EXTRA[y];
      if (x) l = l.filter(d => !(x.drop || []).some(z => `${y}-${z}` === d)).concat((x.add || []).map(z => `${y}-${z}`));
      cache[y] = new Set(l);
    }
    return cache[y];
  }
  const isHoliday = (y, m, d) => holidays(y).has(iso(y, m, d));
  // the n-th working day of month m (0-based, may be 12 or -1) as [y, m, d]
  function workingDay(y, m, n) {
    const t = new Date(Date.UTC(y, m, 1));
    for (let c = 0; ; t.setUTCDate(t.getUTCDate() + 1)) {
      const Y = t.getUTCFullYear(), M = t.getUTCMonth(), D = t.getUTCDate();
      if (t.getUTCDay() % 6 && !isHoliday(Y, M, D) && ++c === n) return [Y, M, D];
    }
  }
  const at = ([y, m, d]) => new Date(y, m, d); // local midnight
  const drawDay = (y, m) => at(workingDay(y, m, 1));
  const resultsDay = (now = new Date()) => at(workingDay(now.getFullYear(), now.getMonth(), 2));
  const ymOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

  /* ---------- NS&I answers ---------- */
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  // "December 2026", "2026-12-01" or "Dec 2026" -> '2026-12'; anything else -> null
  function parseMonth(t) {
    t = String(t || '').trim(); let m = /(\d{4})-(\d{2})/.exec(t);
    if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2]}`;
    m = /([a-z]+)\s+(\d{4})/i.exec(t); const i = m ? MON.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
    return i >= 0 ? `${m[2]}-${pad(i + 1)}` : null;
  }
  // which draw an answer is for: a dated row, else its header or tagline
  const drawMonth = d => !d || d.error ? null : [...(Array.isArray(d.history) ? d.history : []).map(h => h && h.date), d.header, d.tagline].map(parseMonth).find(Boolean) || null;
  // an answer is usable when it is an object with a history list (anything else is treated as a failed check)
  const usable = d => !!d && typeof d === 'object' && !d.error && Array.isArray(d.history);
  const money = s => Math.round(parseFloat(String(s == null ? '' : s).replace(/[^0-9.-]/g, '')) * 100) / 100;
  const normBond = s => String(s || '').replace(/\s+/g, '').toUpperCase().slice(0, 20);
  // an answer's prizes as [{month, amount, bond}], skipping NS&I's "nothing" row and anything that isn't a prize
  function entries(d) {
    if (!usable(d)) return [];
    const fb = parseMonth(d.header) || parseMonth(d.tagline), out = [];
    for (const h of d.history) {
      if (!h || typeof h !== 'object' || (String(h.prize) === '0' && String(h.bond_number) === '0')) continue;
      const amount = money(h.prize), month = parseMonth(h.date) || fb || '';
      if (amount > 0 && amount <= 1e6) out.push({ month, amount, bond: normBond(h.bond_number) });
    }
    return out;
  }
  // Is this month's draw in? Only when NS&I's this-month answer is for this month (a late draw still answers with
  // last month's, so checks carry on), or, if the answer names no month, from the 3rd working day.
  function monthDone(thisMonth, now = new Date()) {
    if (!usable(thisMonth)) return false;
    const dm = drawMonth(thisMonth);
    return dm ? dm === ymOf(now) : now >= at(workingDay(now.getFullYear(), now.getMonth(), 3));
  }

  const api = { holidays, isHoliday, easter, rules, validYear, parseGovUk, setHolidays, holidaySource, publishedYears, workingDay, drawDay, resultsDay, ymOf, parseMonth, drawMonth, usable, entries, monthDone, money, normBond, GOVUK, EXTRA };
  g.StashDraws = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
