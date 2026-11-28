const admin = require('firebase-admin');

// Use short-lived application default credentials for the selected project.
const projectId = process.env.GCLOUD_PROJECT;
if (projectId !== 'ryde-9d4bf' && !(projectId === 'demo-anyryde-ar01' && process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:18280')) {
  throw new Error('Set GCLOUD_PROJECT explicitly to the intended AnyRyde project.');
}
admin.initializeApp({ projectId, credential: admin.credential.applicationDefault() });

const db = admin.firestore();

async function checkTestData() {
  try {
    console.log('🔍 Checking test data...\n');

    // Check medical rides
    console.log('📋 Medical Rides (medicalRideSchedule):');
    const medicalRidesSnapshot = await db.collection('medicalRideSchedule').get();
    console.log(`   Found ${medicalRidesSnapshot.size} medical rides`);
    
    if (medicalRidesSnapshot.size > 0) {
      medicalRidesSnapshot.docs.forEach((doc, index) => {
        const data = doc.data();
        console.log(`   ${index + 1}. ${doc.id} - ${data.status} - ${data.pickupDateTime?.toDate?.() || 'No date'}`);
      });
    }
    
    // Check regular scheduled rides
    console.log('\n📋 Regular Scheduled Rides (scheduledRides):');
    const scheduledRidesSnapshot = await db.collection('scheduledRides').get();
    console.log(`   Found ${scheduledRidesSnapshot.size} scheduled rides`);
    
    if (scheduledRidesSnapshot.size > 0) {
      scheduledRidesSnapshot.docs.forEach((doc, index) => {
        const data = doc.data();
        console.log(`   ${index + 1}. ${doc.id} - ${data.status} - ${data.scheduledDateTime?.toDate?.() || 'No date'}`);
      });
    }
    
    // Check notifications
    console.log('\n🔔 Notifications:');
    const notificationsSnapshot = await db.collection('notifications')
      .where('type', 'in', ['scheduled_ride_request', 'medical_ride_request'])
      .where('status', '==', 'pending')
      .get();
    
    console.log(`   Found ${notificationsSnapshot.size} pending notifications`);
    
    if (notificationsSnapshot.size > 0) {
      notificationsSnapshot.docs.forEach((doc, index) => {
        const data = doc.data();
        console.log(`   ${index + 1}. ${doc.id} - ${data.type} - Driver: ${data.userId} - Ride: ${data.data?.rideId}`);
      });
    }
    
    console.log('\n💡 Analysis:');
    console.log('==================================================');
    
    if (notificationsSnapshot.size === 0) {
      console.log('❌ No notifications found - this is why the badge shows 0');
      console.log('🔧 The script may have used the wrong driver ID');
    } else {
      console.log(`✅ Found ${notificationsSnapshot.size} notifications`);
      console.log('🔍 Check if any notifications are for your driver ID');
    }
    
    if (medicalRidesSnapshot.size === 0 && scheduledRidesSnapshot.size === 0) {
      console.log('❌ No ride documents found - script may not have run successfully');
    } else {
      console.log(`✅ Found ${medicalRidesSnapshot.size + scheduledRidesSnapshot.size} ride documents`);
    }
    
  } catch (error) {
    console.error('❌ Error checking test data:', error);
  } finally {
    console.log('\n🔄 Script completed. Exiting...');
    process.exit(0);
  }
}

checkTestData();
