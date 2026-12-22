'use strict';

const fs = require('fs');
const path = require('path');

const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DIR, 'state.json');

const empty = () => ({ subscriptions: [], history: [], lastSignal: null, vapid: null });

function load() {
  try {
    return Object.assign(empty(), JSON.parse(fs.readFileSync(FILE, 'utf8')));
  } catch {
    return empty();
  }
}

function save(state) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, FILE);
  } catch (e) {
    console.error('ذخیرهٔ وضعیت ناموفق بود:', e.message);
  }
}

module.exports = { load, save };
