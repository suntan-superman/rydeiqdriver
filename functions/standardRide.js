const fees = require('./feePolicy');
const { testWorkspace, currentDriver } = require('./testWorkspace');
const functions = require('firebase-functions');
const { FieldValue } = require('firebase-admin/firestore');
const { createHash } = require('node:crypto');
const localFuel = require('./localFuel');
const reservations = require('./reservations');
const cancellationReasons = require('./cancellationReasons');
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
function quote(cents, route, vehicle, overrides = {}, fee = null) {
  if (!Number.isSafeInteger(cents))
    fail('invalid-argument', 'Bid must be integer cents');
  number(
    cents,
    'Bid outside simulation limits',
    fee?.minimum ?? route.minBidCents ?? 100,
    route.maxBidCents ?? 100000
  );
  number(route.tripMinutes,'Invalid passenger duration',1,1440);
  if(vehicle.pickupMinutes!=null) number(vehicle.pickupMinutes,'Invalid approach duration',0,1440);
  const miles = vehicle.pickupMiles==null ? null : number(route.passengerMiles,'Invalid passenger miles',0.01,500) + number(vehicle.pickupMiles,'Invalid approach miles',0,500);
  const electric = vehicle.powertrain === 'electric';
  const effectiveEfficiency = overrides.efficiency ?? vehicle.efficiency;
  const efficiency = effectiveEfficiency == null ? null : number(effectiveEfficiency,'Invalid efficiency',0.01,500);
  const currentPrice = Number.isFinite(vehicle.priceAsOfMs) && Date.now()-vehicle.priceAsOfMs>7*86400000 ? null : vehicle.price;
  const energyRate = overrides.price ?? currentPrice;
  const price = energyRate == null ? null : number(energyRate,'Invalid energy price',0,100);
  const energy = miles===null || vehicle.plugInHybrid || efficiency===null || price===null ? null : Math.round((miles / efficiency) * price * 100);
  const wear = miles===null ? null : Math.round(
    miles * number(overrides.wearCentsPerMile ?? vehicle.wearCentsPerMile ?? 20, 'Invalid wear', 0, 500)
  );
  const deduction = fee?.fee ?? Math.round((cents * 15) / 100);
  const minutes = vehicle.pickupMinutes==null ? null : number(
    route.tripMinutes + vehicle.pickupMinutes,
    'Invalid trip duration',
    1,
    2880
  );
  const net = energy===null ? null : cents - deduction - energy - wear;
  return {
    currency: 'USD',
    policy: fee?.version ?? 'simulation-v1',
    ...(fee ? {fee} : {}),
    driverFareCents: cents,
    riderFeeCents: 0,
    additionalChargesCents: 0,
    totalCents: cents,
    deductionCents: deduction,
    payoutCents: cents - deduction,
    energyCents: energy,
    approachExpenseCents: energy===null ? null : Math.round((energy+wear)*vehicle.pickupMiles/miles),
    passengerExpenseCents: energy===null ? null : energy+wear-Math.round((energy+wear)*vehicle.pickupMiles/miles),
    priceAsOfMs: overrides.price==null?(vehicle.priceAsOfMs??null):null,
    wearCents: wear,
    estimatedNetCents: net,
    estimatedHourlyCents: minutes===null || net===null ? null : Math.round((net * 60) / minutes),
    miles,
    minutes,
    efficiency,
    price,
    unit: electric ? 'kWh' : 'gallon',
    efficiencySource: overrides.efficiency!=null?'manual':vehicle.efficiencySource||'Vehicle profile',
    priceSource: overrides.price!=null?'manual':vehicle.priceSource||'Vehicle profile',
    fuelGrade:vehicle.grade||'unknown', vehicleId:vehicle.vehicleId||null,
    priceStatus:overrides.price!=null?'manual':vehicle.priceStatus||'unknown',
    priceRetrievedAt:overrides.price!=null?null:vehicle.priceRetrievedAt||null,
    wearCentsPerMile:overrides.wearCentsPerMile??vehicle.wearCentsPerMile??20,
    pickupMinutes:vehicle.pickupMinutes,passengerMinutes:route.tripMinutes,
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
  return {approachSource:'Driver pickup estimate required'};
}
function dispatchVerified(profile,application){
  if(profile.get('eligible')!==true || !profile.get('vehicleId'))return false;
  const status=application.get('webApplication.status')||application.get('status');
  if (profile.get('existingAccount')) return !profile.get('retiredVehicle'); // currentDriver checks the canonical record inside the transaction.
  if (process.env.GCLOUD_PROJECT === 'ryde-9d4bf' && !['approved','active'].includes(status)) return false;
  if(['suspended','rejected'].includes(status))return false;
  return require('./accountCoverage').allowed(profile.data(),application.get('webApplication.fields'));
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
    !allowedMethods.includes(input.paymentMethod) && input.paymentMethod !== 'stripe-test'
  )
    fail('invalid-argument', 'Select a simulated payment method');
  if (!local) {
    const riderOperations = ['create','accept','acceptReplacement','changeMethod','saveDefault','addMethod','removeMethod'];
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
  let localPrices = null;
  if (['quote', 'bid'].includes(operation)) {
    try {
      const point = (await ref.get()).get('pickupPoint');
      const wait = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), 3000))]);
      // Both refreshes are lock-protected and bounded; the quote answers with the best price available after 3 s.
      [localPrices] = await Promise.all([
        wait(localFuel.getLocalFuelPrices(point)),
        wait(require('./vehicleEconomics').refreshFuelIfStale()),
      ]);
    } catch {
      localPrices = null;
    }
  }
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
      const [profile,cooldown,application,activeDriver]=await Promise.all([tx.get(profileRef),tx.get(db.doc('driver_cooldowns/'+uid)),tx.get(db.doc('driverApplications/'+uid)),tx.get(db.doc('standardActiveDrivers/'+uid))]);
      if(!input.online&&activeDriver.exists)fail('failed-precondition','Complete or cancel the active ride before going offline.');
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
      let proposedFareCents;
      if (input.proposedFareCents !== undefined) {
        proposedFareCents = input.proposedFareCents;
        if (!Number.isSafeInteger(proposedFareCents) || proposedFareCents > 100000)
          fail('invalid-argument', 'Enter a proposed total fare in dollars and cents.');
        const activeFee = await fees.active(tx, db);
        const minimum = (activeFee.services.standard || activeFee.defaultSchedule).minimum;
        if (proposedFareCents < minimum)
          fail('invalid-argument', 'The minimum proposed fare is $' + (minimum / 100).toFixed(2) + '.');
      }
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
      const scheduled = input.scheduledPickupAtMs !== undefined;
      const reservationPolicy = scheduled ? reservations.policy((await tx.get(require('firebase-admin').firestore().doc('appConfig/reservationSettings'))).data()) : null;
      if (scheduled) {
        try { reservations.validatePickup(input.scheduledPickupAtMs, reservationPolicy); }
        catch (error) { fail('invalid-argument', error.message); }
      }
      const riderClaim=db.doc('standardActiveRiders/'+uid);
      if (!scheduled && (await tx.get(riderClaim)).exists) fail('failed-precondition','Finish or cancel the active standard ride first');
      const preferences = await tx.get(db.doc('paymentPreferences/' + uid));
      const drivers = await tx.get(
        db
          .collection('driverDiscovery')
          .where('eligible', '==', true)
          .limit(100)
      );
      const pickupPoint = input.pickupPoint;
      if (pickupPoint) {
        number(pickupPoint.latitude, 'Invalid pickup latitude', -90, 90);
        number(pickupPoint.longitude, 'Invalid pickup longitude', -180, 180);
      }
      const dropoffPoint = input.dropoffPoint;
      if (dropoffPoint) {
        number(dropoffPoint.latitude, 'Invalid destination latitude', -90, 90);
        number(dropoffPoint.longitude, 'Invalid destination longitude', -180, 180);
      }
      const { booking, passenger, saveGuest } = await require('./passengerManagement').selected(input.passenger, context.auth, tx);
      if (input.pickupConfirmation && input.pickupConfirmation.confirmed !== true)
        fail('failed-precondition', 'Confirm the pickup location and passenger before requesting offers.');
      const confirmation = input.pickupConfirmation ? { confirmed: true, distanceFeet: Number.isFinite(input.pickupConfirmation.distanceFeet)
        ? number(input.pickupConfirmation.distanceFeet, 'Invalid pickup distance', 0, 1000000) : null,
        manual: input.pickupConfirmation.manual === true } : { confirmed: false, legacy: true };
      const available = [];
      for (const d of drivers.docs) {
        if (d.id === uid || !d.get('vehicleId') || (d.get('verifiedPassengerSeats')??1)<passengerCount) continue;
        const [active, cooldown, application] = await Promise.all([
          tx.get(db.doc('standardActiveDrivers/' + d.id)),
          tx.get(db.doc('driver_cooldowns/' + d.id)),tx.get(db.doc('driverApplications/'+d.id)),
        ]);
        if (
          dispatchVerified(d,application) && await currentDriver(tx,d) && (scheduled || (d.get('online') === true && !active.exists)) &&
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
            rideId, riderId:uid, passengerCount, bookedForOther: passenger.kind !== 'self', pickupArea:pickupLabel?'Pickup near '+pickupLabel:pickupArea(pickup),destinationArea:destinationLabel?'Destination near '+destinationLabel:pickupArea(dropoff).replace(/^Pickup/, 'Destination'),
            passengerMiles,
            tripMinutes,
            ...(proposedFareCents === undefined ? {} : { proposedFareCents }),
            expiresAt,
            ...(scheduled ? { scheduledPickupAtMs: input.scheduledPickupAtMs, timeZone: 'America/Los_Angeles' } : {}),
            ...approach(d.data()),
          });
      }
      if (!scheduled) tx.create(riderClaim,{rideId});
      if (saveGuest) {
        const saved = require('firebase-admin').firestore().collection('accountPassengers').doc(uid).collection('entries').doc();
        const { kind, ...details } = passenger;
        tx.create(saved, { ...details, updatedAt: FieldValue.serverTimestamp() });
      }
      // Contact numbers are kept in a server-only document; ride snapshots are
      // readable by both participants and must never contain personal numbers.
      tx.create(db.doc('rideContacts/' + rideId), {
        riderId: uid, bookingPhone: booking.phone || null,
        passengerPhone: passenger.phone || null,
      });
      const publicBooking = {...booking}, publicPassenger = {...passenger};
      delete publicBooking.phone;
      delete publicPassenger.phone;
      tx.create(ref, {
        riderId: uid,
        booking: publicBooking, passenger: publicPassenger, financiallyResponsibleUid: uid,
        pickupConfirmation: confirmation,
        ...(pickupPoint ? {pickupPoint:{latitude:pickupPoint.latitude,longitude:pickupPoint.longitude}} : {}),
        ...(dropoffPoint ? {dropoffPoint:{latitude:dropoffPoint.latitude,longitude:dropoffPoint.longitude}} : {}),
        pickup,
        dropoff,
        passengerMiles,
        tripMinutes,
        passengerCount,
        ...(proposedFareCents === undefined ? {} : { proposedFareCents }),
        ...(scheduled ? {reservation: {pickupAtMs: input.scheduledPickupAtMs,
          timeZone: 'America/Los_Angeles', policy: reservationPolicy,
          paymentReadiness: 'simulated', confirmedByDriver: false}} : {}),
        market:'Bakersfield',simulated:true,serviceType: 'standard',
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
          !dispatchVerified(profile,application) || !(await currentDriver(tx,profile)) || (!ride.reservation && profile.get('online')!==true) || (profile.get('verifiedPassengerSeats')??1)<(ride.passengerCount??1) ||
          cooldown.get('until_ts')?.toMillis() > Date.now() ||
          eligibility.get('status') === 'locked_after_cancel' ||
          (!ride.reservation && active.exists)
        )
          fail('failed-precondition', 'Driver currently ineligible');
        return profile;
      }
      const update = (data) =>
        tx.update(ref, { ...data, version: ride.version + 1 });
      if (['bid', 'quote', 'withdraw','decline'].includes(operation)) {
        const replacement = ride.status === 'confirmed' && ride.reservation?.replacement?.phase === 'bidding';
        const offerDeadline = replacement ? ride.reservation.replacement.expiresAt : ride.expiresAt;
        const driver = db.collection('driverDiscovery').doc(uid);
        if (owner)
          fail('permission-denied', 'Riders cannot bid on their own request');
        const [profile, offer] = await Promise.all([
          eligibleDriver(uid),
          tx.get(driver.collection('offers').doc(rideId)),
        ]);
        if (owner || !profile.get('eligible') || !offer.exists)
          fail('permission-denied', 'Driver is not eligible');
        if ((!replacement && ride.status !== 'bidding') || Date.now() > offerDeadline ||
            (replacement && !ride.reservation.replacement.invitedDrivers.includes(uid)))
          fail('failed-precondition', 'Bidding closed');
        const bids = { ...(replacement ? ride.reservation.replacement.bids : ride.bids) };
        let automaticPolicyVersion = null;
        if (operation === 'bid' && input.automatic === true) {
          if (replacement || ride.reservation || ride.serviceType !== 'standard' ||
              (offer.get('revision') || 0) !== 0 || bids[uid])
            fail('failed-precondition', 'Automatic bidding is unavailable for this request.');
          const [automaticPolicy, previousOutcome] = await Promise.all([
            tx.get(db.doc('automaticBidPolicies/' + uid)), tx.get(outcome(uid)),
          ]);
          if (automaticPolicy.get('enabled') !== true ||
              automaticPolicy.get('version') !== input.automaticPolicyVersion ||
              ['Withdrawn', 'Declined'].includes(previousOutcome.get('state')))
            fail('failed-precondition', 'Automatic bidding was paused or this offer was withdrawn.');
          automaticPolicyVersion = input.automaticPolicyVersion;
        }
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
          update({ [replacement ? 'reservation.replacement.bids' : 'bids']: bids });
        } else {
          const root=require('firebase-admin').firestore(), vehicleId=profile.get('vehicleId');
          const [economics,fuel,preference,fleetCar]=await Promise.all([tx.get(db.doc('vehicleEconomics/'+uid)),tx.get(root.doc('vehicleEconomicsCache/californiaFuel')),tx.get(root.doc('accountPreferences/'+uid)),
            vehicleId?tx.get(root.doc('accountFleet/'+uid+'/vehicles/'+vehicleId)):Promise.resolve(null)]);
          const matched=economics.get('vehicleId')===vehicleId && economics.get('vehicleLabel')===(profile.get('publicVehicleLabel')||'');
          const fleetSelection=fleetCar?.exists && fleetCar.get('label')===(profile.get('publicVehicleLabel')||'') ? fleetCar.get('selection') : null;
          const selection=(matched&&economics.get('selection'))||fleetSelection||null;
          const preferred=Number(preference.get('driver.efficiency'));
          const manualEfficiency=preferred>=5&&preferred<=150?preferred:(matched?economics.get('manualEfficiency'):null);
          const vehicle = require('./vehicleEconomics').automatic({...profile.data(),...offer.data(),powertrain:profile.get('powertrain')||(matched?economics.get('fuel'):''),manualEfficiency},selection,localFuel.mergePrices(fuel.get('prices')||{},localPrices));

          if (ride.reservation || !Number.isFinite(offer.get('pickupMiles')) || !Number.isFinite(offer.get('pickupMinutes')) || offer.get('approachSource')==='Driver profile fallback') {
            vehicle.pickupMiles = ride.reservation ? null : input.approach ? number(input.approach.miles,'Invalid approach miles',0,500) : null;
            vehicle.pickupMinutes = ride.reservation ? null : input.approach ? number(input.approach.minutes,'Invalid approach minutes',0,1440) : null;
            vehicle.approachSource = ride.reservation ? 'Future approach unknown; partial estimate' : input.approach ? 'Driver estimate' : 'Approach unavailable';
          }
          const now = Date.now();
          const [policy,activity] = await Promise.all([fees.active(tx,db), fees.qualification(tx,db,uid,now)]);
          const fee = fees.calculate(policy,'standard',input.cents,activity,now);
          result.quote = quote(input.cents, ride, vehicle, input.overrides, fee);
          if (ride.reservation) {
            const passengerOnly = quote(input.cents, ride,
              {...vehicle,pickupMiles:0,pickupMinutes:0},input.overrides,fee);
            result.quote.passengerExpenseCents = passengerOnly.energyCents == null || passengerOnly.wearCents == null
              ? null : passengerOnly.energyCents + passengerOnly.wearCents;
            result.quote.passengerEnergyCents = passengerOnly.energyCents;
            result.quote.passengerWearCents = passengerOnly.wearCents;
          }
          if(result.quote.estimatedNetCents===null && input.economicsVersion!==2) fail('failed-precondition','Update the driver app to review a partial expense estimate.');
          result.estimateId = createHash('sha256')
            .update(JSON.stringify([uid,rideId,offer.get('revision')||0,offerDeadline,result.quote]))
            .digest('hex');
          result.quote.qualificationAsOf = now;
          result.quote.expiresAt = offerDeadline;
          const previewRef=outcome(uid).collection('previews').doc('current');
          if(operation==='quote'){
            tx.set(previewRef,{token:result.estimateId,expiresAt:offerDeadline,asOf:now});
          }else{
            const preview=await tx.get(previewRef);
            if(!preview.exists || input.confirmEstimate!==result.estimateId || preview.get('token')!==result.estimateId || now>=preview.get('expiresAt'))
              fail('failed-precondition','Review a fresh estimate and confirm the current fee before submitting.');
            result.quote.qualificationAsOf=preview.get('asOf');
          }
          if (
            operation === 'bid' &&
            ((input.expectedRevision!==undefined && input.expectedRevision!==(offer.get('revision')||0)) || (bids[uid] && input.expectedRevision===undefined))
          )
            fail(
              'failed-precondition',
              'Review the current bid before changing it'
            );
          if (operation === 'bid') {
            const revision=(offer.get('revision')||0)+1;
            const source=automaticPolicyVersion == null ? 'manual' : 'automatic';
            tx.create(outcome(uid).collection('revisions').doc((replacement?`replacement-${ride.reservation.replacement.requestedAtMs}-`:'')+String(revision)),{revision,estimate:result.quote,source,automaticPolicyVersion,createdAt:FieldValue.serverTimestamp()});
            tx.set(outcome(uid),{rideId,state:bids[uid]?'Revised':'Submitted',expiresAt:offerDeadline,cents:input.cents,estimate:result.quote,source,automaticPolicyVersion,updatedAt:FieldValue.serverTimestamp()});
            tx.update(driver.collection('offers').doc(rideId), {
              submittedCents: input.cents,
              costEstimate: result.quote,
              source, automaticPolicyVersion,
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
              vehicleGeneration: profile.get('vehicleGeneration')||0,
              driverId: uid,
              pickupMinutes: vehicle.pickupMinutes,
              vehicleLabel: profile.get('publicVehicleLabel')||null,
              driverName: profile.get('publicName')||null,
              photo: profile.get('publicPhotoUrl')||null,
              rating: profile.get('verifiedRating')??null,
              source, automaticPolicyVersion,
              submittedAtMs: now,
              expenseEstimate: automaticPolicyVersion == null ? null : result.quote,
              quote: {
                feeVersion: fee.version, serviceCategory: fee.category,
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
            update(replacement ? {'reservation.replacement.bids':bids} :
              { bids, firstBidAt:ride.firstBidAt||FieldValue.serverTimestamp(), bidCount:(ride.bidCount||0)+1 });
          }
        }
      } else if (operation === 'acceptReplacement') {
        if (!owner || !ride.reservation || ride.status !== 'confirmed' ||
            ride.reservation.replacement?.phase !== 'bidding' ||
            Date.now() > ride.reservation.replacement.expiresAt)
          fail('failed-precondition','Replacement offers are no longer open.');
        const replacement = ride.reservation.replacement;
        const winner = id(input.driverId), bid = replacement.bids?.[winner];
        if (!bid || bid.revision !== input.revision || winner === ride.driverId)
          fail('failed-precondition','Select a current replacement offer.');
        if (ride.paymentMethod === 'stripe-test' && ride.stripeIntentId)
          fail('failed-precondition','Use the test payment replacement flow to release the previous authorization first.');
        const material = bid.quote.totalCents !== ride.acceptedBid.quote.totalCents ||
          bid.quote.serviceCategory !== ride.acceptedBid.quote.serviceCategory;
        if (material && input.approveMaterialChange !== true)
          fail('failed-precondition','Review and explicitly approve the changed fare before switching drivers.');
        const winnerProfile = await eligibleDriver(winner);
        let replacementIntentId = null, originalIntentId = ride.stripeIntentId || null,
          recoveryRef = null, replacementStoredRef = null, replacementStored = null, replacementAccountId = null;
        if (ride.paymentMethod === 'stripe-test') {
          const storedRef = db.doc('stripeTestReservations/'+rideId);
          const stored = await tx.get(storedRef);
          replacementStoredRef = storedRef;
          replacementStored = stored;
          if (!stored.exists || stored.get('riderId')!==uid)
            fail('failed-precondition','Test payment reservation record is unavailable.');
          recoveryRef = db.doc('stripeTestReservationRecoveries/'+rideId);
          const recovery = await tx.get(recoveryRef);
          if (recovery.exists) {
            replacementIntentId = recovery.get('newIntentId');
            originalIntentId = recovery.get('previousIntentId') || originalIntentId;
            if (recovery.get('status') !== 'authorized' ||
                recovery.get('replacementDriverId') !== winner ||
                recovery.get('replacementRevision') !== bid.revision ||
                stored.get('driverId') !== ride.driverId ||
                !/^pi_[\w]+$/.test(replacementIntentId || ''))
              fail('failed-precondition','Replacement test authorization is not ready.');
            const authorization = await tx.get(db.doc('stripeTestAuthorizations/'+replacementIntentId));
            if (!authorization.exists || authorization.get('status') !== 'authorized' ||
                authorization.get('driverId') !== winner || authorization.get('rideId') !== rideId ||
                authorization.get('amountCents') !== bid.quote.totalCents ||
                authorization.get('feeCents') !== bid.quote.deductionCents)
              fail('failed-precondition','Replacement authorization does not match the approved fare.');
            replacementAccountId = recovery.get('connectedAccountId');
          } else if (stored.get('driverId') !== winner || stored.get('revision') !== bid.revision ||
                     !stored.get('connectedAccountId')) {
            fail('failed-precondition','Save the replacement test payment destination before approval.');
          }
        }
        if ((bid.vehicleGeneration || 0) !== (winnerProfile.get('vehicleGeneration') || 0))
          fail('failed-precondition','The replacement driver changed vehicles. Request a revised offer.');
        const existing = await tx.get(db.collection('rideRequests').where('driverId','==',winner).limit(100));
        if (reservations.conflicts({id:rideId,...ride}, existing.docs.map(doc=>({id:doc.id,...doc.data()})),ride.reservation.policy))
          fail('failed-precondition','This driver has a conflicting reservation. Choose another offer.');
        if (replacementIntentId) tx.update(replacementStoredRef,{driverId:winner,revision:bid.revision,
          connectedAccountId:replacementAccountId,intentId:replacementIntentId,
          authorizationAttempt:(replacementStored.get('authorizationAttempt') || 0) + 1});
        for (const invited of replacement.invitedDrivers)
          tx.delete(db.doc('driverDiscovery/'+invited+'/offers/'+rideId));
        for (const bidder of Object.keys(replacement.bids))
          tx.set(outcome(bidder),{state:bidder===winner?'Awarded':'Not selected',updatedAt:FieldValue.serverTimestamp()},{merge:true});
        update({driverId:winner,acceptedBid:bid,
          ...(ride.paymentMethod==='stripe-test'?{
            paymentState:replacementIntentId?'stripe_test_authorized':'stripe_test_pending_authorization',
            ...(replacementIntentId?{stripeIntentId:replacementIntentId}:{})}:{}),
          driverDetails:{name:winnerProfile.get('publicName')||null,
            vehicle:winnerProfile.get('publicVehicleLabel')||null,
            plate:winnerProfile.get('publicLicensePlate')||null,
            photo:winnerProfile.get('publicPhotoUrl')||null},
          'reservation.driverUnable':false,'reservation.confirmedByDriver':false,
          'reservation.replacement.phase':'accepted',
          'reservation.replacement.acceptedAtMs':Date.now(),
          'reservation.replacement.acceptedDriverId':winner,
          'reservation.replacement.passengerApprovedMaterialChange':material,
          'reservation.paymentReadiness':ride.paymentMethod==='stripe-test'?
            replacementIntentId?'authorized':'pending_authorization':'simulated'});
        if (replacementIntentId) tx.update(recoveryRef,{status:'completed',
          completedAt:FieldValue.serverTimestamp()});
        tx.create(db.collection('reservationEvents').doc(`${rideId}_replacement_award_${replacement.requestedAtMs}`),{
          rideId,type:'replacement_awarded',description:material?
            'Passenger approved a replacement driver and changed fare.':
            'Passenger approved a replacement driver at the existing fare.',
          originalDriverId:ride.driverId,replacementDriverId:winner,
          originalFareCents:ride.acceptedBid.quote.totalCents,
          replacementFareCents:bid.quote.totalCents,
          originalFeeVersion:ride.acceptedBid.quote.feeVersion || ride.acceptedBid.quote.policy || null,
          replacementFeeVersion:bid.quote.feeVersion || bid.quote.policy || null,
          originalIntentId,replacementIntentId,
          actor:uid,createdAt:FieldValue.serverTimestamp()});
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
        if((bid.vehicleGeneration||0)!==(winnerProfile.get('vehicleGeneration')||0)) fail('failed-precondition','Driver vehicle changed. Request a revised offer.');
        if (ride.reservation) {
          const existing = await tx.get(db.collection('rideRequests').where('driverId', '==', winner).limit(100));
          if (reservations.conflicts({id:rideId,...ride}, existing.docs.map(doc => ({id:doc.id,...doc.data()})), ride.reservation.policy))
            fail('failed-precondition','This driver already has a conflicting reservation. Choose another offer.');
        } else {
          const upcoming = await tx.get(db.collection('rideRequests').where('driverId', '==', winner).limit(100));
          const expectedMinutes = ride.tripMinutes + Math.max(0, Number(bid.pickupMinutes) || 0);
          if (upcoming.docs.some(doc => doc.get('status') === 'confirmed' &&
              Number.isFinite(doc.get('reservation')?.pickupAtMs) &&
              reservations.overlaps(Date.now(), expectedMinutes, doc.get('reservation').pickupAtMs,
                doc.get('tripMinutes') || 0, doc.get('reservation').policy?.bufferMinutes ?? 30)))
            fail('failed-precondition','This driver has an approaching reservation. Choose another offer.');
        }
        const selectedMethod=input.paymentMethod??ride.paymentMethod;
        const wallet=await tx.get(db.doc('paymentPreferences/'+uid));
        if(selectedMethod!=='sim-declined' && selectedMethod!=='stripe-test' && wallet.get('methods')&&!wallet.get('methods').includes(selectedMethod))fail('failed-precondition','Select a currently saved payment method');
        if (selectedMethod === 'sim-declined')
          fail(
            'failed-precondition',
            'Simulated payment declined; no driver awarded'
          );
        if (selectedMethod === 'stripe-test' && ride.reservation) {
          const saved = await tx.get(db.doc('stripeTestReservations/' + rideId));
          if (!saved.exists || saved.get('riderId') !== uid || saved.get('driverId') !== winner ||
              saved.get('revision') !== bid.revision || !/^pm_[\w]+$/.test(saved.get('paymentMethodId') || ''))
            fail('failed-precondition','Save a Stripe test card before confirming this reservation.');
        }
        if (selectedMethod === 'stripe-test' && !ride.reservation) {
          if (!/^pi_[\w]+$/.test(input.stripeIntentId || '')) fail('invalid-argument','Invalid test authorization.');
          const authorization=await tx.get(db.doc('stripeTestAuthorizations/'+input.stripeIntentId));
          if (!authorization.exists || authorization.get('status')!=='authorized' ||
              authorization.get('rideId')!==rideId || authorization.get('riderId')!==uid ||
              authorization.get('driverId')!==winner || authorization.get('revision')!==bid.revision ||
              authorization.get('amountCents')!==bid.quote.totalCents ||
              authorization.get('feeCents')!==bid.quote.deductionCents)
            fail('failed-precondition','Test payment authorization does not match this offer.');
        }
        for(const bidder of Object.keys(ride.bids))tx.set(outcome(bidder),{state:bidder===winner?'Awarded':'Not selected',updatedAt:FieldValue.serverTimestamp()},{merge:true});
        if (!ride.reservation) tx.create(db.doc('standardActiveDrivers/' + winner), { rideId });
        for (const invited of ride.invitedDrivers)
          tx.delete(db.doc('driverDiscovery/' + invited + '/offers/' + rideId));
        update({
          driverDetails: {
            name:winnerProfile.get('publicName')||null,
            vehicle:winnerProfile.get('publicVehicleLabel')||null,
            plate:winnerProfile.get('publicLicensePlate')||null,
            photo:winnerProfile.get('publicPhotoUrl')||null,
          },
          paymentMethod:selectedMethod,
          ...(selectedMethod==='stripe-test' && !ride.reservation ? {stripeIntentId:input.stripeIntentId} : {}),
          ...(ride.reservation ? {reservation:{...ride.reservation, confirmedAtMs:Date.now(),
            paymentReadiness:selectedMethod==='stripe-test'?'pending_authorization':'simulated'}} : {}),
          driverId: winner,
          acceptedBid: bid,
          awardedAt: FieldValue.serverTimestamp(),
          status: ride.reservation ? 'confirmed' : 'awarded',
          paymentState: ride.reservation ? selectedMethod==='stripe-test'?'stripe_test_pending_authorization':'simulated_reserved' :
            selectedMethod==='stripe-test'?'stripe_test_authorized':'simulated_authorized',
        });
      } else if (operation === 'confirmReservation') {
        if (!ride.reservation || !assigned || ride.status !== 'confirmed') fail('failed-precondition','No confirmed reservation to acknowledge.');
        if (ride.reservation.driverUnable) fail('failed-precondition','This reservation needs replacement coordination.');
        if (!ride.reservation.confirmedByDriver)
          update({'reservation.confirmedByDriver':true,'reservation.driverConfirmedAtMs':Date.now()});
        result.alreadyConfirmed = ride.reservation.confirmedByDriver === true;
      } else if (operation === 'unableReservation') {
        if (!ride.reservation || !assigned || ride.status !== 'confirmed')
          fail('failed-precondition','No confirmed reservation to update.');
        if (!ride.reservation.driverUnable) update({'reservation.driverUnable':true,
          'reservation.driverUnableAtMs':Date.now(), 'reservation.confirmedByDriver':false});
        result.alreadyReported = ride.reservation.driverUnable === true;
      } else if (operation === 'changeMethod') {
        if (
          !owner ||
          ride.status !== 'bidding' ||
          !allowedMethods.includes(input.paymentMethod)
        )
          fail('failed-precondition', 'Cannot change payment method');
        update({ paymentMethod: input.paymentMethod });
      } else if (operation === 'cancel' || operation === 'expire') {
        let cancellation = null;
        if (operation === 'cancel') {
          if (!owner && !assigned) fail('permission-denied', 'Participants only');
          try { cancellation = input.reasonCode === undefined
            ? {code:'legacy_unrecorded',label:'Reason unavailable',comment:''}
            : cancellationReasons.validate(owner ? 'rider' : 'driver', input.reasonCode, input.comment || ''); }
          catch (error) { fail('invalid-argument', error.message); }
        }
        if (operation === 'cancel' && assigned && ride.reservation && ride.status === 'confirmed') {
          if (!ride.reservation.driverUnable) update({'reservation.driverUnable':true,
            'reservation.driverUnableAtMs':Date.now(),'reservation.confirmedByDriver':false});
          if (!ride.reservation.driverUnable) tx.create(db.doc('rideCancellations/'+rideId+'_replacement'), {
            rideId, reservationId:ride.reservation.id||rideId, riderId:ride.riderId, driverId:uid,
            actorId:uid, actorRole:'driver', reasonCode:cancellation.code, reasonLabel:cancellation.label,
            comment:cancellation.comment, reportedBy:uid, rideState:ride.status,
            classification:'reservation_replacement', reviewStatus:'unreviewed',
            scheduledPickupAtMs:ride.reservation.pickupAtMs||null,
            advanceNoticeMinutes:ride.reservation.pickupAtMs?Math.round((ride.reservation.pickupAtMs-Date.now())/60000):null,
            stripeIntentId:ride.stripeIntentId||null, simulated:!ride.stripeIntentId,
            createdAt:FieldValue.serverTimestamp(),
          });
          result.replacementRequired = true;
        } else {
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
        if (!ride.reservation || !['bidding','confirmed'].includes(ride.status)) tx.delete(db.doc('standardActiveRiders/'+ride.riderId));
        if ((!ride.reservation || !['bidding','confirmed'].includes(ride.status)) && (assigned || ride.driverId))
          tx.delete(db.doc('standardActiveDrivers/' + ride.driverId));
        if (operation === 'cancel') {
          const postAward = !!ride.driverId;
          const exempt = ['legacy_unrecorded','safety_concern','driver_requested','passenger_requested','vehicle_concern','incorrect_information','passenger_absent','unable_to_contact'].includes(cancellation.code);
          const classification = cancellation.code === 'safety_concern' ? 'safety_related' :
            cancellation.code === 'passenger_absent' ? 'reported_no_show' :
            ride.reservation ? 'scheduled_reservation_cancellation' :
            !postAward ? 'pre_award_rider_withdrawal' :
            owner ? 'post_award_rider_cancellation' : 'post_award_driver_cancellation';
          tx.create(db.doc('rideCancellations/'+rideId), {
            rideId, reservationId:ride.reservation?.id||null, riderId:ride.riderId,
            driverId:ride.driverId||null, actorId:uid, actorRole:owner?'rider':'driver',
            reasonCode:cancellation.code, reasonLabel:cancellation.label, comment:cancellation.comment,
            reportedBy:uid, rideState:ride.status, driverAwarded:postAward,
            driverApproaching:['en_route','arrived','in_progress'].includes(ride.status),
            arrivalRecorded:['arrived','in_progress'].includes(ride.status),
            scheduledPickupAtMs:ride.reservation?.pickupAtMs||null,
            advanceNoticeMinutes:ride.reservation?.pickupAtMs?Math.round((ride.reservation.pickupAtMs-Date.now())/60000):null,
            stripeIntentId:ride.stripeIntentId||null, paymentState:ride.paymentState||null,
            simulated:!ride.stripeIntentId, stripeTest:!!ride.stripeIntentId,
            classification, attributable:postAward&&!exempt,
            reviewStatus:exempt?'needs_review':'unreviewed', createdAt:FieldValue.serverTimestamp(),
          });
        }
        update({
          status: operation === 'expire' ? 'expired' : 'cancelled',
          closedAt:FieldValue.serverTimestamp(),
          cancellationRole:operation==='expire'?null:owner?'rider':'driver',
          ...(cancellation?{cancellationReasonCode:cancellation.code,cancellationReasonLabel:cancellation.label}:{}),
          paymentState: ride.stripeIntentId?'stripe_test_void_pending':'void',
        });
        }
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
            confirmed: 'en_route',
            en_route: 'arrived',
            arrived: 'in_progress',
            in_progress: 'completed',
          }[ride.status];
          if (!next || operation !== next)
            fail('failed-precondition', 'Invalid transition');
          if (ride.reservation && next === 'en_route') {
            if (ride.reservation.driverUnable)
              fail('failed-precondition','Operations is coordinating a replacement driver.');
            if (Date.now() < ride.reservation.pickupAtMs - ride.reservation.policy.activationLeadMinutes * 60000)
              fail('failed-precondition','This reservation is not yet ready for pickup.');
            if (ride.paymentMethod === 'stripe-test' && ride.paymentState !== 'stripe_test_authorized')
              fail('failed-precondition','The passenger test payment needs attention before pickup.');
            const riderClaim=db.doc('standardActiveRiders/'+ride.riderId);
            const driverClaim=db.doc('standardActiveDrivers/'+uid);
            if ((await tx.get(riderClaim)).exists || (await tx.get(driverClaim)).exists)
              fail('failed-precondition','Finish the current ride before starting this reservation.');
            tx.create(riderClaim,{rideId});
            tx.create(driverClaim,{rideId});
          }
          const acceptedEstimate=next==='completed'?(await tx.get(outcome(uid))).get('estimate'):null;
          const changes = { status: next };
          if(next==='completed') changes.completedAt=FieldValue.serverTimestamp();
          if(next==='en_route')changes.enRouteAt=FieldValue.serverTimestamp();
          if (next === 'completed') {
            changes.paymentState = ride.stripeIntentId?'stripe_test_capture_pending':'simulated_captured';
            tx.delete(db.doc('standardActiveRiders/'+ride.riderId));
            tx.delete(db.doc('standardActiveDrivers/' + uid));
            const fare = ride.acceptedBid.quote;
            const deduction = fare.deductionCents;
            if(acceptedEstimate?.fee) tx.create(profileRef.collection('qualification').doc(rideId),{
              at:FieldValue.serverTimestamp(),simulated:true,eligible:true,category:'standard',gross:fare.driverFareCents
            });
            tx.create(db.collection('payments').doc(rideId), {
              rideId,
              riderId: ride.riderId,
              simulated: !ride.stripeIntentId,
              stripeTest: !!ride.stripeIntentId,
              status: ride.stripeIntentId?'capture_pending':'simulated_captured',
              amountCents: fare.totalCents,
              paymentMethod: ride.paymentMethod,
            });
            tx.create(db.collection('earnings').doc(rideId), {
              rideId,
              driverId: uid,
              simulated: !ride.stripeIntentId,
              stripeTest: !!ride.stripeIntentId,
              status: ride.stripeIntentId?'capture_pending':'simulated_settled',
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
