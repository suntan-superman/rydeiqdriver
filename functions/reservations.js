const DEFAULTS = Object.freeze({
  minimumNoticeMinutes: 120,
  bookingHorizonDays: 30,
  bufferMinutes: 30,
  activationLeadMinutes: 120,
  paymentLeadMinutes: 120,
  advanceReminderMinutes: 1440,
  reconfirmLeadMinutes: 120,
  reconfirmResponseMinutes: 15,
  departureBufferMinutes: 15,
  pickupArrivalBufferMinutes: 10,
  escalationLeadMinutes: 60,
});

function policy(value = {}) {
  const result = {};
  for (const [name, fallback] of Object.entries(DEFAULTS)) {
    const candidate = value[name];
    result[name] = Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= 365 * 24 * 60
      ? candidate : fallback;
  }
  return result;
}

function validatePickup(ms, settings, now = Date.now()) {
  if (!Number.isSafeInteger(ms) || ms < now + settings.minimumNoticeMinutes * 60000 ||
      ms > now + settings.bookingHorizonDays * 86400000)
    throw Error('Choose a pickup within the reservation notice and booking window.');
  return ms;
}

function overlaps(start, minutes, otherStart, otherMinutes, bufferMinutes) {
  const buffer = bufferMinutes * 60000;
  return start < otherStart + otherMinutes * 60000 + buffer &&
    otherStart < start + minutes * 60000 + buffer;
}

function conflicts(ride, existing, settings) {
  const resolved = policy(settings);
  return existing.some(other => other.id !== ride.id && other.reservation?.pickupAtMs &&
    ['confirmed', 'awarded', 'en_route', 'arrived', 'in_progress'].includes(other.status) &&
    overlaps(ride.reservation.pickupAtMs, ride.tripMinutes,
      other.reservation.pickupAtMs, other.tripMinutes, resolved.bufferMinutes));
}

function localTime(ms, timeZone = 'America/Los_Angeles') {
  return new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(ms);
}

const ACTIVE = new Set(['confirmed', 'en_route', 'arrived', 'in_progress']);
function checkpointPlan(ride, now = Date.now()) {
  const r = ride.reservation;
  if (!r || !ACTIVE.has(ride.status) || !Number.isFinite(r.pickupAtMs)) return [];
  const p = policy(r.policy), created = r.confirmedAtMs || r.pickupAtMs;
  const due = (name, leadMinutes, recipient) => ({
    name, recipient, at: Math.max(created, r.pickupAtMs - leadMinutes * 60000),
  });
  return [due('advance', p.advanceReminderMinutes, 'both'),
    due('reconfirm', p.reconfirmLeadMinutes, 'driver'),
    due('payment', p.paymentLeadMinutes, 'rider'),
    due('departure', Math.max(p.departureBufferMinutes,
      (Number.isFinite(r.approachMinutes) ? r.approachMinutes : 0) + p.departureBufferMinutes), 'driver'),
    due('escalation', p.escalationLeadMinutes, 'admin')]
    .filter(item => item.at <= now && now < r.pickupAtMs &&
      (item.name !== 'advance' || r.pickupAtMs - created >= 10 * 60000));
}

function readiness(ride, context = {}, now = Date.now()) {
  if (!ride.reservation || !ACTIVE.has(ride.status)) return { status: 'closed', reasons: [] };
  const r = ride.reservation, p = policy(r.policy), reasons = [], unavailable = [];
  if (context.driverEligible == null) unavailable.push('Current driver eligibility has not been checked.');
  if (context.approachMinutes == null) unavailable.push('Future departure travel time is unavailable.');
  if (context.locationFresh == null) unavailable.push('Current driver location is not needed yet.');
  const deadline = Math.max(r.confirmedAtMs || 0, r.pickupAtMs - p.reconfirmLeadMinutes * 60000) +
    p.reconfirmResponseMinutes * 60000;
  if (r.driverUnable === true || !ride.driverId) return { status: 'replacement_required',
    reasons: [r.driverUnable ? 'Driver reported they cannot fulfill this pickup.' : 'No driver is assigned.'] };
  if (context.driverEligible === false || context.vehicleEligible === false)
    reasons.push('Driver or selected vehicle is no longer eligible.');
  if (context.conflict === true) reasons.push('Driver has a conflicting reservation.');
  if (ride.paymentState === 'stripe_test_payment_action_required' || r.paymentReadiness === 'action_required')
    reasons.push('Passenger test payment needs correction.');
  if (!r.confirmedByDriver && now > deadline) reasons.push('Driver reconfirmation is overdue.');
  if (context.approachMinutes != null && now >= r.pickupAtMs -
      (context.approachMinutes + p.departureBufferMinutes) * 60000 &&
      ride.status === 'confirmed') reasons.push('Pickup may be late based on the current travel estimate.');
  else if (now >= r.pickupAtMs - p.pickupArrivalBufferMinutes * 60000 &&
      ride.status === 'confirmed' && context.locationFresh === false)
    reasons.push('Driver location is unavailable near pickup time.');
  const high = reasons.some(value => /no longer eligible|conflicting|payment needs|may be late/.test(value));
  return { status: reasons.length ? high ? 'at_risk' : 'attention_required' : 'ready', reasons, unavailable,
    driverReconfirmation: r.confirmedByDriver ? 'confirmed' : now > deadline ? 'overdue' : 'awaiting_response',
    paymentReadiness: r.paymentReadiness || 'unknown' };
}

module.exports = { DEFAULTS, policy, validatePickup, overlaps, conflicts, localTime, checkpointPlan, readiness };
