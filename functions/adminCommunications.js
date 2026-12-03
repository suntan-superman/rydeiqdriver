const admin = require('firebase-admin');
const {https} = require('firebase-functions');
const {isAccountAdmin} = require('./testWorkspace');
const {sendEvent} = require('./notificationDelivery');

const fail = (code,message) => {throw new https.HttpsError(code,message);};
const validId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const db = () => admin.firestore();
const phone = value => {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g,'');
  return digits.length===10 ? '+1'+digits : digits.length===11 && digits.startsWith('1') ? '+'+digits : null;
};
const text = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 320;
const twilioAuth = () => 'Basic '+Buffer.from(process.env.TWILIO_ACCOUNT_SID+':'+process.env.TWILIO_AUTH_TOKEN).toString('base64');

async function recipients(input) {
  const target = input.target || {};
  if (!['individual','online','approved','market','capability'].includes(target.kind))
    fail('invalid-argument','Select a recipient group.');
  if (target.kind==='individual' && !validId(target.uid)) fail('invalid-argument','Select a driver.');
  if (target.kind==='market' && target.value!=='Bakersfield') fail('invalid-argument','Unknown market.');
  if (target.kind==='capability' && (!validId(target.value) || target.value.length>50))
    fail('invalid-argument','Unknown vehicle capability.');
  const docs = target.kind==='individual'
    ? [await db().doc('driverDiscovery/'+target.uid).get()]
    : (await db().collection('driverDiscovery').limit(200).get()).docs;
  const selected = [];
  for (const doc of docs) {
    if (!doc.exists) continue;
    if (target.kind==='online' && doc.get('online')!==true) continue;
    if (target.kind==='market' && doc.get('market') && doc.get('market')!=='Bakersfield') continue;
    if (target.kind==='capability' && !(doc.get('verifiedCapabilities') || []).includes(target.value)) continue;
    if (target.kind==='approved') {
      const application = await db().doc('driverApplications/'+doc.id).get();
      if (!['approved','active'].includes(application.get('webApplication.status') || application.get('status'))) continue;
    }
    const application = await db().doc('driverApplications/'+doc.id).get();
    selected.push({uid:doc.id,name:doc.get('publicName') || 'Driver',
      phone:phone(doc.get('contactPhone') || doc.get('phoneNumber') ||
        application.get('webApplication.fields.phone') || application.get('personal_info.phoneNumber') ||
        application.get('personal_info.phone') || application.get('phone'))});
    if (selected.length>=100) break;
  }
  return selected;
}

async function estimateSms(body,count) {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !phone(process.env.TWILIO_FROM_NUMBER))
    fail('failed-precondition','Twilio SMS is not configured.');
  const response = await fetch('https://pricing.twilio.com/v1/Messaging/Countries/US',
    {headers:{Authorization:twilioAuth()}});
  if (!response.ok) fail('unavailable','SMS price could not be checked.');
  const data = await response.json();
  const prices = (data.outbound_sms_prices || []).flatMap(carrier=>carrier.prices || [])
    .map(price=>Number(price.current_price)).filter(value=>Number.isFinite(value) && value>0);
  if (!prices.length) fail('unavailable','SMS price is unavailable.');
  const segments = Math.max(1,Math.ceil(body.length/160));
  return {estimatedCostCents:Math.ceil(Math.max(...prices)*100*segments*count),
    segments,priceUnit:data.price_unit || 'USD',excludesCarrierFees:true};
}

async function handle(input,context) {
  if (!context.auth) fail('unauthenticated','Sign in first.');
  const uid = context.auth.uid;
  if (input.op==='inbox') {
    const rows = await db().collection('driverInbox').doc(uid).collection('messages')
      .orderBy('createdAt','desc').limit(50).get();
    return rows.docs.filter(doc=>doc.get('deleted')!==true).map(doc=>({id:doc.id,...doc.data(),createdAt:doc.get('createdAt')?.toMillis() || null,
      lastMessageAt:doc.get('lastMessageAt')?.toMillis() || doc.get('createdAt')?.toMillis() || null}));
  }
  if (input.op==='manage') {
    if (!validId(input.messageId) || !['read','unread','archive','unarchive','delete','mute','unmute'].includes(input.action))
      fail('invalid-argument','Select a message action.');
    const ref=db().collection('driverInbox').doc(uid).collection('messages').doc(input.messageId);
    if (!(await ref.get()).exists) fail('not-found','Message unavailable.');
    const fields={read:{readAt:admin.firestore.FieldValue.serverTimestamp()},
      unread:{readAt:null},archive:{archived:true},unarchive:{archived:false},
      delete:{deleted:true},mute:{muted:true},unmute:{muted:false}};
    await ref.update(fields[input.action]);return {ok:true};
  }
  if (input.op==='threadDriver') {
    if (!validId(input.messageId)) fail('invalid-argument','Select a message.');
    const parent=db().collection('driverInbox').doc(uid).collection('messages').doc(input.messageId);
    const message=await parent.get();if (!message.exists || message.get('deleted')===true) fail('not-found','Message unavailable.');
    const rows=await parent.collection('replies').orderBy('createdAt','asc').limit(100).get();
    return {message:{id:message.id,body:message.get('body'),createdAt:message.get('createdAt')?.toMillis() || null},
      replies:rows.docs.map(doc=>({id:doc.id,body:doc.get('body'),from:doc.get('from'),
        createdAt:doc.get('createdAt')?.toMillis() || null}))};
  }
  if (input.op==='reply') {
    if (!validId(input.messageId) || !text(input.body)) fail('invalid-argument','Enter a reply.');
    const parent = db().collection('driverInbox').doc(uid).collection('messages').doc(input.messageId);
    if (!(await parent.get()).exists) fail('permission-denied','Message unavailable.');
    const ref = parent.collection('replies').doc(validId(input.key)?uid+'-'+input.key:db().collection('_ids').doc().id);
    try { await ref.create({body:input.body.trim(),from:uid,createdAt:admin.firestore.FieldValue.serverTimestamp()}); }
    catch (e) { if (e.code===6 || e.code==='already-exists') return {id:ref.id,duplicate:true}; throw e; }
    await parent.update({lastReplyAt:admin.firestore.FieldValue.serverTimestamp(),lastMessageAt:admin.firestore.FieldValue.serverTimestamp(),
      lastBody:input.body.trim(),replyCount:admin.firestore.FieldValue.increment(1),readAt:admin.firestore.FieldValue.serverTimestamp()});
    return {id:ref.id};
  }
  if (!(await isAccountAdmin(context.auth))) fail('permission-denied','Administrator required.');
  if (input.op==='syncCosts') {
    const refs=[];
    const adminMessages=await db().collection('opsAdminCommunications').limit(100).get();
    for (const message of adminMessages.docs) {
      const deliveries=await message.ref.collection('deliveries').limit(100).get();
      for (const delivery of deliveries.docs) if (delivery.get('providerId'))
        refs.push({sid:delivery.get('providerId'),kind:'Messages',messageId:message.id});
    }
    const rides=await db().doc('integrationTests/standard').collection('rideRequests').limit(100).get();
    for (const ride of rides.docs) {
      const usage=await ride.ref.collection('communicationUsage').limit(20).get();
      for (const item of usage.docs) if (item.get('providerId'))
        refs.push({sid:item.get('providerId'),kind:'Calls',rideId:ride.id});
    }
    let recorded=0,pending=0;
    for (const item of refs.slice(0,200)) {
      if (item.kind === 'Calls') {
        const cost = await require('./twilioCallCosts').callCost(item.sid);
        if (!cost) {pending++;continue;}
        await db().collection('opsCommunicationCosts').doc(item.sid).set({
          provider:'twilio',kind:'Calls',...cost,rideId:item.rideId,
          updatedAt:admin.firestore.FieldValue.serverTimestamp()}, {merge:true});
        recorded++;
        continue;
      }
      const url=`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/${item.kind}/${item.sid}.json`;
      const response=await fetch(url,{headers:{Authorization:twilioAuth()}});
      if (!response.ok) {pending++;continue;}
      const value=await response.json();
      if (value.price==null || value.price_unit?.toUpperCase()!=='USD') {pending++;continue;}
      await db().collection('opsCommunicationCosts').doc(item.sid).set({
        provider:'twilio',kind:item.kind,amountCents:Math.round(Math.abs(Number(value.price))*100),
        status:value.status || null,rideId:item.rideId || null,adminMessageId:item.messageId || null,
        updatedAt:admin.firestore.FieldValue.serverTimestamp()}, {merge:true});
      recorded++;
    }
    return {recorded,pending};
  }
  if (input.op==='history') {
    const rows = await db().collection('opsAdminCommunications').orderBy('createdAt','desc').limit(100).get();
    const ids=[...new Set(rows.docs.flatMap(doc=>doc.get('recipientNames')?[]:doc.get('recipientIds') || []))].filter(validId).slice(0,100);
    const profiles=ids.length?await db().getAll(...ids.map(id=>db().doc('driverDiscovery/'+id))):[];
    const unknown=profiles.filter(doc=>!doc.get('publicName')&&!doc.get('displayName')).map(doc=>doc.id);
    const applications=unknown.length?await db().getAll(...unknown.map(id=>db().doc('driverApplications/'+id))):[];
    const applicationNames=Object.fromEntries(applications.map(doc=>[doc.id,doc.get('webApplication.fields.name')||doc.get('displayName')||'Driver']));
    const names=Object.fromEntries(profiles.map(doc=>[doc.id,doc.get('publicName') || doc.get('displayName') || applicationNames[doc.id] || 'Driver']));
    return rows.docs.map(doc=>({id:doc.id,...doc.data(),recipientNames:doc.get('recipientNames')||Object.fromEntries((doc.get('recipientIds')||[])
      .map(id=>[id,names[id]||'Driver'])),createdAt:doc.get('createdAt')?.toMillis() || null}));
  }
  if (input.op==='thread') {
    if (!validId(input.messageId) || !validId(input.driverId)) fail('invalid-argument','Select a message.');
    const parent=db().collection('opsAdminCommunications').doc(input.messageId);
    const message=await parent.get();
    if (!message.exists || !(message.get('recipientIds') || []).includes(input.driverId))
      fail('not-found','Message unavailable.');
    const rows=await db().collection('driverInbox').doc(input.driverId).collection('messages')
      .doc(input.messageId).collection('replies').orderBy('createdAt','asc').limit(50).get();
    return rows.docs.map(doc=>({id:doc.id,body:doc.get('body'),from:doc.get('from'),
      createdAt:doc.get('createdAt')?.toMillis() || null}));
  }
  if (input.op==='adminReply') {
    if (!validId(input.messageId) || !validId(input.driverId) || !text(input.body)) fail('invalid-argument','Enter a reply.');
    const original=await db().collection('opsAdminCommunications').doc(input.messageId).get();
    if (!original.exists || !(original.get('recipientIds') || []).includes(input.driverId)) fail('not-found','Conversation unavailable.');
    const parent=db().collection('driverInbox').doc(input.driverId).collection('messages').doc(input.messageId);
    const driverMessage=await parent.get();
    if (!driverMessage.exists) fail('not-found','Conversation unavailable.');
    const ref=parent.collection('replies').doc(validId(input.key)?uid+'-'+input.key:db().collection('_ids').doc().id);
    try { await ref.create({body:input.body.trim(),from:'AnyRyde Operations',adminId:uid,
      createdAt:admin.firestore.FieldValue.serverTimestamp()}); }
    catch (e) { if (e.code===6 || e.code==='already-exists') return {id:ref.id,duplicate:true}; throw e; }
    await parent.update({lastBody:input.body.trim(),lastMessageAt:admin.firestore.FieldValue.serverTimestamp(),
      readAt:null,archived:driverMessage.get('muted')===true,deleted:false,
      replyCount:admin.firestore.FieldValue.increment(1)});
    if (driverMessage.get('muted')!==true) await sendEvent('admin-reply:'+ref.id,input.driverId,'driver',
      'Message from AnyRyde Operations',input.body.trim().slice(0,110),
      {type:'admin_message',messageId:input.messageId});
    return {id:ref.id};
  }
  if (!['preview','send'].includes(input.op) || !text(input.body)) fail('invalid-argument','Enter a message up to 320 characters.');
  const channels = input.channels || ['in_app','push'];
  if (!Array.isArray(channels) || channels.length===0 || channels.some(channel=>!['in_app','push','sms'].includes(channel)))
    fail('invalid-argument','Select a delivery channel.');
  if (channels.includes('sms')) fail('failed-precondition','AnyRyde SMS delivery is temporarily unavailable. Use in-app and push messaging.');
  const users = await recipients(input);
  const deliverable = channels.includes('sms') ? users.filter(user=>user.phone) : users;
  const sms = channels.includes('sms') ? await estimateSms('AnyRyde Operations: '+input.body.trim(),deliverable.length) :
    {estimatedCostCents:0,segments:0,excludesCarrierFees:false};
  if (input.op==='preview') return {recipientCount:users.length,smsRecipientCount:deliverable.length,
    ...sms,channelCostCents:0};
  if (!validId(input.key) || users.length===0) fail('failed-precondition','No recipients selected.');
  if (channels.includes('sms') && (!Number.isSafeInteger(input.maxEstimatedCostCents) ||
      sms.estimatedCostCents>input.maxEstimatedCostCents))
    fail('failed-precondition','Confirm the current estimated SMS cost before sending.');
  const messageRef = db().collection('opsAdminCommunications').doc(uid+'-'+input.key);
  const existing=await messageRef.get();
  if (existing.exists) return {id:messageRef.id,recipientCount:existing.get('recipientCount'),duplicate:true};
  const batch=db().batch();
  batch.create(messageRef,{body:input.body.trim(),target:input.target,channels,
    recipientCount:users.length,recipientIds:users.map(user=>user.uid),
    recipientNames:Object.fromEntries(users.map(user=>[user.uid,user.name])),smsRecipientCount:deliverable.length,
    estimatedSmsCostCents:sms.estimatedCostCents,createdBy:uid,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),status:'queued'});
  for (const user of users) batch.create(db().collection('driverInbox').doc(user.uid).collection('messages').doc(messageRef.id),{
    body:input.body.trim(),from:'AnyRyde Operations',adminMessageId:messageRef.id,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),lastMessageAt:admin.firestore.FieldValue.serverTimestamp(),
    lastBody:input.body.trim(),readAt:null,archived:false,deleted:false,muted:false,replyCount:0});
  await batch.commit();
  const results=await Promise.allSettled(users.map(async user=>{
    if (channels.includes('push')) await sendEvent('admin:'+messageRef.id+':'+user.uid,
      user.uid,'driver','Message from AnyRyde Operations',input.body.trim().slice(0,110),{type:'admin_message',messageId:messageRef.id});
    if (channels.includes('sms') && user.phone) {
      const params=new URLSearchParams({To:user.phone,From:process.env.TWILIO_FROM_NUMBER,
        Body:'AnyRyde Operations: '+input.body.trim()});
      const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`,
        {method:'POST',headers:{Authorization:twilioAuth(),'Content-Type':'application/x-www-form-urlencoded'},body:params});
      const result=await response.json();
      await messageRef.collection('deliveries').doc(user.uid).set({channel:'sms',status:result.status || 'failed',
        providerId:result.sid || null,provider:'twilio',costCents:null});
      if (!response.ok) throw Error('SMS delivery was rejected');
    }
  }));
  const failures=results.filter(result=>result.status==='rejected').length;
  await messageRef.update({status:failures?'partial':'submitted',failedRecipients:failures});
  return {id:messageRef.id,recipientCount:users.length,failedRecipients:failures};
}
module.exports={handle};
