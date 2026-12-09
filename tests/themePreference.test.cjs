const assert = require('node:assert/strict');
const { test } = require('node:test');
const modulePromise = import('../src/services/themePreference.js');
const memoryStorage = () => {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
};

test('existing accounts default to classic, even with a cached clean theme', async () => {
  const { readThemePreference, themeStorageKey } = await modulePromise;
  const storage = memoryStorage();
  storage.setItem(themeStorageKey('one'), 'clean');
  assert.equal(readThemePreference({ id: 'one' }, { accountMode: true, storage }), 'classic');
});

test('account theme follows the user to a device with empty storage', async () => {
  const { readThemePreference } = await modulePromise;
  assert.equal(readThemePreference({ id: 'one', user_metadata: { followuper_theme: 'clean' } }, {
    accountMode: true, storage: memoryStorage(),
  }), 'clean');
});

test('local preferences persist and do not leak into another account or login screen', async () => {
  const { readThemePreference, saveThemePreference } = await modulePromise;
  const storage = memoryStorage();
  await saveThemePreference('clean', { user: { id: 'one' }, accountMode: false, storage });
  assert.equal(readThemePreference({ id: 'one' }, { storage }), 'clean');
  assert.equal(readThemePreference({ id: 'two' }, { storage }), 'classic');
  assert.equal(readThemePreference(null, { accountMode: true, storage }), 'classic');
});

test('saving changes only the theme metadata and waits for remote persistence', async () => {
  const { saveThemePreference, themeStorageKey } = await modulePromise;
  const storage = memoryStorage();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const saved = saveThemePreference('clean', {
    user: { id: 'one' }, accountMode: true, storage,
    saveAccountPreference: async data => { assert.deepEqual(data, { followuper_theme: 'clean' }); await pending; },
  });
  assert.equal(storage.getItem(themeStorageKey('one')), undefined);
  release();
  await saved;
  assert.equal(storage.getItem(themeStorageKey('one')), 'clean');
});

test('failed remote save keeps the previous local preference', async () => {
  const { saveThemePreference, themeStorageKey } = await modulePromise;
  const storage = memoryStorage();
  storage.setItem(themeStorageKey('one'), 'classic');
  await assert.rejects(saveThemePreference('clean', {
    user: { id: 'one' }, accountMode: true, storage,
    saveAccountPreference: async () => { throw new Error('offline'); },
  }), /offline/);
  assert.equal(storage.getItem(themeStorageKey('one')), 'classic');
});

test('invalid values and logged out account saves are rejected', async () => {
  const { saveThemePreference, readThemePreference } = await modulePromise;
  assert.equal(readThemePreference({ user_metadata: { followuper_theme: 'invalid' } }, { accountMode: true }), 'classic');
  await assert.rejects(saveThemePreference('invalid', {}), /inválido/);
  await assert.rejects(saveThemePreference('clean', { accountMode: true }), /conta/);
});

test('restricted browser storage does not prevent a successful account save', async () => {
  const { saveThemePreference, readThemePreference } = await modulePromise;
  const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readThemePreference(null, { storage }), 'classic');
  await saveThemePreference('clean', { user: { id: 'one' }, accountMode: true, storage, saveAccountPreference: async () => {} });
  await assert.rejects(saveThemePreference('clean', { accountMode: false, storage }), /navegador/);
});
