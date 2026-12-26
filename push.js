'use strict';

const webpush = require('web-push');

let ready = false;

function init(state, save) {
  let keys = null;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY.trim(), privateKey: process.env.VAPID_PRIVATE_KEY.trim() };
  } else {
    if (!state.vapid) {
      state.vapid = webpush.generateVAPIDKeys();
      save(state);
      console.warn('کلیدهای VAPID به‌صورت خودکار ساخته شد. روی Render حتماً VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY را در Environment ثابت کن، وگرنه با هر دیپلوی همهٔ مشترکین باطل می‌شوند.');
    }
    keys = state.vapid;
  }
  webpush.setVapidDetails((process.env.VAPID_SUBJECT || 'mailto:admin@example.com').trim(), keys.publicKey, keys.privateKey);
  ready = true;
  return keys.publicKey;
}

// ارسال به همهٔ مشترکین؛ اشتراک‌های منقضی حذف می‌شوند
async function broadcast(state, payload) {
  if (!ready) return { sent: 0, removed: 0 };
  const body = JSON.stringify(payload);
  let sent = 0;
  const dead = new Set();
  await Promise.all(state.subscriptions.map(async (sub) => {
    try {
      await webpush.sendNotification(sub, body, { TTL: 600, urgency: 'high' });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) dead.add(sub.endpoint);
      else console.error('خطای Push:', e.statusCode || e.message);
    }
  }));
  if (dead.size) state.subscriptions = state.subscriptions.filter((s) => !dead.has(s.endpoint));
  return { sent, removed: dead.size };
}

module.exports = { init, broadcast };
