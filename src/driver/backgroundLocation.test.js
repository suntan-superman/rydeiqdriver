const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const babel = require('@babel/core');

const source = fs.readFileSync(require.resolve('./backgroundLocation'), 'utf8');
const code = babel.transformSync(source, { configFile: false, babelrc: false, presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }).code;
const memory = new Map();
let started = false, starts = 0, stops = 0, permission = true, task;
const location = {
  Accuracy: { High: 5, Balanced: 3 },
  getForegroundPermissionsAsync: async () => ({ granted: permission }),
  requestForegroundPermissionsAsync: async () => ({ granted: permission }),
  getBackgroundPermissionsAsync: async () => ({ granted: permission }),
  requestBackgroundPermissionsAsync: async () => ({ granted: permission }),
  hasStartedLocationUpdatesAsync: async () => started,
  startLocationUpdatesAsync: async () => { started = true; starts++; },
  stopLocationUpdatesAsync: async () => { started = false; stops++; },
};
const modules = {
  'react-native': { Platform: { OS: 'android' } },
  '@react-native-async-storage/async-storage': { getItem: async key => memory.get(key) || null,
    setItem: async (key, value) => memory.set(key, value), removeItem: async key => memory.delete(key) },
  'expo-location': location,
  'expo-task-manager': { defineTask: (_name, callback) => { task = callback; } },
  'firebase/auth': { onAuthStateChanged: (_auth, callback) => { queueMicrotask(() => callback({ uid: 'driver1234' })); return () => {}; } },
  'firebase/functions': { getFunctions: () => ({}), httpsCallable: () => async () => ({ data: { online: false } }) },
  '../services/firebase/config': { auth: { app: {} } },
};
const mod = { exports: {} };
new Function('require', 'module', 'exports', code)(name => {
  if (!(name in modules)) throw Error('Unexpected import: ' + name);
  return modules[name];
}, mod, mod.exports);
const background = mod.exports;

test('background location starts once, adapts to an active ride, and stops offline', async () => {
  started = false; starts = 0; stops = 0; permission = true; memory.clear();
  assert.equal(await background.startBackgroundLocation(false, true), true);
  assert.equal(await background.startBackgroundLocation(false, false), true);
  assert.equal(starts, 1);
  assert.equal(await background.startBackgroundLocation(true, false), true);
  assert.equal(starts, 2);
  assert.equal(stops, 1);
  await background.stopBackgroundLocation();
  assert.equal(started, false);
  assert.equal(stops, 2);
});

test('permission revocation stops background reporting', async () => {
  started = false; starts = 0; stops = 0; permission = true; memory.clear();
  await background.startBackgroundLocation(false, true);
  permission = false;
  assert.equal(await background.startBackgroundLocation(false, false), false);
  assert.equal(started, false);
  assert.equal(stops, 1);
});

test('headless task stops tracking when backend says driver is offline', async () => {
  started = false; starts = 0; stops = 0; permission = true; memory.clear();
  await background.startBackgroundLocation(false, true);
  await task({ data: { locations: [{ timestamp: Date.now(), coords: { latitude: 35.3, longitude: -119.0 } }] } });
  assert.equal(started, false);
  assert.equal(stops, 1);
});
