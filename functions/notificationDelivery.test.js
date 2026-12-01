const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const rows = new Map();
const ref = path => ({
  path,
  async get() { const value = rows.get(path); return { exists: !!value, data: () => value, get: key => value?.[key] }; },
  async create(value) { if (rows.has(path)) { const error = Error('exists'); error.code = 6; throw error; } rows.set(path, value); },
  async set(value) { rows.set(path, value); },
  async update(value) { rows.set(path, { ...rows.get(path), ...value }); },
  async delete() { rows.delete(path); },
});
const firestore = () => ({
  doc: ref,
  collection: path => ({ where() { return this; }, limit() { return this; },
    async get() { const docs = [...rows.entries()].filter(([key]) => key.startsWith(path + '/')).map(([key, value]) =>
      ({ id: key.split('/').at(-1), ref: ref(key), get: field => value[field] }));
      return { docs, empty: docs.length === 0 }; },
  }),
});
firestore.FieldValue = { serverTimestamp: () => 'server-time' };
const admin = { firestore };
const originalLoad = Module._load;
Module._load = function (request, parent, main) {
  if (request === 'firebase-admin') return admin;
  if (request === 'firebase-functions') return { https: { HttpsError: class extends Error { constructor(code, message) { super(message); this.code = code; } } } };
  return originalLoad.call(this, request, parent, main);
};
const delivery = require('./notificationDelivery');
Module._load = originalLoad;

test('eligible invitation sends once to the intended driver and omits exact addresses', async () => {
  rows.clear();
  const uid = 'driver1234', rideId = 'ride1234';
  rows.set(`integrationTests/standard/driverDiscovery/${uid}`, { online: true, eligible: true });
  rows.set(`integrationTests/standard/rideRequests/${rideId}`, { status: 'bidding', expiresAt: Date.now() + 60000, invitedDrivers: [uid] });
  rows.set(`opsPushTokens/${uid}/devices/device1234`, { appRole: 'driver', token: 'ExpoPushToken[abcdefghijklmnopqrstuvwxyz]' });
  const messages = [];
  global.fetch = async (_url, options) => { messages.push(...JSON.parse(options.body)); return { ok: true, json: async () => ({ data: [{ status: 'ok', id: 'ticket1' }] }) }; };
  const offer = { get: key => ({ pickupArea: 'Pickup near Bakersfield' })[key] };
  await delivery.invitation(offer, { params: { uid, rideId } });
  await delivery.invitation(offer, { params: { uid, rideId } });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].data.rideId, rideId);
  assert.equal(messages[0].channelId, 'ride-requests');
  assert.equal(messages[0].body.includes('Bakersfield'), true);
  assert.equal(messages[0].body.includes('Street'), false);
});

test('offline and ineligible drivers receive no invitation', async () => {
  rows.clear();
  const uid = 'driver1234', rideId = 'ride1234';
  rows.set(`integrationTests/standard/rideRequests/${rideId}`, { status: 'bidding', expiresAt: Date.now() + 60000, invitedDrivers: [uid] });
  let calls = 0;
  global.fetch = async () => { calls++; throw Error('unexpected push'); };
  const offer = { get: () => 'Pickup near Bakersfield' };
  for (const state of [{ online: false, eligible: true }, { online: true, eligible: false }]) {
    rows.set(`integrationTests/standard/driverDiscovery/${uid}`, state);
    await delivery.invitation(offer, { params: { uid, rideId } });
  }
  assert.equal(calls, 0);
});

test('registration is bound to authenticated UID and driver role', async () => {
  rows.clear();
  const input = { action: 'register', deviceId: 'device1234', token: 'ExpoPushToken[abcdefghijklmnopqrstuvwxyz]', appRole: 'driver', platform: 'ios' };
  await assert.rejects(delivery.register(input, { auth: { uid: 'rider1234' } }, { role: 'rider' }), /driver account/i);
  await delivery.register(input, { auth: { uid: 'driver1234' } }, { role: 'driver' });
  assert.equal(rows.get('opsPushTokens/driver1234/devices/device1234').appRole, 'driver');
  await delivery.register({ ...input, action: 'unregister' }, { auth: { uid: 'driver1234' } }, { role: 'driver' });
  assert.equal(rows.has('opsPushTokens/driver1234/devices/device1234'), false);
});

test('award and cancellation notifications target participants once', async () => {
  rows.clear();
  for (const [uid, role] of [['rider1234', 'rider'], ['driver1234', 'driver'], ['driver5678', 'driver']])
    rows.set(`opsPushTokens/${uid}/devices/device1234`, { appRole: role, token: 'ExpoPushToken[abcdefghijklmnopqrstuvwxyz]' });
  const sent = [];
  global.fetch = async (url, options) => {
    if (url.includes('getReceipts')) return { ok: true, json: async () => ({ data: {} }) };
    sent.push(...JSON.parse(options.body));
    return { ok: true, json: async () => ({ data: [{ status: 'ok', id: 'ticket1' }] }) };
  };
  const bidding = { status: 'bidding', riderId: 'rider1234', bids: { driver1234: { revision: 1 }, driver5678: { revision: 1 } } };
  const awarded = { ...bidding, status: 'awarded', driverId: 'driver1234' };
  const change = (before, after) => ({ before: { data: () => before }, after: { data: () => after } });
  await delivery.rideChanged(change(bidding, awarded), { params: { rideId: 'ride1234' } });
  await delivery.rideChanged(change(bidding, awarded), { params: { rideId: 'ride1234' } });
  assert.deepEqual(sent.map(message => message.title).sort(), ['Bid not selected', 'Driver assigned', 'Your bid was accepted'].sort());
  await delivery.rideChanged(change(awarded, { ...awarded, status: 'cancelled' }), { params: { rideId: 'ride1234' } });
  assert.equal(sent.filter(message => message.title === 'Ride cancelled').length, 2);
});
