const admin = require('firebase-admin');
const {createHmac, timingSafeEqual} = require('node:crypto');

const base = 'https://us-central1-ryde-9d4bf.cloudfunctions.net/';
const validId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const validSid = value => typeof value === 'string' && /^CA[a-f\d]{32}$/.test(value);

function authenticated(req, endpoint) {
  if (req.method !== 'POST' || !process.env.TWILIO_AUTH_TOKEN) return false;
  const url = base + endpoint + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '');
  const signed = url + Object.keys(req.body || {}).sort().map(key => key + String(req.body[key])).join('');
  const expected = createHmac('sha1', process.env.TWILIO_AUTH_TOKEN).update(signed).digest('base64');
  const supplied = req.get('X-Twilio-Signature') || '';
  const a = Buffer.from(expected), b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function inbound(req, res) {
  if (!authenticated(req, 'rideVoiceInbound') || req.body.AccountSid !== process.env.TWILIO_ACCOUNT_SID) {
    res.status(403).send('Forbidden'); return;
  }
  res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>To contact your rider or driver privately, start the call from the AnyRyde app.</Say><Hangup/></Response>');
}

async function status(req, res) {
  if (!authenticated(req, 'rideVoiceStatus') || req.body.AccountSid !== process.env.TWILIO_ACCOUNT_SID ||
      !validId(req.query.rideId) || !validSid(req.body.CallSid)) {
    res.status(403).send('Forbidden'); return;
  }
  const ref = admin.firestore().doc(`integrationTests/standard/rideRequests/${req.query.rideId}/communicationUsage/${req.body.CallSid}`);
  const existing = await ref.get();
  if (!existing.exists || existing.get('providerId') !== req.body.CallSid) {
    res.status(404).send('Unknown call'); return;
  }
  await ref.update({status: String(req.body.CallStatus || 'unknown').slice(0, 32),
    durationSeconds: Number.parseInt(req.body.CallDuration, 10) || 0,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()});
  if (req.body.CallStatus === 'completed') {
    try {
      const cost = await require('./twilioCallCosts').callCost(req.body.CallSid);
      if (cost) await admin.firestore().collection('opsCommunicationCosts').doc(req.body.CallSid).set({
        provider: 'twilio', kind: 'Calls', ...cost, rideId: req.query.rideId,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
    } catch (error) { console.warn('Call cost reconciliation deferred', error.message); }
  }
  res.status(204).send();
}

module.exports = {inbound, status};
