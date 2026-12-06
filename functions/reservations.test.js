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

test('checkpoint plan is bounded, skips closed rides and handles short notice',()=>{
  const now=Date.UTC(2026,11,7,17), pickup=now+3*3600000;
  const ride={status:'confirmed',reservation:{pickupAtMs:pickup,confirmedAtMs:now,
    policy:reservations.policy()}};
  assert.deepEqual(reservations.checkpointPlan(ride,now).map(item=>item.name),['advance']);
  assert.deepEqual(reservations.checkpointPlan(ride,now+3600000).map(item=>item.name),
    ['advance','reconfirm','payment']);
  assert.deepEqual(reservations.checkpointPlan({...ride,status:'cancelled'},pickup),[]);
  const short={...ride,reservation:{...ride.reservation,pickupAtMs:now+8*60000}};
  assert.equal(reservations.checkpointPlan(short,now).some(item=>item.name==='advance'),false);
});

test('readiness separates unknown location from actual failures',()=>{
  const now=Date.UTC(2026,11,7,17), pickup=now+3*3600000;
  const ride={status:'confirmed',driverId:'driver',paymentState:'simulated_reserved',
    reservation:{pickupAtMs:pickup,confirmedAtMs:now,confirmedByDriver:true,
      paymentReadiness:'simulated',policy:reservations.policy()}};
  assert.equal(reservations.readiness(ride,{},now).status,'ready');
  assert.equal(reservations.readiness(ride,{vehicleEligible:false},now).status,'at_risk');
  assert.equal(reservations.readiness({...ride,reservation:{...ride.reservation,driverUnable:true}}, {},now).status,'replacement_required');
  assert.equal(reservations.readiness({...ride,reservation:{...ride.reservation,confirmedByDriver:false}}, {},pickup-60*60000).status,'attention_required');
  assert.equal(reservations.readiness({...ride,status:'completed'}, {},pickup).status,'closed');
});
