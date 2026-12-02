const admin = require('firebase-admin');
const {https} = require('firebase-functions');
const {isAccountAdmin, testWorkspace} = require('./testWorkspace');

const fail = (code, message) => { throw new https.HttpsError(code, message); };
const root = () => admin.firestore().doc('integrationTests/standard');
const cents = value => Number.isSafeInteger(value) && value >= 0 && value <= 100000000;

async function handle(input, auth) {
  const workspace = await testWorkspace(auth, false);
  if (!(await isAccountAdmin(auth)) && workspace.fixtureRole !== 'admin')
    fail('permission-denied', 'Administrator required.');
  if (input.op === 'financialExpenseAdd') {
    const amountCents = input.amountCents;
    if (!cents(amountCents) || amountCents === 0 ||
      typeof input.description !== 'string' || !input.description.trim() || input.description.length > 200 ||
      !['communications','operations','software','other'].includes(input.category))
      fail('invalid-argument', 'Enter a valid expense amount, category and description.');
    const ref = root().collection('operatingExpenses').doc();
    await ref.create({amountCents, category: input.category, description: input.description.trim(),
      source: 'manual', recordedBy: auth.uid, recordedAt: admin.firestore.FieldValue.serverTimestamp()});
    return {id: ref.id};
  }
  if (input.op !== 'financialOverview') fail('invalid-argument', 'Unknown financial operation.');
  const [payments, earnings, expenses, stripe, balances, payouts, communications, accounts] = await Promise.all([
    root().collection('payments').limit(500).get(), root().collection('earnings').limit(500).get(),
    root().collection('operatingExpenses').limit(500).get(),
    root().collection('stripeTestTransactions').limit(500).get(),
    root().collection('stripeTestBalances').limit(100).get(),
    root().collection('stripeTestPayouts').limit(500).get(),
    admin.firestore().collection('opsCommunicationCosts').limit(500).get(),
    root().collection('stripeTestDrivers').limit(100).get(),
  ]);
  const payoutByRide = new Map(earnings.docs.map(doc => [doc.id, doc.get('amountCents') || 0]));
  const simulated = payments.docs.filter(doc => doc.get('simulated') !== false).map(doc => {
    const amountCents = doc.get('amountCents') || 0;
    const payoutCents = payoutByRide.get(doc.id) || 0;
    return {id: doc.id, mode: 'simulation', amountCents, payoutCents,
      platformFeeCents: amountCents - payoutCents, riderId: doc.get('riderId'),
      driverId: earnings.docs.find(earning => earning.id === doc.id)?.get('driverId') || null,
      status: 'simulated', createdAt: null};
  });
  const testTransactions = stripe.docs.map(doc => ({id:doc.id,mode:'stripe_test',...doc.data(),
    createdAt:doc.get('createdAt')?.toMillis?.() || null}));
  const manualExpenses = expenses.docs.map(doc => ({id:doc.id,...doc.data(),
    recordedAt:doc.get('recordedAt')?.toMillis?.() || null}));
  const driverBalances=balances.docs.map(doc=>({driverId:doc.id,...doc.data(),
    updatedAt:doc.get('updatedAt')?.toMillis?.() || null}));
  const driverAccounts=accounts.docs.map(doc=>({driverId:doc.id,accountId:doc.get('accountId'),
    status:doc.get('status') || 'not_checked',transfers:doc.get('transfers') || 'unknown',
    payoutsEnabled:doc.get('payoutsEnabled') === true,
    requirementsDue:doc.get('requirementsDue') || [],
    checkedAt:doc.get('checkedAt')?.toMillis?.() || null}));
  const driverPayouts=payouts.docs.map(doc=>({id:doc.id,...doc.data(),
    createdAt:doc.get('createdAt')?.toMillis?.() || null}));
  const sum = (rows, field) => rows.reduce((total,row) => total + (Number(row[field]) || 0),0);
  const platformRevenueCents = sum(testTransactions,'platformFeeCents');
  const processingCents = sum(testTransactions,'processingCostCents');
  const connectCents = sum(testTransactions,'connectCostCents');
  const operatingCents = sum(manualExpenses,'amountCents');
  const communicationsCents=communications.docs.reduce((total,doc)=>total+(doc.get('amountCents') || 0),0);
  return {transactions:[...testTransactions,...simulated],expenses:manualExpenses,
    driverBalances,driverPayouts,driverAccounts,
    totals:{simulatedBookingsCents:sum(simulated,'amountCents'),
      simulatedPlatformFeeCents:sum(simulated,'platformFeeCents'),
      simulatedDriverCompensationCents:sum(simulated,'payoutCents'),
      stripeTestBookingsCents:sum(testTransactions,'amountCents'),
      driverCompensationCents:sum(testTransactions,'payoutCents'),
      platformRevenueCents,processingCents,connectCents,operatingCents,communicationsCents,
      contributionCents:platformRevenueCents-processingCents-connectCents,
      recordedNetOperatingIncomeCents:platformRevenueCents-processingCents-connectCents-operatingCents-communicationsCents},
    incompleteExpenses:true,limits:{transactions:500,expenses:500}};
}
module.exports = {handle};
