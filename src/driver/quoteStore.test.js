const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const babel = require('@babel/core');

const source = fs.readFileSync(require.resolve('./quoteStore'), 'utf8');
const code = babel.transformSync(source, { configFile: false, babelrc: false, presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }).code;
const module_ = { exports: {} };
new Function('module', 'exports', code)(module_, module_.exports);
const { quoteKey, createQuoteStore, bucketMiles } = module_.exports;

test('GPS jitter, re-delivered snapshots and foregrounding make no extra requests', async () => {
  const store = createQuoteStore();
  let calls = 0;
  const request = async () => { calls++; return {}; };
  const renders = [6.61, 6.58, 6.64, 6.6, 6.63].map((miles) => quoteKey({ ...base, pickupMiles: bucketMiles(miles), economics: undefined }));
  for (const k of renders) { if (!store.peek(k)) await store.load(k, request); }
  assert.equal(new Set(renders).size, 1);
  assert.equal(calls, 1);
});

const base = { offerId: 'r1', cents: 1800, overrides: {}, approach: null, revision: 0, approachSource: 'Google driving route', pickupMiles: 6.6, economics: '{}' };

test('key is stable across identical renders and changes with real inputs', () => {
  assert.equal(quoteKey({ ...base }), quoteKey({ ...base, overrides: {}, approach: null }));
  assert.notEqual(quoteKey(base), quoteKey({ ...base, cents: 1900 }));
  assert.notEqual(quoteKey(base), quoteKey({ ...base, offerId: 'r2' }));
});

test('repeated loads of one key share a single request and then hit the cache', async () => {
  let t = 0, calls = 0;
  const store = createQuoteStore({ now: () => t });
  const request = async () => { calls++; return { quote: 1 }; };
  const k = quoteKey(base);
  await Promise.all([store.load(k, request), store.load(k, request), store.load(k, request)]);
  assert.equal(calls, 1);
  assert.deepEqual(store.peek(k), { value: { quote: 1 }, stale: false });
  t = 130000;
  assert.equal(store.peek(k).stale, true);
  t = 700000;
  assert.equal(store.peek(k), null);
});
