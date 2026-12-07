'use strict';
const fees = require('./feePolicy');

const defaults = Object.freeze({enabled:false,targetHourlyCents:3000,minimumFareCents:1000,
  maxPickupMiles:10,maxTripMiles:30,maxDrivingMinutes:90,maxOutstandingOffers:2});

function validate(input) {
  const p = {...defaults,...input};
  if (typeof p.enabled !== 'boolean' ||
      !Number.isSafeInteger(p.targetHourlyCents) || p.targetHourlyCents < 100 || p.targetHourlyCents > 50000 ||
      !Number.isSafeInteger(p.minimumFareCents) || p.minimumFareCents < 100 || p.minimumFareCents > 100000 ||
      !Number.isFinite(p.maxPickupMiles) || p.maxPickupMiles <= 0 || p.maxPickupMiles > 100 ||
      !Number.isFinite(p.maxTripMiles) || p.maxTripMiles <= 0 || p.maxTripMiles > 500 ||
      !Number.isSafeInteger(p.maxDrivingMinutes) || p.maxDrivingMinutes < 1 || p.maxDrivingMinutes > 1440 ||
      !Number.isSafeInteger(p.maxOutstandingOffers) || p.maxOutstandingOffers < 1 || p.maxOutstandingOffers > 20)
    throw Error('Review automatic bidding preferences. One or more values are outside the allowed range.');
  return p;
}

function fareForTarget(p, estimate, feePolicy, activity, now, maxBidCents=100000) {
  const preference=validate(p);
  if (![estimate.energyCents,estimate.wearCents,estimate.minutes].every(Number.isFinite) ||
      estimate.energyCents < 0 || estimate.wearCents < 0 || estimate.minutes <= 0)
    throw Error('A complete vehicle expense and driving time estimate is required.');
  const requiredPayout = Math.ceil(preference.targetHourlyCents * estimate.minutes / 60) +
    estimate.energyCents + estimate.wearCents;
  const minimum = Math.max(preference.minimumFareCents,
    (feePolicy.services.standard || feePolicy.defaultSchedule).minimum);
  let lo=minimum,hi=maxBidCents;
  if (lo>hi || fees.calculate(feePolicy,'standard',hi,activity,now).payout<requiredPayout)
    throw Error('The target exceeds the maximum permitted fare.');
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(fees.calculate(feePolicy,'standard',mid,activity,now).payout>=requiredPayout) hi=mid;
    else lo=mid+1;
  }
  const fee=fees.calculate(feePolicy,'standard',lo,activity,now);
  if(fee.payout<requiredPayout)throw Error('The estimated target was not met.');
  return {fareCents:lo,requiredPayoutCents:requiredPayout,fee};
}
module.exports={defaults,validate,fareForTarget};
