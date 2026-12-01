const { testWorkspace, currentDriver } = require('./testWorkspace');
const functions = require('firebase-functions');
const { FieldValue } = require('firebase-admin/firestore');
const { createHash } = require('node:crypto');
const fail = (code, message) => {
  throw new functions.https.HttpsError(code, message);
};
function number(value, label, min, max) {
  if (!Number.isFinite(value) || value < min || value > max)
    fail('invalid-argument', label);
  return value;
}
function id(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value))
    fail('invalid-argument', 'Invalid identifier');
  return value;
}
function quote(cents, route, vehicle, overrides = {}) {
  if (!Number.isSafeInteger(cents))
    fail('invalid-argument', 'Bid must be integer cents');
  number(
    cents,
    'Bid outside simulation limits',
    route.minBidCents ?? 100,
    route.maxBidCents ?? 100000
  );
  number(route.tripMinutes,'Invalid passenger duration',1,1440);
  number(vehicle.pickupMinutes,'Invalid approach duration',0,1440);
  const miles = number(route.passengerMiles,'Invalid passenger miles',0.01,500) + number(vehicle.pickupMiles,'Invalid approach miles',0,500);
  const electric = vehicle.powertrain === 'electric';
  const efficiency = number(
    overrides.efficiency ?? vehicle.efficiency ?? (electric ? 3 : 25),
    'Invalid miles per energy unit',
    0.01,
    500
  );
  const stalePrice =
    Number.isFinite(vehicle.priceAsOfMs) &&
    Date.now() - vehicle.priceAsOfMs > 7 * 86400000;
  const currentPrice = stalePrice && !vehicle.priceSource ? undefined : vehicle.price;
  const price = number(
    overrides.price ?? currentPrice ?? (electric ? 0.3 : 3.45),
    'Invalid energy price',
    0,
    100
  );
  const energy = Math.round((miles / efficiency) * price * 100);
  const wear = Math.round(
    miles * number(overrides.wearCentsPerMile ?? vehicle.wearCentsPerMile ?? 20, 'Invalid wear', 0, 500)
  );
  const deduction = Math.round((cents * 15) / 100);
  const minutes = number(
    route.tripMinutes + vehicle.pickupMinutes,
    'Invalid trip duration',
    1,
    2880
  );
  const net = cents - deduction - energy - wear;
  return {
    currency: 'USD',
    policy: 'simulation-v1',
    driverFareCents: cents,
    riderFeeCents: 0,
    additionalChargesCents: 0,
    totalCents: cents,
    deductionCents: deduction,
    payoutCents: cents - deduction,
    energyCents: energy,
    approachExpenseCents: Math.round((energy+wear)*vehicle.pickupMiles/miles),
    passengerExpenseCents: energy+wear-Math.round((energy+wear)*vehicle.pickupMiles/miles),
    priceAsOfMs: overrides.price==null?(vehicle.priceAsOfMs??null):null,
    wearCents: wear,
    estimatedNetCents: net,
    estimatedHourlyCents: Math.round((net * 60) / minutes),
    miles,
    minutes,
    efficiency,
    price,
    unit: electric ? 'kWh' : 'gallon',
    efficiencySource:
      overrides.efficiency != null
        ? 'manual'
        : vehicle.efficiency != null
          ? (vehicle.efficiencySource || 'vehicle')
          : 'fallback',
    priceSource:
      overrides.price != null
        ? 'manual'
        : currentPrice != null
          ? (vehicle.priceSource ? vehicle.priceSource+(stalePrice?' · stale':'') : 'vehicle assumption')
          : stalePrice
            ? 'stale price; fallback'
            : 'fallback',
    epaId:vehicle.epaId||null,
    pickupMiles: vehicle.pickupMiles,
    passengerMiles: route.passengerMiles,
    approachSource: vehicle.approachSource || 'driver profile estimate',
    excludes: 'Taxes, insurance, tolls, parking and return mileage',
  };
}
// Only publish recognized locality names and five-digit postal areas on invitations.
function pickupArea(address) {
  const parts = address.split(',').map(part => part.trim());
  if (/^(?:USA|US|United States(?: of America)?)$/i.test(parts.at(-1))) parts.pop();
  const region = /^(?:CA|California)(?:\s+(\d{5})(?:-\d{4})?)?$/i.exec(parts.pop() || '');
  if (region && /^Bakersfield$/i.test(parts.at(-1) || ''))
    return 'Pickup near Bakersfield, CA' + (region[1] ? ' ' + region[1] : '');
  if (region?.[1]) return 'Pickup in ZIP ' + region[1];
  return 'Pickup area unavailable';
}
function approach(vehicle) {
  if (Number.isFinite(vehicle.pickupMiles) && Number.isFinite(vehicle.pickupMinutes))
    return {pickupMiles:vehicle.pickupMiles,pickupMinutes:vehicle.pickupMinutes,approachSource:'Driver profile fallback'};
  return {approachSource:'Driver pickup estimate required'};
}
function dispatchVerified(profile,application){
  if(profile.get('eligible')!==true || !profile.get('vehicleId'))return false;
  const status=application.get('webApplication.status')||application.get('status');
  if (profile.get('existingAccount')) return true; // currentDriver checks the canonical record inside the transaction.
  if (process.env.GCLOUD_PROJECT === 'ryde-9d4bf' && !['approved','active'].includes(status)) return false;
  if(['suspended','rejected'].includes(status))return false;
  const today=new Date().toISOString().slice(0,10);
  return ['licenseExpiry','insuranceExpiry'].every(k=>{const date=application.get('webApplication.fields.'+k);return date==null || (typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date)&&date>=today)});
}
async function operate(input, context) {
  if (!context.auth) fail('unauthenticated', 'Sign in first');
  const { db, role, local, fixtureRole } = await testWorkspace(context.auth);
  const uid = id(context.auth.uid),
    rideId = id(input.rideId),
    operation = id(input.operation),
    key = id(input.key);
  const allowedMethods = ['sim-default', 'sim-alternate', 'sim-declined'];
  if (
    input.paymentMethod !== undefined &&
    !allowedMethods.includes(input.paymentMethod)
  )
    fail('invalid-argument', 'Select a simulated payment method');
  if (!local) {
    const riderOperations = ['create','accept','changeMethod','saveDefault','addMethod','removeMethod'];
    if (role === 'admin' || (riderOperations.includes(operation) && role !== 'rider') ||
        (!riderOperations.includes(operation) && !['cancel','expire'].includes(operation) && role !== 'driver'))
      fail('permission-denied', 'This operation requires the designated participant role.');
  }
  const ref = db.collection('rideRequests').doc(rideId);
  const replay = ref.collection('operations').doc(
    createHash('sha256')
      .update(JSON.stringify([uid, key]))
      .digest('hex')
  );
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(input))
    .digest('hex');
  return db.runTransaction(async (tx) => {
    if (!local && !fixtureRole && (await tx.get(db.doc('members/' + uid))).get('role') !== role)
      fail('permission-denied', 'Simulation access has changed.');
    const prior = await tx.get(replay);
    if (prior.exists) {
      if (prior.get('fingerprint') !== fingerprint)
        fail('already-exists', 'Choose a new request key for changed input');
      return prior.get('result');
    }
    const snapshot = await tx.get(ref),
      ride = snapshot.data();
    let result = { rideId, operation };
    const profileRef=db.doc('driverDiscovery/'+uid);
    const outcome=(driverId)=>db.doc('driverDiscovery/'+driverId+'/bidHistory/'+rideId);
    if(operation==='availability'){
      if(typeof input.online!=='boolean'||Object.keys(input).some(k=>!['key','rideId','operation','online'].includes(k)))fail('invalid-argument','Specify only online availability');
      const [profile,cooldown,application]=await Promise.all([tx.get(profileRef),tx.get(db.doc('driver_cooldowns/'+uid)),tx.get(db.doc('driverApplications/'+uid))]);
      if(!profile.exists || (input.online && (!dispatchVerified(profile,application)||!(await currentDriver(tx,profile))||cooldown.get('until_ts')?.toMillis()>Date.now())))fail('permission-denied','Dispatch eligibility and a verified vehicle are required');
      tx.update(profileRef,{online:input.online});
      const presenceRef = require('firebase-admin').firestore().doc('opsDriverPresence/' + uid);
      if (input.online) tx.set(presenceRef, {
        online: true, eligible: profile.get('eligible') === true,
        vehicleId: profile.get('vehicleId') || null,
        vehicleLabel: profile.get('publicVehicleLabel') || null,
        driverName: profile.get('publicName') || null,
        latitude: null, longitude: null, heading: null, updatedAt: null, rideId: null, rideStatus: null,
      });
      else tx.delete(presenceRef);
    } else if (['saveDefault','addMethod','removeMethod'].includes(operation)) {
      const pref=db.doc('paymentPreferences/'+uid), saved=await tx.get(pref);
      const defaultMethod=saved.get('defaultMethod')||'sim-default';
      const methods=new Set(saved.get('methods')||['sim-default','sim-alternate',defaultMethod]);
      if (!allowedMethods.includes(input.paymentMethod))
        fail('invalid-argument', 'Select a simulated payment method');
      if(operation==='removeMethod'){
        if(input.paymentMethod===defaultMethod)fail('failed-precondition','Choose a different default before removing this method');
        methods.delete(input.paymentMethod);
      }else methods.add(input.paymentMethod);
      tx.set(pref,{methods:[...methods],defaultMethod:operation==='saveDefault'?input.paymentMethod:defaultMethod},{merge:true});
    } else if (operation === 'create') {
      if (ride) fail('already-exists', 'Request already exists');
      const { pickup, dropoff, passengerMiles, tripMinutes } = input;
      if (
        ![pickup, dropoff].every(
          (v) => typeof v === 'string' && v.trim() && v.length <= 300
        )
      )
        fail('invalid-argument', 'Pickup and destination required');
      number(passengerMiles, 'Invalid trip miles', 0.01, 500);
      number(tripMinutes, 'Invalid trip minutes', 1, 1440);
      const passengerCount=input.passengerCount??1;
      if(!Number.isInteger(passengerCount)||passengerCount<1||passengerCount>4|| (input.serviceType && input.serviceType!=='standard') || (input.vehicleClass && input.vehicleClass!=='standard') || (input.requiredCapabilities && (!Array.isArray(input.requiredCapabilities)||input.requiredCapabilities.length))) fail('invalid-argument','Only standard rides without special requirements are available');
      const riderClaim=db.doc('standardActiveRiders/'+uid);
      if ((await tx.get(riderClaim)).exists) fail('failed-precondition','Finish or cancel the active standard ride first');
      const preferences = await tx.get(db.doc('paymentPreferences/' + uid));
      const drivers = await tx.get(
        db
          .collection('driverDiscovery')
          .where('eligible', '==', true).where('online','==',true)
          .limit(100)
      );
      const pickupPoint = input.pickupPoint;
      if (pickupPoint) {
        number(pickupPoint.latitude, 'Invalid pickup latitude', -90, 90);
        number(pickupPoint.longitude, 'Invalid pickup longitude', -180, 180);
      }
      const available = [];
      for (const d of drivers.docs) {
        if (d.id === uid || !d.get('vehicleId') || (d.get('verifiedPassengerSeats')??1)<passengerCount) continue;
        const [active, cooldown, application] = await Promise.all([
          tx.get(db.doc('standardActiveDrivers/' + d.id)),
          tx.get(db.doc('driver_cooldowns/' + d.id)),tx.get(db.doc('driverApplications/'+d.id)),
        ]);
        if (
          dispatchVerified(d,application) && await currentDriver(tx,d) && !active.exists &&
          !(cooldown.get('until_ts')?.toMillis() > Date.now())
        )
          available.push(d);
      }
      const areas=(await tx.get(db.doc('recentRideAreas/'+uid))).get('entries')||[];
      const areaFor=address=>areas.find(a=>a.key===createHash('sha256').update(address).digest('hex')&&a.at>Date.now()-86400000)?.area;
      const pickupLabel=areaFor(pickup), destinationLabel=areaFor(dropoff);
      const expiresAt = Date.now() + 15 * 60000;
      for (const d of available) {
        if (d.id !== uid)
          tx.set(d.ref.collection('offers').doc(rideId), {
            rideId, passengerCount, pickupArea:pickupLabel?'Pickup near '+pickupLabel:pickupArea(pickup),destinationArea:destinationLabel?'Destination near '+destinationLabel:pickupArea(dropoff).replace(/^Pickup/, 'Destination'),
            passengerMiles,
            tripMinutes,
            expiresAt,
            ...approach(d.data()),
          });
      }
      tx.create(riderClaim,{rideId});
      tx.create(ref, {
        riderId: uid,
        ...(pickupPoint ? {pickupPoint:{latitude:pickupPoint.latitude,longitude:pickupPoint.longitude}} : {}),
        pickup,
        dropoff,
        passengerMiles,
        tripMinutes,
        passengerCount,
        serviceType: 'standard',
        status: 'bidding',
        version: 1,
        invitedDrivers: available.map((d) => d.id),
        bids: {},
        expiresAt,
        paymentMethod:
          input.paymentMethod ??
          preferences.get('defaultMethod') ??
          'sim-default',
        createdAt: FieldValue.serverTimestamp(),
      });
    } else {
      if (!ride) fail('not-found', 'Unknown ride');
      const owner = ride.riderId === uid,
        assigned = ride.driverId === uid;
      async function eligibleDriver(driverId) {
        const [profile, cooldown, eligibility, active, application] = await Promise.all([
          tx.get(db.doc('driverDiscovery/' + driverId)),
          tx.get(db.doc('driver_cooldowns/' + driverId)),
          tx.get(db.doc('bid_eligibility/' + rideId + '_' + driverId)),
          tx.get(db.doc('standardActiveDrivers/' + driverId)),tx.get(db.doc('driverApplications/'+driverId)),
        ]);
        if (
          !dispatchVerified(profile,application) || !(await currentDriver(tx,profile)) || profile.get('online')!==true || (profile.get('verifiedPassengerSeats')??1)<(ride.passengerCount??1) ||
          cooldown.get('until_ts')?.toMillis() > Date.now() ||
          eligibility.get('status') === 'locked_after_cancel' ||
          active.exists
        )
          fail('failed-precondition', 'Driver currently ineligible');
        return profile;
      }
      const update = (data) =>
        tx.update(ref, { ...data, version: ride.version + 1 });
      if (['bid', 'quote', 'withdraw','decline'].includes(operation)) {
        const driver = db.collection('driverDiscovery').doc(uid);
        if (owner)
          fail('permission-denied', 'Riders cannot bid on their own request');
        const [profile, offer] = await Promise.all([
          eligibleDriver(uid),
          tx.get(driver.collection('offers').doc(rideId)),
        ]);
        if (owner || !profile.get('eligible') || !offer.exists)
          fail('permission-denied', 'Driver is not eligible');
        if (ride.status !== 'bidding' || Date.now() > ride.expiresAt)
          fail('failed-precondition', 'Bidding closed');
        const bids = { ...ride.bids };
        if (operation === 'withdraw' || operation==='decline') {
          if(input.expectedRevision!==undefined && input.expectedRevision!==(offer.get('revision')||0))fail('failed-precondition','Offer changed. Review it again.');
          if(operation==='decline')tx.delete(offer.ref);
          tx.set(outcome(uid),{rideId,state:operation==='decline'?'Declined':'Withdrawn',updatedAt:FieldValue.serverTimestamp()},{merge:true});
          delete bids[uid];
          if(operation!=='decline')tx.update(offer.ref, {
            submittedCents: FieldValue.delete(),
            costEstimate: FieldValue.delete(),
            revision: offer.get('revision')||bids[uid]?.revision||0,
          });
          update({ bids });
        } else {
          const [economics,fuel]=await Promise.all([tx.get(db.doc('vehicleEconomics/'+uid)),tx.get(require('firebase-admin').firestore().doc('vehicleEconomicsCache/californiaFuel'))]);
          const matched=economics.get('vehicleId')===profile.get('vehicleId') && economics.get('vehicleLabel')===(profile.get('publicVehicleLabel')||'');
          const vehicle = require('./vehicleEconomics').automatic({...profile.data(),...offer.data(),powertrain:profile.get('powertrain')||(matched?economics.get('fuel'):'')},matched?economics.get('selection'):null,fuel.get('prices')||{});

          if (!Number.isFinite(vehicle.pickupMiles) || !Number.isFinite(vehicle.pickupMinutes)) {
            if (!input.approach) fail('failed-precondition', 'Enter a pickup distance and time before reviewing this bid.');
            vehicle.pickupMiles = input.approach.miles;
            vehicle.pickupMinutes = input.approach.minutes;
            vehicle.approachSource = 'Driver estimate';
          }
          number(
            vehicle.pickupMiles,
            'Missing estimated approach distance',
            0,
            500
          );
          number(
            vehicle.pickupMinutes,
            'Missing estimated approach time',
            0,
            1440
          );
          result.quote = quote(input.cents, ride, vehicle, input.overrides);
          if (
            operation === 'bid' &&
            input.confirmEstimate &&
            input.confirmEstimate !==
              createHash('sha256')
                .update(JSON.stringify(result.quote))
                .digest('hex')
          )
            fail(
              'failed-precondition',
              'Estimate changed; review a fresh quote'
            );
          result.estimateId = createHash('sha256')
            .update(JSON.stringify(result.quote))
            .digest('hex');
          if (
            operation === 'bid' &&
            ((input.expectedRevision!==undefined && input.expectedRevision!==(offer.get('revision')||0)) || (bids[uid] && input.expectedRevision===undefined))
          )
            fail(
              'failed-precondition',
              'Review the current bid before changing it'
            );
          if (operation === 'bid') {
            tx.set(outcome(uid),{rideId,state:bids[uid]?'Revised':'Submitted',expiresAt:ride.expiresAt,cents:input.cents,estimate:result.quote,updatedAt:FieldValue.serverTimestamp()});
            tx.update(driver.collection('offers').doc(rideId), {
              submittedCents: input.cents,
              costEstimate: result.quote,
              revision: (offer.get('revision') || bids[uid]?.revision || 0) + 1,
            });
            const {
              driverFareCents,
              riderFeeCents,
              additionalChargesCents,
              totalCents,
              currency,
              policy,
              deductionCents,
              payoutCents,
            } = result.quote;
            bids[uid] = {
              driverId: uid,
              pickupMinutes: vehicle.pickupMinutes,
              vehicleLabel: profile.get('publicVehicleLabel')||null,
              driverName: profile.get('publicName')||null,
              photo: profile.get('publicPhotoUrl')||null,
              rating: profile.get('verifiedRating')??null,
              quote: {
                driverFareCents,
                riderFeeCents,
                additionalChargesCents,
                totalCents,
                currency,
                policy,
                deductionCents,
                payoutCents,
              },
              revision: (offer.get('revision') || bids[uid]?.revision || 0) + 1,
            };
            update({ bids });
          }
        }
      } else if (operation === 'accept') {
        if (!owner) fail('permission-denied', 'Rider only');
        const winner = id(input.driverId),
          bid = ride.bids[winner];
        if (
          ride.status !== 'bidding' ||
          Date.now() > ride.expiresAt ||
          !bid ||
          bid.revision !== input.revision
        )
          fail('failed-precondition', 'Offer changed or closed');
        const winnerProfile = await eligibleDriver(winner);
        const selectedMethod=input.paymentMethod??ride.paymentMethod;
        const wallet=await tx.get(db.doc('paymentPreferences/'+uid));
        if(selectedMethod!=='sim-declined'&&wallet.get('methods')&&!wallet.get('methods').includes(selectedMethod))fail('failed-precondition','Select a currently saved payment method');
        if (selectedMethod === 'sim-declined')
          fail(
            'failed-precondition',
            'Simulated payment declined; no driver awarded'
          );
        for(const bidder of Object.keys(ride.bids))tx.set(outcome(bidder),{state:bidder===winner?'Awarded':'Not selected',updatedAt:FieldValue.serverTimestamp()},{merge:true});
        tx.create(db.doc('standardActiveDrivers/' + winner), { rideId });
        for (const invited of ride.invitedDrivers)
          tx.delete(db.doc('driverDiscovery/' + invited + '/offers/' + rideId));
        update({
          driverDetails: {
            name:winnerProfile.get('publicName')||null,
            vehicle:winnerProfile.get('publicVehicleLabel')||null,
            plate:winnerProfile.get('publicLicensePlate')||null,
            phone:winnerProfile.get('tripContactPhone')||null,
            photo:winnerProfile.get('publicPhotoUrl')||null,
          },
          paymentMethod:selectedMethod,
          driverId: winner,
          acceptedBid: bid,
          status: 'awarded',
          paymentState: 'simulated_authorized',
        });
      } else if (operation === 'changeMethod') {
        if (
          !owner ||
          ride.status !== 'bidding' ||
          !allowedMethods.includes(input.paymentMethod)
        )
          fail('failed-precondition', 'Cannot change payment method');
        update({ paymentMethod: input.paymentMethod });
      } else if (operation === 'cancel' || operation === 'expire') {
        if (
          operation === 'expire' &&
          (ride.status !== 'bidding' || Date.now() < ride.expiresAt)
        )
          fail('failed-precondition', 'Request has not expired');
        if (!owner && !assigned) fail('permission-denied', 'Participants only');
        if (['completed', 'cancelled', 'expired'].includes(ride.status))
          fail('failed-precondition', 'Ride closed');
        if(ride.status==='bidding')for(const bidder of Object.keys(ride.bids))tx.set(outcome(bidder),{state:operation==='expire'?'Expired':'Cancelled',updatedAt:FieldValue.serverTimestamp()},{merge:true});
        if (ride.status === 'bidding')
          for (const invited of ride.invitedDrivers)
            tx.delete(
              db.doc('driverDiscovery/' + invited + '/offers/' + rideId)
            );
        tx.delete(db.doc('standardActiveRiders/'+ride.riderId));
        if (assigned || ride.driverId)
          tx.delete(db.doc('standardActiveDrivers/' + ride.driverId));
        update({
          status: operation === 'expire' ? 'expired' : 'cancelled',
          cancellationRole:operation==='expire'?null:owner?'rider':'driver',
          paymentState: 'void',
        });
      } else {
        if (!assigned) fail('permission-denied', 'Assigned driver only');
        if (
          operation === 'location' &&
          ['awarded', 'en_route', 'arrived', 'in_progress'].includes(
            ride.status
          )
        ) {
          update({
            location: {
              observedAt: FieldValue.serverTimestamp(),
              latitude: number(input.latitude, 'Latitude', -90, 90),
              longitude: number(input.longitude, 'Longitude', -180, 180),
            },
          });
        } else {
          const next = {
            awarded: 'en_route',
            en_route: 'arrived',
            arrived: 'in_progress',
            in_progress: 'completed',
          }[ride.status];
          if (!next || operation !== next)
            fail('failed-precondition', 'Invalid transition');
          const acceptedEstimate=next==='completed'?(await tx.get(outcome(uid))).get('estimate'):null;
          const changes = { status: next };
          if(next==='en_route')changes.enRouteAt=FieldValue.serverTimestamp();
          if (next === 'completed') {
            changes.paymentState = 'simulated_captured';
            tx.delete(db.doc('standardActiveRiders/'+ride.riderId));
            tx.delete(db.doc('standardActiveDrivers/' + uid));
            const fare = ride.acceptedBid.quote;
            const deduction = fare.deductionCents;
            tx.create(db.collection('payments').doc(rideId), {
              rideId,
              riderId: ride.riderId,
              simulated: true,
              amountCents: fare.totalCents,
              paymentMethod: ride.paymentMethod,
            });
            tx.create(db.collection('earnings').doc(rideId), {
              rideId,
              driverId: uid,
              simulated: true,
              activeSeconds: ride.enRouteAt?.toMillis ? Math.max(0, Math.round((Date.now()-ride.enRouteAt.toMillis())/1000)) : null,
              amountCents: fare.payoutCents, grossCents:fare.driverFareCents, settledAt:FieldValue.serverTimestamp(), estimate:acceptedEstimate||null,
              deductionCents: deduction,
            });
          }
          update(changes);
        }
      }
    }
    if(operation==='quote')return result;
    tx.create(replay, {
      fingerprint,
      result,
      actor: uid,
      operation,
      createdAt: FieldValue.serverTimestamp(),
    });
    return result;
  });
}
module.exports = { operate, quote };
