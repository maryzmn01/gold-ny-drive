'use strict';

// ساعت نیویورک (کسری از ساعت)؛ با تغییر ساعت تابستانی/زمستانی خودکار جابه‌جا می‌شود
const NY_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function nyHour(ms) {
  const p = NY_FMT.formatToParts(new Date(ms));
  return Number(p.find((x) => x.type === 'hour').value) + Number(p.find((x) => x.type === 'minute').value) / 60;
}

/**
 * جهت ۱۵ دقیقهٔ اول ساعت ۸:۳۰ نیویورک (زمان اعلام آمار اقتصادی آمریکا و باز شدن کومکس).
 * سه کندل ۵ دقیقه‌ای ۸:۳۰ تا ۸:۴۵: اگر کلوز آخری بالاتر از اوپن اولی بود خرید، پایین‌تر بود فروش.
 * ورود با کلوز ساعت ۸:۴۵، حد ضرر سمت دیگر همان رنج، هدف ۲ برابر ریسک، حداکثر ۶ ساعت نگه‌داری،
 * یک سیگنال در روز، دوشنبه تا جمعه. فاصلهٔ حد ضرر باید بین ۱٫۵ و ۲۵ دلار باشد.
 * بک‌تست ۶ اوت تا ۱۹ دسامبر ۲۰۲۶ (M5، اسپرد ۰٫۵ دلار): ۸۴ معامله، برد ۴۴٪، +۱۶R
 * (قبل از ۹ نوامبر +۳٫۶R از ۵۸ معامله، بعد از آن +۱۲٫۴R از ۲۶)؛ خرید +۶٫۵R و فروش +۹٫۶R؛
 * در بازهٔ صعودی فقط +۰٫۵R. نمونه کوچک است و تضمین سود نیست.
 */
const DRIVE_OPTS = { rr: 2, minRisk: 1.5, maxRisk: 25, maxAgeMs: 10 * 60 * 1000, baseMs: 300000 };
const MIN = 60000;

// c: کندل‌های ۵ دقیقه‌ای بسته‌شده به ترتیب زمانی
function nyDrive(c, now, optsIn, todayCount) {
  const o = Object.assign({}, DRIVE_OPTS, optsIn || {});
  const n = c.length;
  if (n < 5) return { ok: false, final: false, detail: 'داده کافی نیست', signal: null };
  let j = -1;
  for (let k = n - 1; k >= Math.max(2, n - 6); k--) {
    if (Math.abs(nyHour(c[k].t) - (8 + 40 / 60)) < 0.01) { j = k; break; }
  }
  if (j < 0) return { ok: false, final: false, detail: 'منتظر ساعت ۸:۴۵ نیویورک (پایان ۱۵ دقیقهٔ اول)', signal: null };
  const last = c[j];
  const dow = new Date(last.t).getUTCDay();
  if (dow < 1 || dow > 5) return { ok: false, final: true, detail: 'آخر هفته', signal: null };
  const a = c[j - 2], b = c[j - 1];
  if (a.t !== last.t - 10 * MIN || b.t !== last.t - 5 * MIN) return { ok: false, final: true, detail: 'کندل‌های ۸:۳۰ تا ۸:۴۵ کامل نیست؛ امروز سیگنالی نیست', signal: null };
  const H = Math.max(a.high, b.high, last.high), L = Math.min(a.low, b.low, last.low);
  const range = { high: H, low: L };
  const mv = last.close - a.open;
  if (mv === 0) return { ok: false, final: true, range, detail: '۱۵ دقیقهٔ اول بدون جهت بود؛ امروز سیگنالی نیست', signal: null };
  if (todayCount >= 1) return { ok: false, final: true, range, detail: 'سیگنال امروز قبلاً صادر شده', signal: null };
  const age = now - (last.t + o.baseMs);
  if (age > o.maxAgeMs) return { ok: false, final: true, range, detail: 'سیگنال امروز دیر رسید و دیگر معتبر نیست', signal: null };
  const d = mv > 0 ? 1 : -1;
  const entry = last.close;
  const sl = d === 1 ? L : H;
  const risk = Math.abs(entry - sl);
  if (risk < o.minRisk) return { ok: false, final: true, range, detail: 'امروز سیگنالی نیست: رنج ۱۵ دقیقه‌ای خیلی کوچک است (ریسک کمتر از ۱٫۵ دلار)', signal: null };
  if (risk > o.maxRisk) return { ok: false, final: true, range, detail: 'امروز سیگنالی نیست: رنج ۱۵ دقیقه‌ای خیلی بزرگ است (ریسک بیشتر از ۲۵ دلار)', signal: null };
  const r2 = (x) => Math.round(x * 100) / 100;
  const tp = entry + d * o.rr * risk;
  return {
    ok: true, final: true, range,
    detail: `جهت ۱۵ دقیقهٔ اول ۸:۳۰ نیویورک: ${d === 1 ? 'صعودی' : 'نزولی'}`,
    signal: {
      dir: d === 1 ? 'BUY' : 'SELL', setup: 'NY_DRIVE',
      entry: r2(entry), sl: r2(sl), tp: r2(tp), risk: r2(risk), rr: o.rr,
      box: { high: r2(H), low: r2(L) }, candleT: last.t, candleEnd: last.t + o.baseMs, time: now,
    },
  };
}

module.exports = { nyDrive, nyHour, DRIVE_OPTS };
