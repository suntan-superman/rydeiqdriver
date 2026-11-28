// Preview first, then provide the digest of the reviewed candidate set as --confirm.
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');

function rideId(notification) {
  if (notification.status !== 'pending' ||
      !['scheduled_ride_request', 'medical_ride_request'].includes(notification.type)) return null;
  const id = notification.data?.rideId;
  if (typeof id !== 'string' || !id || id !== id.trim() || id.includes('/') || id === '.' || id === '..') return null;
  if (notification.rideId !== undefined && notification.rideId !== id) return null;
  return id;
}

async function hasNoRide(db, id, read) {
  for (const name of ['scheduledRides', 'medicalRideSchedule', 'rideRequests', 'rides']) {
    if ((await read(db.collection(name).doc(id))).exists) return false;
  }
  return true;
}

async function main(admin = require('firebase-admin')) {
  const {values} = parseArgs({options: {project:{type:'string'}, confirm:{type:'string'}, 'dry-run':{type:'boolean'}}});
  if (!['ryde-9d4bf','demo-anyryde-ar01'].includes(values.project)) throw new Error('Supply --project with the explicit AnyRyde project ID.');
  if (values.project.startsWith('demo-') && process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18280') throw new Error('Start the local Firestore emulator.');
  if (values.project === 'ryde-9d4bf' && process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Select the demo project for emulator work.');
  admin.initializeApp({projectId:values.project, credential:admin.credential.applicationDefault()});
  const db = admin.firestore();
  const pending = await db.collection('notifications').where('status','==','pending')
    .where('type','in',['scheduled_ride_request','medical_ride_request']).get();
  const candidates = [];
  for (const snap of pending.docs) {
    const id = rideId(snap.data());
    if (id && await hasNoRide(db,id,ref=>ref.get())) candidates.push([snap.id,id,snap.updateTime.seconds, snap.updateTime.nanoseconds]);
  }
  candidates.sort((a,b)=>a[0].localeCompare(b[0]));
  const digest = crypto.createHash('sha256').update(JSON.stringify([values.project,candidates])).digest('hex');
  console.log(values.project, candidates.length, 'verified orphan candidates; review digest', digest);
  if (!values.confirm || values['dry-run']) {
    for (const [notificationId, linkedRideId] of candidates) console.log('Candidate', notificationId, 'missing ride', linkedRideId);
    return;
  }
  if (!candidates.length) return;
  if (values.confirm !== digest) throw new Error('Candidate set changed. Preview again.');
  for (const [key,id,seconds,nanoseconds] of candidates) {
    await db.runTransaction(async tx=>{
      const ref = db.collection('notifications').doc(key);
      const current = await tx.get(ref);
      if (!current.exists || current.updateTime.seconds !== seconds || current.updateTime.nanoseconds !== nanoseconds || rideId(current.data()) !== id) return;
      if (await hasNoRide(db,id,ref=>tx.get(ref))) tx.delete(ref);
    });
  }
}
if (require.main === module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports = {main, rideId, hasNoRide};
