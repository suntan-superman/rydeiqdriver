const admin = require('firebase-admin');
const functions = require('firebase-functions');
const { operate } = require('./standardRide');

// Isolate the synthetic workflow from all historical scheduled and payment triggers.
if (process.env.GCLOUD_PROJECT === 'demo-anyryde-ar02') {
  admin.initializeApp();
} else {
  Object.assign(exports, require('./index'));
}
exports.standardRide = functions.https.onCall(operate);

exports.webWorkspace = require('./webWorkspace');

const notificationDelivery = require('./notificationDelivery');
exports.notifyDriverInvitation = functions.firestore.document('integrationTests/standard/driverDiscovery/{uid}/offers/{rideId}').onCreate(notificationDelivery.invitation);
exports.notifyRideTransition = functions.firestore.document('integrationTests/standard/rideRequests/{rideId}').onUpdate(notificationDelivery.rideChanged);
exports.notifyDriverReview = functions.firestore.document('driverApplications/{uid}').onUpdate(notificationDelivery.reviewChanged);

exports.anyRydeMaps = functions.runWith({secrets:['GOOGLE_MAPS_BACKEND_API_KEY'],maxInstances:10}).https.onCall(require('./maps').lookup);

exports.refreshDriverFuel = functions.pubsub.schedule('0 5 * * *').timeZone('America/Los_Angeles').onRun(()=>require('./vehicleEconomics').refreshFuel());
