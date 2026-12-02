const admin = require('firebase-admin');
const {https} = require('firebase-functions');
const {createHmac, timingSafeEqual} = require('node:crypto');
const {testWorkspace, isAccountAdmin} = require('./testWorkspace');
const {operate} = require('./standardRide');

const fail = (code, message) => { throw new https.HttpsError(code, message); };
const validId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const root = () => admin.firestore().doc('integrationTests/standard');
function secret() {
  const key = process.env.STRIPE_TEST_SECRET_KEY;
  if (!key?.startsWith('sk_test_')) fail('failed-precondition', 'Stripe test mode is unavailable.');
  return key;
}
function append(body, key, value) {
  if (value == null) return;
  if (Array.isArray(value)) value.forEach(item => append(body,key+'[]',item));
  else if (typeof value === 'object') Object.entries(value).forEach(([name,item]) => append(body,`${key}[${name}]`,item));
  else body.append(key,String(value));
}
async function api(method, path, params, idempotencyKey, account) {
  const query = new URLSearchParams();
  Object.entries(params || {}).forEach(([key,value]) => append(query,key,value));
  const headers = {Authorization:'Bearer '+secret(), 'Stripe-Version':'2024-06-20'};
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (account) headers['Stripe-Account'] = account;
  const url = 'https://api.stripe.com/v1/'+path + (method==='GET' && query.size?'?'+query:'');
  const response = await fetch(url,{method,headers:method==='GET'?headers:{...headers,'Content-Type':'application/x-www-form-urlencoded'},
    ...(method==='GET'?{}:{body:query})});
  const data = await response.json();
  if (!response.ok) fail('failed-precondition',data.error?.message || 'Stripe test request failed.');
  return data;
}
async function createConnectedAccount(uid, email) {
  const response = await fetch('https://api.stripe.com/v2/core/accounts', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + secret(),
      'Stripe-Version': '2026-11-18.endive',
      'Idempotency-Key': 'anyryde-driver-v2-' + uid,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      contact_email: email,
      display_name: 'AnyRyde Driver',
      identity: {country: 'us', entity_type: 'individual'},
      configuration: {recipient: {capabilities: {stripe_balance: {stripe_transfers: {requested: true}}}}},
      defaults: {responsibilities: {fees_collector: 'application', losses_collector: 'application'}},
      dashboard: 'express', metadata: {anyryde_uid: uid},
    }),
  });
  const value = await response.json();
  if (!response.ok) fail('failed-precondition', value.error?.message || 'Stripe test onboarding failed.');
  return value;
}
async function customer(uid, email) {
  const ref = root().collection('stripeTestCustomers').doc(uid);
  const saved = await ref.get();
  if (saved.exists) return saved.get('customerId');
  const value = await api('POST','customers',{email,metadata:{anyryde_uid:uid}},'anyryde-customer-'+uid);
  await ref.set({customerId:value.id,mode:'test',createdAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return value.id;
}
async function driverAccount(uid, email) {
  const ref = root().collection('stripeTestDrivers').doc(uid);
  const saved = await ref.get();
  if (saved.exists) return saved.get('accountId');
  const value = await createConnectedAccount(uid,email);
  await ref.set({accountId:value.id,mode:'test',createdAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return value.id;
}
async function connectedStatus(uid) {
  const ref = root().collection('stripeTestDrivers').doc(uid);
  const saved = await ref.get();
  if (!saved.exists) return {status:'not_started'};
  const accountId = saved.get('accountId');
  const [account,recipientResponse] = await Promise.all([
    api('GET','accounts/'+accountId),
    fetch('https://api.stripe.com/v2/core/accounts/'+accountId+'?include%5B0%5D=configuration.recipient', {
      headers:{Authorization:'Bearer '+secret(),'Stripe-Version':'2026-11-18.endive'},
    }),
  ]);
  const recipient = await recipientResponse.json();
  if (!recipientResponse.ok) fail('failed-precondition',recipient.error?.message || 'Stripe recipient status unavailable.');
  const transfers = recipient.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status || 'inactive';
  const status = {
    status: account.details_submitted && transfers === 'active' && account.payouts_enabled
      ? 'ready' : 'onboarding',
    accountId: account.id,
    detailsSubmitted: !!account.details_submitted,
    payoutsEnabled: !!account.payouts_enabled,
    chargesEnabled: !!account.charges_enabled,
    transfers,
    cardPayments: account.capabilities?.card_payments || 'inactive',
    requirementsDue: account.requirements?.currently_due || [],
    disabledReason: account.requirements?.disabled_reason || null,
  };
  await ref.set({...status, checkedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return status;
}
async function handle(input, context) {
  if (!context.auth) fail('unauthenticated','Sign in first.');
  const uid = context.auth.uid;
  const workspace = await testWorkspace(context.auth,false);
  const role = workspace.role;
  if (input.op === 'accountStatus') {
    if (role !== 'driver') fail('permission-denied','Driver only.');
    return connectedStatus(uid);
  }
  if (input.op === 'onboard') {
    if (role !== 'driver') fail('permission-denied','Driver only.');
    const id = await driverAccount(uid,context.auth.token.email);
    const status = await connectedStatus(uid);
    if (status.status === 'ready') return status;
    const link = await api('POST','account_links',{account:id,type:'account_onboarding',
      refresh_url:'https://anyryde.com/account',return_url:'https://anyryde.com/account'});
    return {...status,url:link.url};
  }
  if (input.op === 'walletSetup') {
    if (role !== 'rider') fail('permission-denied','Rider only.');
    const id = await customer(uid,context.auth.token.email);
    const ephemeral = await api('POST','ephemeral_keys',{customer:id});
    const setup = await api('POST','setup_intents',{customer:id,usage:'off_session',payment_method_types:['card'],
      metadata:{anyryde_uid:uid}},'anyryde-setup-'+uid+'-'+Date.now());
    return {customerId:id,ephemeralKey:ephemeral.secret,setupClientSecret:setup.client_secret};
  }
  if (input.op === 'walletMethods') {
    if (role !== 'rider') fail('permission-denied','Rider only.');
    const saved = await root().collection('stripeTestCustomers').doc(uid).get();
    if (!saved.exists) return [];
    const methods = await api('GET','payment_methods',{customer:saved.get('customerId'),type:'card',limit:20});
    return methods.data.map(value=>({id:value.id,brand:value.card?.brand,last4:value.card?.last4,
      expMonth:value.card?.exp_month,expYear:value.card?.exp_year}));
  }
  if (input.op === 'driverEarnings') {
    if (role !== 'driver') fail('permission-denied','Driver only.');
    const account = await connectedStatus(uid);
    const balance = await root().collection('stripeTestBalances').doc(uid).get();
    const [transactions,payouts] = await Promise.all([
      root().collection('stripeTestTransactions').where('driverId','==',uid).limit(100).get(),
      root().collection('stripeTestPayouts').where('driverId','==',uid).limit(100).get(),
    ]);
    return {account,availableCents:balance.get('availableCents') || 0,
      pendingCents:balance.get('pendingCents') || 0,
      earnedCents:transactions.docs.filter(doc=>doc.get('status')==='captured').reduce((sum,doc)=>sum+(doc.get('payoutCents') || 0),0),
      payouts:payouts.docs.map(doc=>({id:doc.id,amountCents:doc.get('amountCents'),status:doc.get('status')}))};
  }
  if (input.op === 'prepareAward') {
    if (role !== 'rider' || !validId(input.rideId) || !validId(input.driverId) ||
        !Number.isSafeInteger(input.revision)) fail('invalid-argument','Select a valid offer.');
    const ride = await root().collection('rideRequests').doc(input.rideId).get();
    const bid = ride.get('bids')?.[input.driverId];
    if (!ride.exists || ride.get('riderId')!==uid || ride.get('status')!=='bidding' ||
        ride.get('expiresAt')<=Date.now() || !bid || bid.revision!==input.revision)
      fail('failed-precondition','Offer changed or closed.');
    const driver = await root().collection('stripeTestDrivers').doc(input.driverId).get();
    if (!driver.exists) fail('failed-precondition','Driver must finish Stripe test onboarding first.');
    const status = await connectedStatus(input.driverId);
    if (status.status !== 'ready') fail('failed-precondition','Driver test transfers or payouts are not ready.');
    const customerId = await customer(uid,context.auth.token.email);
    const q = bid.quote;
    if (!Number.isSafeInteger(q?.totalCents) || !Number.isSafeInteger(q?.deductionCents) ||
        q.totalCents < 50 || q.deductionCents < 0 || q.deductionCents > q.totalCents)
      fail('failed-precondition','Invalid accepted fee snapshot.');
    const intent = await api('POST','payment_intents',{amount:q.totalCents,currency:'usd',customer:customerId,
      capture_method:'manual',payment_method_types:['card'],
      application_fee_amount:q.deductionCents,transfer_data:{destination:status.accountId},
      metadata:{anyryde_ride:input.rideId,anyryde_rider:uid,anyryde_driver:input.driverId,
        anyryde_revision:String(input.revision),anyryde_fee_version:q.feeVersion || q.policy || 'unknown'}},
      'anyryde-award-'+input.rideId+'-'+input.driverId+'-'+input.revision);
    await root().collection('stripeTestAuthorizations').doc(intent.id).set({rideId:input.rideId,
      riderId:uid,driverId:input.driverId,revision:input.revision,amountCents:q.totalCents,
      feeCents:q.deductionCents,feeVersion:q.feeVersion || q.policy || 'unknown',
      status:intent.status,createdAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
    const ephemeral = await api('POST','ephemeral_keys',{customer:customerId});
    return {intentId:intent.id,clientSecret:intent.client_secret,customerId,
      ephemeralKey:ephemeral.secret};
  }
  if (input.op === 'commitAward') {
    if (role !== 'rider' || !validId(input.rideId) || !validId(input.driverId) ||
        !Number.isSafeInteger(input.revision) || !/^pi_[\w]+$/.test(input.intentId || ''))
      fail('invalid-argument','Invalid test authorization.');
    const intent = await api('GET','payment_intents/'+input.intentId);
    if (intent.status!=='requires_capture' || intent.metadata.anyryde_ride!==input.rideId ||
        intent.metadata.anyryde_rider!==uid || intent.metadata.anyryde_driver!==input.driverId ||
        Number(intent.metadata.anyryde_revision)!==input.revision)
      fail('failed-precondition','Test payment was not authorized for this offer.');
    const authRef = root().collection('stripeTestAuthorizations').doc(input.intentId);
    await authRef.set({status:'authorized',authorizedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
    try {
      return await operate({operation:'accept',rideId:input.rideId,key:'stripe-'+input.intentId,
        driverId:input.driverId,revision:input.revision,paymentMethod:'stripe-test',
        stripeIntentId:input.intentId},context);
    } catch (e) {
      await api('POST','payment_intents/'+input.intentId+'/cancel',{},'anyryde-void-'+input.intentId)
        .catch(()=>{});
      throw e;
    }
  }
  if (input.op === 'refund') {
    if (!(await isAccountAdmin(context.auth) || workspace.fixtureRole === 'admin') || !validId(input.rideId))
      fail('permission-denied','Administrator required.');
    const ride = await root().collection('rideRequests').doc(input.rideId).get();
    if (!ride.exists || !ride.get('stripeIntentId') || ride.get('status')!=='completed')
      fail('failed-precondition','A completed Stripe test ride is required.');
    const refund = await api('POST','refunds',{payment_intent:ride.get('stripeIntentId'),
      reason:'requested_by_customer',reverse_transfer:true,refund_application_fee:true},
      'anyryde-refund-'+input.rideId);
    await root().collection('stripeTestTransactions').doc(input.rideId).set({refundId:refund.id,
      refundCents:refund.amount,status:'refunded',updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
    return {status:refund.status};
  }
  if (input.op === 'financialSync' || input.op === 'testPayout') {
    if (!(await isAccountAdmin(context.auth) || workspace.fixtureRole === 'admin'))
      fail('permission-denied','Administrator required.');
    if (input.op === 'testPayout') {
      if (!validId(input.driverId) || !validId(input.key) ||
          !Number.isSafeInteger(input.amountCents) || input.amountCents<100)
        fail('invalid-argument','Select a driver and valid test payout amount.');
      const linked=await root().collection('stripeTestDrivers').doc(input.driverId).get();
      if (!linked.exists) fail('failed-precondition','Driver has no test connected account.');
      const balance=await api('GET','balance',{},null,linked.get('accountId'));
      const available=(balance.available || []).find(row=>row.currency==='usd')?.amount || 0;
      if (input.amountCents>available) fail('failed-precondition','Test payout exceeds available balance.');
      const payout=await api('POST','payouts',{amount:input.amountCents,currency:'usd',
        metadata:{anyryde_driver:input.driverId,anyryde_mode:'test'}},
      'anyryde-test-payout-'+input.driverId+'-'+input.key,linked.get('accountId'));
      await root().collection('stripeTestPayouts').doc(payout.id).set({driverId:input.driverId,
        accountId:linked.get('accountId'),amountCents:payout.amount,status:payout.status,
        createdAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
      return {id:payout.id,status:payout.status};
    }
    const accounts=await root().collection('stripeTestDrivers').limit(100).get();
    const balances=[];
    for (const doc of accounts.docs) {
      const accountId=doc.get('accountId');
      const [balance,payouts,status]=await Promise.all([
        api('GET','balance',{},null,accountId),
        api('GET','payouts',{limit:20},null,accountId),
        connectedStatus(doc.id),
      ]);
      const availableCents=(balance.available || []).find(row=>row.currency==='usd')?.amount || 0;
      const pendingCents=(balance.pending || []).find(row=>row.currency==='usd')?.amount || 0;
      balances.push({driverId:doc.id,availableCents,pendingCents,accountStatus:status.status});
      await root().collection('stripeTestBalances').doc(doc.id).set({availableCents,pendingCents,
        updatedAt:admin.firestore.FieldValue.serverTimestamp()});
      for (const payout of payouts.data || []) await root().collection('stripeTestPayouts').doc(payout.id).set({
        driverId:doc.id,accountId,amountCents:payout.amount,status:payout.status,
        arrivalDate:payout.arrival_date || null,updatedAt:admin.firestore.FieldValue.serverTimestamp()},
      {merge:true});
    }
    return {balances};
  }
  fail('invalid-argument','Unknown Stripe test operation.');
}

async function rideChanged(change, context) {
  const before = change.before.data(), after = change.after.data();
  if (!after?.stripeIntentId || before?.status===after.status) return null;
  const intentId = after.stripeIntentId, rideId = context.params.rideId;
  if (after.status==='completed') {
    const intent = await api('POST','payment_intents/'+intentId+'/capture',{},'anyryde-capture-'+rideId);
    const charge = intent.latest_charge ? await api('GET','charges/'+intent.latest_charge,
      {expand:['balance_transaction']}) : null;
    await root().collection('stripeTestTransactions').doc(rideId).set({rideId,mode:'stripe_test',
      intentId,amountCents:intent.amount_received,payoutCents:after.acceptedBid.quote.payoutCents,
      platformFeeCents:after.acceptedBid.quote.deductionCents,
      processingCostCents:charge?.balance_transaction?.fee ?? null,
      transferId:charge?.transfer || null,transferCents:charge?.amount || null,
      connectCostCents:null,payoutStatus:'not_reconciled',
      feeVersion:after.acceptedBid.quote.feeVersion || after.acceptedBid.quote.policy || 'unknown',
      riderId:after.riderId,driverId:after.driverId,status:'captured',
      createdAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
    await change.after.ref.update({paymentState:'stripe_test_captured'});
    await root().collection('payments').doc(rideId).set({status:'stripe_test_captured'},{merge:true});
    await root().collection('earnings').doc(rideId).set({status:'stripe_test_captured'},{merge:true});
  } else if (after.status==='cancelled') {
    const intent = await api('GET','payment_intents/'+intentId);
    if (intent.status==='requires_capture') await api('POST','payment_intents/'+intentId+'/cancel',{},'anyryde-void-'+rideId);
    await root().collection('stripeTestTransactions').doc(rideId).set({rideId,mode:'stripe_test',
      intentId,amountCents:after.acceptedBid.quote.totalCents,
      payoutCents:after.acceptedBid.quote.payoutCents,
      platformFeeCents:after.acceptedBid.quote.deductionCents,
      status:'void',createdAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  }
  return null;
}

async function webhook(req,res) {
  if (req.method!=='POST') return res.status(405).end();
  const signature = req.headers['stripe-signature'];
  const signing = process.env.STRIPE_TEST_WEBHOOK_SECRET;
  if (!signing?.startsWith('whsec_') || !signature || !req.rawBody) return res.status(400).end();
  const parts = Object.fromEntries(String(signature).split(',').map(item=>item.split('=',2)));
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now()/1000-timestamp)>300 || !parts.v1)
    return res.status(400).end();
  const expected = createHmac('sha256',signing).update(parts.t+'.').update(req.rawBody).digest('hex');
  if (expected.length!==parts.v1.length || !timingSafeEqual(Buffer.from(expected),Buffer.from(parts.v1)))
    return res.status(400).end();
  const event = JSON.parse(req.rawBody.toString('utf8'));
  if (!event.livemode && event.id && event.type?.startsWith('payment_intent.')) {
    const ref = root().collection('stripeTestWebhookEvents').doc(event.id);
    const previous = await ref.get();
    if (!previous.exists) {
      const intent = event.data.object;
      const rideId = intent.metadata?.anyryde_ride;
      if (validId(rideId)) {
        const current = await api('GET','payment_intents/'+intent.id);
        const transaction = root().collection('stripeTestTransactions').doc(rideId);
        const saved = await transaction.get();
        const terminal = saved.get('status');
        const status = terminal === 'refunded' ? 'refunded' :
          current.status === 'succeeded' ? 'captured' :
          current.status === 'canceled' ? 'void' : current.status;
        await transaction.set({rideId,mode:'stripe_test',intentId:intent.id,status,
          amountCents:current.amount_received || 0,
          updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
      }
      await ref.create({type:event.type,createdAt:admin.firestore.FieldValue.serverTimestamp()});
    }
  }
  return res.status(200).json({received:true});
}
module.exports = {api,handle,rideChanged,webhook};
