const admin = require('firebase-admin');

// Use short-lived application default credentials for the selected project.
const projectId = process.env.GCLOUD_PROJECT;
if (projectId !== 'ryde-9d4bf' && !(projectId === 'demo-anyryde-ar01' && process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:18280')) {
  throw new Error('Set GCLOUD_PROJECT explicitly to the intended AnyRyde project.');
}
admin.initializeApp({ projectId, credential: admin.credential.applicationDefault() });

const db = admin.firestore();

async function checkDocumentDates() {
  try {
    console.log('🔍 Checking document dates in rideRequests collection...\n');
    
    const snapshot = await db.collection('rideRequests').get();
    
    if (snapshot.empty) {
      console.log('❌ No documents found');
      return;
    }
    
    console.log(`📋 Found ${snapshot.size} documents:\n`);
    
    const documents = [];
    
    snapshot.forEach(doc => {
      const data = doc.data();
      const docId = doc.id;
      
      // Extract timestamp from document ID
      const timestampMatch = docId.match(/ride_(\d+)_/);
      if (timestampMatch) {
        const timestamp = parseInt(timestampMatch[1]);
        const date = new Date(timestamp);
        documents.push({
          id: docId,
          timestamp: timestamp,
          date: date,
          status: data.status || 'unknown'
        });
      }
    });
    
    // Sort by timestamp
    documents.sort((a, b) => a.timestamp - b.timestamp);
    
    console.log('📅 Document dates (sorted by creation time):');
    console.log('='.repeat(80));
    
    documents.forEach((doc, index) => {
      console.log(`${index + 1}. ${doc.id}`);
      console.log(`   Date: ${doc.date.toISOString()}`);
      console.log(`   Date (local): ${doc.date.toLocaleString()}`);
      console.log(`   Status: ${doc.status}`);
      console.log('');
    });
    
    // Show date range
    if (documents.length > 0) {
      const earliest = documents[0];
      const latest = documents[documents.length - 1];
      
      console.log('📊 Summary:');
      console.log(`   Earliest: ${earliest.date.toISOString()} (${earliest.id})`);
      console.log(`   Latest: ${latest.date.toISOString()} (${latest.id})`);
      console.log(`   Total documents: ${documents.length}`);
    }
    
  } catch (error) {
    console.error('❌ Error:', error);
  } finally {
    process.exit(0);
  }
}

checkDocumentDates();
