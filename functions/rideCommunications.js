const admin = require('firebase-admin');
const {https} = require('firebase-functions');
const {sendEvent} = require('./notificationDelivery');

const error = (code, message) => { throw new https.HttpsError(code, message); };
const validId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const root = () => admin.firestore().doc('integrationTests/standard');
const active = ['confirmed', 'awarded', 'en_route', 'arrived', 'in_progress'];

async function participant(rideId, uid) {
  if (!validId(rideId)) error('invalid-argument', 'Invalid ride.');
  const ride = await root().collection('rideRequests').doc(rideId).get();
  if (!ride.exists || !active.includes(ride.get('status')) ||
      ![ride.get('riderId'), ride.get('driverId')].includes(uid))
    error('permission-denied', 'Ride communication is available only during an active ride.');
  return ride;
}

function text(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 1000)
    error('invalid-argument', 'Enter a message of up to 1,000 characters.');
  return value.trim();
}

async function send(input, auth) {
  const uid = auth.uid;
  const ride = await participant(input.rideId, uid);
  const body = text(input.body);
  const key = input.key;
  if (!validId(key)) error('invalid-argument', 'Invalid message key.');
  const recipientId = uid === ride.get('riderId') ? ride.get('driverId') : ride.get('riderId');
  const ref = ride.ref.collection('messages').doc(uid + '-' + key);
  const created = await admin.firestore().runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists) return false;
    tx.create(ref, {rideId: input.rideId, senderId: uid, recipientId, body,
      createdAt: admin.firestore.FieldValue.serverTimestamp(), channel: 'in_app'});
    return true;
  });
  if (created) await sendEvent('ride-message:' + input.rideId + ':' + uid + ':' + key,
    recipientId, recipientId === ride.get('driverId') ? 'driver' : 'rider',
    'New ride message', 'Open AnyRyde to read your message.', {type: 'ride_message', rideId: input.rideId});
  return {id: ref.id, created};
}

async function list(input, auth) {
  const ride = await participant(input.rideId, auth.uid);
  const docs = await ride.ref.collection('messages').orderBy('createdAt', 'desc').limit(100).get();
  return docs.docs.reverse().map(doc => ({id: doc.id, ...doc.data(),
    createdAt: doc.get('createdAt')?.toMillis() || null}));
}

const phone = value => {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  return digits.length === 10 ? '+1' + digits :
    digits.length === 11 && digits.startsWith('1') ? '+' + digits : null;
};
async function call(input, auth) {
  const ride = await participant(input.rideId, auth.uid);
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = phone(process.env.TWILIO_FROM_NUMBER);
  if (!/^AC[a-f\d]{32}$/.test(sid || '') || !token || !from)
    error('failed-precondition', 'Private calling is not configured yet. Use ride messages.');
  const contact = await root().collection('rideContacts').doc(input.rideId).get();
  const riderCalling = auth.uid === ride.get('riderId');
  const [driver, application] = await Promise.all([
    admin.firestore().doc('driverDiscovery/' + ride.get('driverId')).get(),
    admin.firestore().doc('driverApplications/' + ride.get('driverId')).get(),
  ]);
  const driverPhone = phone(driver.get('contactPhone') || driver.get('phoneNumber') || driver.get('phone') ||
    application.get('webApplication.fields.phone') || application.get('personal_info.phoneNumber') ||
    application.get('personal_info.phone') || application.get('phone'));
  const target = riderCalling
    ? driverPhone
    : phone(input.target === 'booking' ? contact.get('bookingPhone') || ride.get('bookingContact')
      : contact.get('passengerPhone') || ride.get('passenger.phone'));
  const caller = riderCalling
    ? phone(contact.get('bookingPhone') || ride.get('bookingContact'))
    : driverPhone;
  if (!caller || !target) error('failed-precondition', 'A verified contact number is needed for private calling.');
  if (caller === target) error('failed-precondition', 'Both call participants use the same phone number.');
  const xml = `<Response><Dial callerId="${from}">${target}</Dial></Response>`;
  const statusUrl = `https://us-central1-ryde-9d4bf.cloudfunctions.net/rideVoiceStatus?rideId=${encodeURIComponent(input.rideId)}`;
  const body = new URLSearchParams({To: caller, From: from, Twiml: xml, TimeLimit: '900',
    StatusCallback: statusUrl, StatusCallbackMethod: 'POST'});
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
    method: 'POST', headers: {Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'}, body,
  });
  if (!response.ok) error('unavailable', 'Private call could not start. Use ride messages.');
  const data = await response.json();
  await ride.ref.collection('communicationUsage').doc(data.sid).set({
    channel: 'voice', provider: 'twilio', providerId: data.sid, initiatedBy: auth.uid,
    costCents: null, status: data.status || 'queued', createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return {status: 'calling'};
}

module.exports = {send, list, call, participant};
