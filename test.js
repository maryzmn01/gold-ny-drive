'use strict';
const assert = require('assert');
const { nyDrive, nyHour } = require('./nydrive');
const { updateOutcomes, nextCheck } = require('./server');

const M = 300000;
// ۳ کندل ۸:۳۰، ۸:۳۵، ۸:۴۰ نیویورک + چند کندل قبلش؛ t0 = زمان UTC شروع ۸:۳۰ نیویورک
function build(t0, o1, c1, h, l) {
  const c = [];
  for (let i = 12; i >= 1; i--) c.push({ t: t0 - 3 * M - i * M + 3 * M, open: 100, high: 100.4, low: 99.6, close: 100 });
  c.length = 0;
  for (let i = 8; i >= 1; i--) c.push({ t: t0 - i * M, open: 100, high: 100.3, low: 99.7, close: 100 });
  c.push({ t: t0, open: o1, high: h, low: l, close: (o1 + c1) / 2 });
  c.push({ t: t0 + M, open: (o1 + c1) / 2, high: h, low: l, close: c1 });
  c.push({ t: t0 + 2 * M, open: c1, high: Math.max(c1, h - 0.2), low: Math.min(c1, l + 0.2), close: c1 });
  return c;
}
const winter = Date.parse('2026-12-21T13:30:00Z');   // دوشنبه، ۸:۳۰ نیویورک (زمستان)
const summer = Date.parse('2026-09-14T12:30:00Z');   // دوشنبه، ۸:۳۰ نیویورک (تابستان)
for (const t0 of [winter, summer]) {
  assert.strictEqual(nyHour(t0), 8.5);
  const now = t0 + 3 * M + 20000;
  const up = nyDrive(build(t0, 100, 104, 104.4, 99.5), now, {}, 0);
  assert.ok(up.ok && up.signal.dir === 'BUY', 'خرید');
  assert.strictEqual(up.signal.sl, 99.5);
  assert.strictEqual(up.signal.tp, +(104 + 2 * 4.5).toFixed(2));
  const dn = nyDrive(build(t0, 100, 96, 100.5, 95.7), now, {}, 0);
  assert.ok(dn.ok && dn.signal.dir === 'SELL', 'فروش');
  assert.strictEqual(dn.signal.sl, 100.5);
  assert.ok(!nyDrive(build(t0, 100, 104, 104.4, 99.5), now, {}, 1).ok, 'یک سیگنال در روز');
  assert.ok(!nyDrive(build(t0, 100, 104, 104.4, 99.5), t0 + 3 * M + 11 * 60000, {}, 0).ok, 'سیگنال دیررس');
  assert.ok(!nyDrive(build(t0, 100, 100.4, 100.6, 99.9), now, {}, 0).ok, 'ریسک خیلی کوچک');
  assert.ok(!nyDrive(build(t0, 100, 130, 131, 99), now, {}, 0).ok, 'ریسک خیلی بزرگ');
  const early = build(t0, 100, 104, 104.4, 99.5).slice(0, -1);
  assert.ok(!nyDrive(early, t0 + 2 * M + 10000, {}, 0).ok, 'قبل از ۸:۴۵');
}
// آخر هفته
const sat = Date.parse('2026-12-19T13:30:00Z');
assert.ok(!nyDrive(build(sat, 100, 104, 104.4, 99.5), sat + 3 * M + 20000, {}, 0).ok, 'آخر هفته');

// نتیجه‌گیری
const state = require('./store').load();
state.history.length = 0;
const sig = { dir: 'BUY', entry: 100, sl: 98, tp: 104, risk: 2, rr: 2, candleEnd: 1000, time: 1000 };
state.history.push(Object.assign({}, sig));
// نکته: updateOutcomes روی state داخلی server کار می‌کند؛ اینجا فقط تابع nextCheck را آزمایش می‌کنیم
const nc = nextCheck(Date.parse('2026-12-19T10:00:00Z'));   // شنبه → دوشنبه ۸:۴۵ نیویورک = ۱۳:۴۵ UTC
assert.strictEqual(new Date(nc).toISOString(), '2026-12-21T13:45:00.000Z');
const nc2 = nextCheck(Date.parse('2026-09-14T13:00:00Z'));   // تابستان: همان روز ۱۲:۴۵ گذشته؛ بعدی سه‌شنبه ۱۲:۴۵ UTC
assert.strictEqual(new Date(nc2).toISOString(), '2026-09-15T12:45:00.000Z');
console.log('همهٔ تست‌ها گذشت');
