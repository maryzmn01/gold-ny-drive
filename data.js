'use strict';

const INTERVAL_MS = { '5min': 5 * 60 * 1000, '15min': 15 * 60 * 1000, '1h': 60 * 60 * 1000, '4h': 4 * 60 * 60 * 1000 };

// ---------- Twelve Data ----------
async function fetchTwelveData(symbol, interval, size, apiKey) {
  const url = 'https://api.twelvedata.com/time_series?' + new URLSearchParams({
    symbol, interval, outputsize: String(size), order: 'ASC', timezone: 'UTC', apikey: apiKey,
  });
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  let j = null;
  try { j = await res.json(); } catch { /* پاسخ JSON نبود */ }
  if (!res.ok) throw new Error(`خطای HTTP ${res.status} از منبع قیمت` + (j && j.message ? ` — ${String(j.message).replace(/apikey=\S+/gi, 'apikey=***').slice(0, 160)}` : ''));
  if (!j) throw new Error('پاسخ نامعتبر از منبع قیمت');
  if (j.status === 'error' || !Array.isArray(j.values)) {
    throw new Error(`منبع قیمت: ${j.message || 'پاسخ نامعتبر'}`);
  }
  return j.values.map((v) => ({
    t: Date.parse(v.datetime.replace(' ', 'T') + 'Z'),
    open: Number(v.open), high: Number(v.high), low: Number(v.low), close: Number(v.close),
  })).filter((c) => Number.isFinite(c.t) && [c.open, c.high, c.low, c.close].every(Number.isFinite));
}

// ---------- دادهٔ آزمایشی (فقط برای دیدن ظاهر برنامه، قیمت واقعی نیست) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function demoM5(now) {
  const step = INTERVAL_MS['5min'];
  const lastClosed = Math.floor(now / step) * step - step;
  const day = 86400000;
  const origin = Math.floor(now / day) * day - 40 * day;
  const rand = mulberry32(20260101);
  let price = 4300;
  let drift = 0;
  const out = [];
  for (let t = origin; t <= lastClosed; t += step) {
    if (rand() < 0.02) drift = (rand() - 0.5) * 0.9;
    const open = price;
    const mv = drift + (rand() - 0.5) * 2.4;
    const close = open + mv;
    const high = Math.max(open, close) + rand() * 0.9;
    const low = Math.min(open, close) - rand() * 0.9;
    out.push({ t, open, high, low, close });
    price = close;
  }
  return out;
}

function aggregate(c5, factor = 3, baseMs = INTERVAL_MS['5min']) {
  const step = baseMs * factor;
  const out = [];
  let cur = null;
  for (const c of c5) {
    const bucket = Math.floor(c.t / step) * step;
    if (!cur || cur.t !== bucket) {
      if (cur && cur.n === factor) out.push(cur);
      cur = { t: bucket, open: c.open, high: c.high, low: c.low, close: c.close, n: 1 };
    } else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.n++;
    }
  }
  if (cur && cur.n === factor) out.push(cur);
  return out.map(({ t, open, high, low, close }) => ({ t, open, high, low, close }));
}

// فقط کندل‌های کاملاً بسته‌شده را برمی‌گرداند
async function fetchClosedCandles({ interval, size = 220, symbol = 'XAU/USD', apiKey, demo = false, now = Date.now() }) {
  const ms = INTERVAL_MS[interval];
  let candles;
  if (demo) {
    const m5 = demoM5(now);
    candles = interval === '5min' ? m5 : interval === '15min' ? aggregate(m5, 3) : interval === '1h' ? aggregate(m5, 12) : aggregate(m5, 48);
  } else {
    if (!apiKey) throw new Error('کلید API منبع قیمت (TWELVEDATA_KEY) تنظیم نشده است');
    candles = await fetchTwelveData(symbol, interval, size, apiKey);
  }
  return candles.filter((c) => c.t + ms <= now).slice(-size);
}

module.exports = { INTERVAL_MS, fetchClosedCandles, aggregate, demoM5 };
