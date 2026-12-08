import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCHEMA, SETTING_KEYS } from '../assets/js/app/settings-schema.js';
import * as H from '../assets/js/app/history-store.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('every saved setting has a unique key', () => {
  assert.equal(new Set(SETTING_KEYS).size, SETTING_KEYS.length);
});

test('every control in the list exists in index.html', () => {
  SCHEMA.filter(f => !f.special).forEach(f => {
    assert.ok(html.includes('id="' + f.id + '"'), f.key + ': no element with id ' + f.id);
  });
});

test('the three special settings are listed', () => {
  ['customTimes', 'mode', 'segments'].forEach(k => assert.ok(SCHEMA.find(f => f.key === k && f.special)));
});

test('a backup file keeps every listed setting and drops unknown ones', () => {
  const all = {};
  SETTING_KEYS.forEach(k => { all[k] = k === 'customTimes' ? [5] : k === 'segments' ? [{ type: 'sit', minutes: 5 }] : '1'; });
  const file = H.buildExport([], { ...all, notASetting: 'x' });
  assert.deepEqual(Object.keys(file.settings).sort(), [...SETTING_KEYS].sort());
});
