'use strict';

const express = require('express');
const path = require('path');
const { fetchClosedCandles } = require('./data');
const { nyDrive, nyHour } = require('./nydrive');
const store = require('./store');
const push = require('./push');

const PORT = process.env.PORT || 3000;
const DEMO = process.env.DEMO === '1';
// فاصله، خط جدید یا گیومهٔ اضافه که موقع کپی‌کردن کلید وارد شده حذف می‌شود
const API_KEY = (process.env.TWELVEDATA_KEY || '').trim().replace(/^["']+|["']+$/g, '').trim();
const SYMBOL = process.env.SYMBOL || 'XAU/USD';
const Q5 = 5 * 60 * 1000;
const TTL_MS = 6 * 3600 * 1000;         // اگر ۶ ساعت به هدف/حد ضرر نرسید، با قیمت بازار بسته حساب می‌شود (مثل بک‌تست)

const state = store.load();
const vapidPublic = push.init(state, () => store.save(state));
const live = { drive: null };

const fmtNum = (x) => Number(x).toFixed(2);
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// نتیجهٔ سیگنال‌های باز از روی کندل‌های ۵ دقیقه‌ای بعدی (اگر در یک کندل هر دو لمس شود، بدبینانه حد ضرر)
function updateOutcomes(c5, now) {
  let changed = false;
  for (const h of state.history) {
    if (h.result) continue;
    const d = h.dir === 'BUY' ? 1 : -1;
    for (const c of c5) {
      if (c.t < h.candleEnd) continue;
      const hitSl = d === 1 ? c.low <= h.sl : c.high >= h.sl;
      const hitTp = d === 1 ? c.high >= h.tp : c.low <= h.tp;
      if (hitSl || hitTp) {
        h.result = hitSl ? 'SL' : 'TP';
        h.r = hitSl ? -1 : h.rr;
        h.closedT = c.t;
        changed = true;
        break;
      }
    }
    if (!h.result && now - h.time > TTL_MS && c5.length) {
      const last = c5[c5.length - 1];
      h.result = 'TIME';
      h.r = Math.round((d * (last.close - h.entry) / h.risk) * 100) / 100;
      h.closedT = last.t;
      changed = true;
    }
  }
  if (changed) store.save(state);
}

function stats() {
  const h = state.history;
  const wins = h.filter((x) => x.result === 'TP').length;
  const losses = h.filter((x) => x.result === 'SL').length;
  const timed = h.filter((x) => x.result === 'TIME').length;
  const totalR = h.filter((x) => x.result).reduce((s, x) => s + (x.r || 0), 0);
  return { wins, losses, timed, open: h.filter((x) => !x.result).length, totalR: Math.round(totalR * 100) / 100 };
}

async function notify(sig) {
  const prev = state.lastSignal;
  if (prev && prev.candleT === sig.candleT) return;
  state.lastSignal = { dir: sig.dir, candleT: sig.candleT, time: sig.time };
  state.history.unshift(sig);
  state.history = state.history.slice(0, 60);
  store.save(state);
  if (DEMO) return;   // در حالت آزمایشی اعلان واقعی نمی‌رود
  const title = `${sig.dir === 'BUY' ? '🟢 خرید' : '🔴 فروش'} طلا (XAU/USD)`;
  const body = `ورود ${fmtNum(sig.entry)} | حد ضرر ${fmtNum(sig.sl)} | هدف ${fmtNum(sig.tp)} (${sig.rr}R) | ریسک ۰٫۵ تا ۱٪ | اگر ۶ ساعت به هدف نرسید ببند`;
  const r = await push.broadcast(state, { title, body, tag: 'xau-drive-' + sig.candleT, url: '/' });
  console.log(`سیگنال ${sig.dir} صادر شد؛ اعلان برای ${r.sent} دستگاه ارسال شد`);
}

// بررسی روزانه: ۸:۴۴ تا ۹:۱۲ نیویورک، بعد از بسته شدن کندل ۸:۴۰ (پایان ۱۵ دقیقهٔ اول)
let nextDriveAt = 0;
let driveRetries = 0;
let driveDoneFor = '';
async function tickDrive() {
  const now = Date.now();
  const d = new Date(now);
  const hr = nyHour(now);
  if (d.getUTCDay() < 1 || d.getUTCDay() > 5 || hr < 8.74 || hr >= 9.2) return;
  const today = utcDay(now);
  if (driveDoneFor === today || now < nextDriveAt) return;
  try {
    const m5 = await fetchClosedCandles({ interval: '5min', size: 60, symbol: SYMBOL, apiKey: API_KEY, demo: DEMO, now });
    if (!m5.length) throw new Error('کندل ۵ دقیقه‌ای دریافت نشد');
    const expected = Math.floor(now / Q5) * Q5 - Q5;
    if (m5[m5.length - 1].t < expected && driveRetries < 12) { driveRetries++; nextDriveAt = now + 15 * 1000; return; }
    driveRetries = 0;
    nextDriveAt = now + 30 * 1000;
    updateOutcomes(m5, now);
    const todayCount = state.history.filter((h) => utcDay(h.time) === today).length;
    const r = nyDrive(m5, now, {}, todayCount);
    live.drive = { day: today, ok: r.ok, detail: r.detail, range: r.range || null, asof: now };
    if (r.signal) await notify(r.signal);
    if (r.final) driveDoneFor = today;
  } catch (e) {
    nextDriveAt = Date.now() + 30 * 1000;
    live.drive = { day: today, ok: false, detail: 'خطا در دریافت قیمت: ' + e.message, range: null, asof: now };
    console.error('tickDrive:', e.message);
  }
}

// پیگیری نتیجهٔ سیگنال باز (هر ۵ دقیقه)
let nextOutcomeAt = 0;
async function tickOutcomes() {
  const now = Date.now();
  if (now < nextOutcomeAt || !state.history.some((h) => !h.result)) return;
  nextOutcomeAt = (Math.floor(now / Q5) + 1) * Q5 + 10 * 1000;
  try {
    const m5 = await fetchClosedCandles({ interval: '5min', size: 100, symbol: SYMBOL, apiKey: API_KEY, demo: DEMO, now });
    updateOutcomes(m5, now);
  } catch (e) {
    nextOutcomeAt = Date.now() + 60 * 1000;
    console.error('tickOutcomes:', e.message);
  }
}

// زمان بررسی بعدی (۸:۴۵ نیویورک در روز کاری بعدی)
function nextCheck(now) {
  const base = Math.floor(now / 864e5) * 864e5;
  for (let k = 0; k < 10; k++) {
    for (const h of [12.75, 13.75]) {
      const t = base + k * 864e5 + h * 3600e3;
      const dw = new Date(t).getUTCDay();
      if (t > now && dw >= 1 && dw <= 5 && Math.abs(nyHour(t) - 8.75) < 0.01) return t;
    }
  }
  return null;
}

const app = express();
app.use(express.json({ limit: '20kb' }));
const WEB_FILES = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
for (const f of WEB_FILES) app.get('/' + f, (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, f)); });

app.get('/api/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();
  const today = utcDay(now);
  const todaySig = state.history.find((h) => utcDay(h.time) === today) || null;
  res.json({
    serverTime: now,
    demo: DEMO,
    today: todaySig,
    drive: live.drive && live.drive.day === today ? live.drive : null,
    nextCheck: nextCheck(now),
    history: state.history.slice(0, 20),
    stats: stats(),
    subscribers: state.subscriptions.length,
  });
});

app.get('/api/vapid-public-key', (req, res) => res.json({ key: vapidPublic }));

app.post('/api/subscribe', (req, res) => {
  const sub = req.body;
  if (!sub || typeof sub.endpoint !== 'string' || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    return res.status(400).json({ ok: false, error: 'اشتراک نامعتبر' });
  }
  state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== sub.endpoint);
  state.subscriptions.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  state.subscriptions = state.subscriptions.slice(-500);
  store.save(state);
  res.json({ ok: true });
});

app.post('/api/unsubscribe', (req, res) => {
  const ep = req.body && req.body.endpoint;
  state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== ep);
  store.save(state);
  res.json({ ok: true });
});

app.post('/api/test-push', async (req, res) => {
  const ep = req.body && req.body.endpoint;
  const mine = { subscriptions: state.subscriptions.filter((s) => s.endpoint === ep) };
  if (!mine.subscriptions.length) return res.status(404).json({ ok: false, error: 'اشتراک یافت نشد؛ دوباره فعال کن' });
  const r = await push.broadcast(mine, { title: 'اعلان آزمایشی ✅', body: 'اعلان‌ها روی این دستگاه درست کار می‌کند.', tag: 'test', url: '/' });
  res.json({ ok: r.sent > 0 });
});

// تست اتصال به منبع قیمت (هر ۶۰ ثانیه حداکثر یک درخواست واقعی؛ کلید هیچ‌وقت نمایش داده نمی‌شود)
let priceTest = { at: 0, body: null };
app.get('/api/price-test', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();
  if (priceTest.body && now - priceTest.at < 60000) return res.json(priceTest.body);
  let body;
  try {
    const m5 = await fetchClosedCandles({ interval: '5min', size: 3, symbol: SYMBOL, apiKey: API_KEY, demo: DEMO, now });
    if (!m5.length) throw new Error('کندلی دریافت نشد');
    const last = m5[m5.length - 1];
    body = { ok: true, keyLength: API_KEY.length, lastCandleUtc: new Date(last.t).toISOString(), close: last.close, ageMinutes: Math.round((now - last.t) / 60000) };
  } catch (e) {
    body = { ok: false, keyLength: API_KEY.length, error: e.message };
  }
  priceTest = { at: now, body };
  res.json(body);
});

app.get('/healthz', (req, res) => res.send('ok'));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`سرور روی پورت ${PORT} اجرا شد ${DEMO ? '(حالت آزمایشی با داده ساختگی)' : ''}`);
    if (!DEMO && !API_KEY) console.warn('هشدار: TWELVEDATA_KEY تنظیم نشده؛ قیمتی دریافت نخواهد شد.');
    setInterval(tickDrive, 5 * 1000);
    setInterval(tickOutcomes, 20 * 1000);
  });
}

module.exports = { updateOutcomes, nextCheck };
