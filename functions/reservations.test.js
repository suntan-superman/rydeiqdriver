const test = require('node:test');
const assert = require('node:assert/strict');
const reservations = require('./reservations');

test('reservation notice and horizon are enforced', () => {
  const settings = reservations.policy();
  const now = Date.UTC(2026, 11, 6, 20);
  assert.throws(() => reservations.validatePickup(now + 119 * 60000, settings, now));
  assert.equal(reservations.validatePickup(now + 120 * 60000, settings, now), now + 120 * 60000);
  assert.throws(() => reservations.validatePickup(now + 31 * 86400000, settings, now));
});

test('confirmed reservations conflict within the schedule buffer', () => {
  const first = Date.UTC(2026, 11, 7, 18);
  const candidate = {id:'new',status:'bidding',tripMinutes:45,reservation:{pickupAtMs:first}};
  const existing = [{id:'old',status:'confirmed',tripMinutes:30,reservation:{pickupAtMs:first+65*60000}}];
  assert.equal(reservations.conflicts(candidate,existing,reservations.policy()),true);
  assert.equal(reservations.conflicts(candidate,existing,{...reservations.policy(),bufferMinutes:10}),false);
  assert.equal(reservations.conflicts(candidate,[{...existing[0],status:'cancelled'}],reservations.policy()),false);
});

test('Pacific display handles daylight saving time', () => {
  const winter = reservations.localTime(Date.UTC(2026,0,15,20));
  const summer = reservations.localTime(Date.UTC(2026,6,15,19));
  assert.match(winter,/12:00 PM/);
  assert.match(summer,/12:00 PM/);
});
