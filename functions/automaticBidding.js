'use strict';
const admin=require('firebase-admin');
const functions=require('firebase-functions');
const {operate}=require('./standardRide');
const fees=require('./feePolicy');
const pricing=require('./autoBidPrice');
const reservations=require('./reservations');
const {route}=require('./maps');
const root=()=>admin.firestore().doc('integrationTests/standard');
const fail=(code,message)=>{throw new functions.https.HttpsError(code,message);};
const validUid=value=>typeof value==='string'&&/^[\w-]{1,128}$/.test(value);
const auth=async uid=>{
  const user=await admin.auth().getUser(uid);
  return {auth:{uid,token:{anyrydeTestRole:user.customClaims?.anyrydeTestRole}}};
};
const ms=value=>value?.toMillis?.()??(Number.isFinite(value)?value:0);

async function handle(input,context){
  const uid=context.auth?.uid;
  if(!validUid(uid))fail('unauthenticated','Sign in first.');
  const {role}=await require('./testWorkspace').testWorkspace(context.auth);
  if(role!=='driver')fail('permission-denied','A driver account is required.');
  const ref=root().collection('automaticBidPolicies').doc(uid);
  if(input?.op==='get'){
    const saved=await ref.get();
    return saved.exists?{...pricing.defaults,...saved.data()}:{...pricing.defaults,version:0};
  }
  if(input?.op!=='save' || !input.preferences || typeof input.preferences!=='object' ||
     Object.keys(input).some(key=>!['op','preferences','withdrawOutstanding'].includes(key)) ||
     typeof input.withdrawOutstanding!=='undefined'&&typeof input.withdrawOutstanding!=='boolean')
    fail('invalid-argument','Invalid automatic bidding request.');
  const keys=Object.keys(pricing.defaults);
  if(Object.keys(input.preferences).some(key=>!keys.includes(key)))fail('invalid-argument','Unknown bidding preference.');
  let result;
  await admin.firestore().runTransaction(async tx=>{
    const old=await tx.get(ref);
    try{result=pricing.validate({...old.data(),...input.preferences});}
    catch(error){fail('invalid-argument',error.message);}
    result.version=(old.get('version')||0)+1;
    tx.set(ref,{...result,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  if(input.withdrawOutstanding===true && result.enabled===false){
    const offers=await root().collection('driverDiscovery').doc(uid).collection('offers').limit(100).get();
    let withdrawn=0;
    for(const offer of offers.docs){
      if(offer.get('source')!=='automatic'||offer.get('submittedCents')==null)continue;
      try{await operate({operation:'withdraw',rideId:offer.id,key:'auto-pause-'+result.version+'-'+offer.id,
        expectedRevision:offer.get('revision')||0},await auth(uid));withdrawn++;}
      catch(error){if(error.code!=='failed-precondition')functions.logger.warn('Auto offer withdrawal failed',{uid,rideId:offer.id,code:error.code});}
    }
    return {...result,withdrawn};
  }
  return result;
}

async function invitation(snapshot,context){
  const uid=context.params.uid,rideId=context.params.rideId,db=admin.firestore();
  if(!validUid(uid)||!validUid(rideId))return null;
  const policyRef=root().collection('automaticBidPolicies').doc(uid);
  const policyDoc=await policyRef.get();
  if(policyDoc.get('enabled')!==true)return null;
  const policy=pricing.validate(policyDoc.data());
  const attemptRef=root().collection('automaticBidDecisions').doc(rideId+'_'+uid);
  const claimed=await db.runTransaction(async tx=>{
    const prior=await tx.get(attemptRef);
    if(prior.exists && (prior.get('state')!=='processing'||prior.get('leaseUntilMs')>Date.now()))return false;
    tx.set(attemptRef,{rideId,driverId:uid,policyVersion:policy.version,state:'processing',
      leaseUntilMs:Date.now()+120000,startedAt:admin.firestore.FieldValue.serverTimestamp()});
    return true;
  });
  if(!claimed)return null;
  const finish=async(state,reason,detail={})=>attemptRef.set({state,reason,...detail,
    finishedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  try{
    const driverContext=await auth(uid);
    const [rideDoc,driverDoc,presenceDoc,history,offers,commitments]=await Promise.all([
      root().collection('rideRequests').doc(rideId).get(),
      root().collection('driverDiscovery').doc(uid).get(),
      db.doc('opsDriverPresence/'+uid).get(),
      root().collection('driverDiscovery').doc(uid).collection('bidHistory').limit(100).get(),
      root().collection('driverDiscovery').doc(uid).collection('offers').limit(100).get(),
      root().collection('rideRequests').where('driverId','==',uid).limit(100).get(),
    ]);
    const ride=rideDoc.data(),driver=driverDoc.data(),offer=snapshot.data(),now=Date.now();
    if(!ride||ride.status!=='bidding'||ride.reservation||ride.serviceType!=='standard'||
       offer.scheduledPickupAtMs||ride.expiresAt<=now)return finish('skipped','Only open immediate standard rides qualify.');
    if(!driver?.online||!driver.eligible||!driver.vehicleId)return finish('skipped','Driver is offline or ineligible.');
    if(!Number.isFinite(ride.passengerMiles)||ride.passengerMiles>policy.maxTripMiles)
      return finish('skipped','Trip exceeds the configured distance.');
    if(!ride.pickupPoint||!Number.isFinite(presenceDoc.get('latitude'))||
       !Number.isFinite(presenceDoc.get('longitude'))||now-ms(presenceDoc.get('updatedAt'))>120000)
      return finish('skipped','Recent driver location or pickup coordinates are unavailable.');
    const activeOffers=history.docs.filter(row=>row.id!==rideId&&row.get('source')==='automatic'&&
      ['Submitted','Revised'].includes(row.get('state'))&&row.get('expiresAt')>now).length;
    if(activeOffers>=policy.maxOutstandingOffers || offers.docs.some(row=>row.id===rideId&&
       (row.get('submittedCents')!=null||row.get('revision')>0)))
      return finish('skipped','Outstanding offer limit or an existing offer prevents automatic bidding.');
    if(commitments.docs.some(row=>row.id!==rideId&&row.get('reservation')?.pickupAtMs&&
       ['confirmed','awarded','en_route','arrived','in_progress'].includes(row.get('status'))&&
       reservations.overlaps(now,policy.maxDrivingMinutes,row.get('reservation').pickupAtMs,
         row.get('tripMinutes')||0,reservations.DEFAULTS.bufferMinutes)))
      return finish('skipped','A confirmed reservation conflicts with this trip.');
    const approach=await route({latitude:presenceDoc.get('latitude'),longitude:presenceDoc.get('longitude')},ride.pickupPoint);
    if(approach.miles>policy.maxPickupMiles||approach.minutes+ride.tripMinutes>policy.maxDrivingMinutes)
      return finish('skipped','Pickup distance or driving time exceeds the configured limit.');
    const offerRef=root().collection('driverDiscovery').doc(uid).collection('offers').doc(rideId);
    await db.runTransaction(async tx=>{
      const current=await tx.get(offerRef);
      if(!current.exists||current.get('expiresAt')<=Date.now()||current.get('revision')>0)
        fail('failed-precondition','Invitation changed.');
      tx.update(offerRef,{pickupMeters:approach.meters,pickupMiles:approach.miles,
        pickupMinutes:approach.minutes,approachSource:'Google driving route'});
    });
    const pointer=await root().collection('feePolicy').doc('active').get();
    const feePolicy=await root().collection('feeVersions').doc(pointer.get('version')).get();
    const fee=fees.validate(feePolicy.data());
    const minimum=Math.max(policy.minimumFareCents,(fee.services.standard||fee.defaultSchedule).minimum);
    const pref=await db.doc('accountPreferences/'+uid).get();
    const settings=pref.get('driver')||{};
    const overrides={};
    for(const field of ['efficiency','price','wearCentsPerMile']){
      const value=Number(settings[field]);
      if(settings[field]!==''&&settings[field]!=null&&Number.isFinite(value))overrides[field]=value;
    }
    const base=await operate({operation:'quote',rideId,key:'auto-base-'+policy.version,cents:minimum,overrides,economicsVersion:2},driverContext);
    const q=base.quote;
    if(!Number.isFinite(q?.energyCents)||!Number.isFinite(q?.wearCents)||
       !Number.isFinite(q?.minutes)||q?.approachSource!=='Google driving route'||
       !['current','stale','manual'].includes(q?.priceStatus))
      return finish('skipped','A reliable complete vehicle expense estimate is unavailable.');
    const chosen=pricing.fareForTarget(policy,q,fee,q.fee.activity,Date.now(),ride.maxBidCents||100000);
    const fareCents=Number.isSafeInteger(ride.proposedFareCents) && ride.proposedFareCents>=chosen.fareCents
      ? ride.proposedFareCents : chosen.fareCents;
    const final=await operate({operation:'quote',rideId,key:'auto-final-'+policy.version,
      cents:fareCents,overrides,economicsVersion:2},driverContext);
    const target=Math.ceil(policy.targetHourlyCents*final.quote.minutes/60);
    if(final.quote.estimatedNetCents<target||final.quote.fee.version!==fee.version)
      return finish('skipped','Fee or expense data changed before submission.');
    const result=await operate({operation:'bid',rideId,key:'auto-bid-'+policy.version,
      cents:fareCents,overrides,economicsVersion:2,expectedRevision:0,confirmEstimate:final.estimateId,
      automatic:true,automaticPolicyVersion:policy.version},driverContext);
    return finish('submitted','Automatic offer submitted.',{fareCents,
      feeVersion:result.quote?.fee?.version||fee.version,submittedAt:admin.firestore.FieldValue.serverTimestamp()});
  }catch(error){
    functions.logger.warn('Automatic bidding decision failed',{uid,rideId,code:error.code,message:error.message});
    return finish(error.code==='failed-precondition'?'skipped':'failed',error.message||'Automatic bid processing failed.');
  }
}
module.exports={handle,invitation};
