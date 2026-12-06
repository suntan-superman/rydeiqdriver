const DEFAULTS = Object.freeze({
  minimumNoticeMinutes: 120,
  bookingHorizonDays: 30,
  bufferMinutes: 30,
  activationLeadMinutes: 120,
  paymentLeadMinutes: 120,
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
  return existing.some(other => other.id !== ride.id && other.reservation?.pickupAtMs &&
    ['confirmed', 'awarded', 'en_route', 'arrived', 'in_progress'].includes(other.status) &&
    overlaps(ride.reservation.pickupAtMs, ride.tripMinutes,
      other.reservation.pickupAtMs, other.tripMinutes, settings.bufferMinutes));
}

function localTime(ms, timeZone = 'America/Los_Angeles') {
  return new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(ms);
}

module.exports = { DEFAULTS, policy, validatePickup, overlaps, conflicts, localTime };
