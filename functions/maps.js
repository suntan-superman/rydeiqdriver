const functions = require('firebase-functions');
const { testWorkspace } = require('./testWorkspace');
const fail = (code, message) => { throw new functions.https.HttpsError(code, message); };

function string(value, min, max, pattern) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max ||
      (pattern && !pattern.test(value))) fail('invalid-argument', 'Invalid address lookup input.');
  return value.trim();
}
function point(p) {
  if (!Number.isFinite(p?.latitude) || Math.abs(p.latitude) > 90 ||
      !Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180)
    fail('invalid-argument', 'Invalid map coordinates.');
  return p.latitude + ',' + p.longitude;
}
async function google(path, params) {
  const query = new URLSearchParams({...params, key:process.env.GOOGLE_MAPS_BACKEND_API_KEY});
  let body;
  try {
    const res = await fetch('https://maps.googleapis.com/maps/api/' + path + '/json?' + query, {signal:AbortSignal.timeout(9000)});
    if (!res.ok) throw Error();
    body = await res.json();
  } catch { fail('unavailable', 'Maps is temporarily unavailable. Try again.'); }
  if (body.status !== 'OK' && body.status !== 'ZERO_RESULTS') {
    functions.logger.warn('Maps lookup declined', {operation:path,status:body.status});
    fail('unavailable', 'Address or route lookup is unavailable.');
  }
  return body;
}
function place(p) {
  if (!p?.geometry?.location || !p.formatted_address) fail('not-found','No address found. Try a street address and city.');
  return {address:p.formatted_address,latitude:p.geometry.location.lat,longitude:p.geometry.location.lng};
}
async function route(start, end) {
  const data = await google('directions',{origin:point(start),destination:point(end),mode:'driving',departure_time:'now'});
  const first = data.routes?.[0], leg = first?.legs?.[0];
  if (!Number.isFinite(leg?.distance?.value) || !Number.isFinite(leg?.duration?.value) || !first.overview_polyline?.points)
    fail('not-found','No driving route found.');
  return {meters:leg.distance.value,miles:Math.round(leg.distance.value / 1609.344 * 100)/100,
    minutes:Math.ceil((leg.duration_in_traffic?.value ?? leg.duration.value)/60),polyline:first.overview_polyline.points};
}
async function limit(db, uid) {
  const ref=db.doc('mapUsage/'+uid);
  await db.runTransaction(async tx=>{
    const doc=await tx.get(ref), minute=Math.floor(Date.now()/60000), day=Math.floor(minute/1440);
    const count=doc.get('minute')===minute?doc.get('count'):0, total=doc.get('day')===day?doc.get('total'):0;
    if(count>=45 || total>=750) fail('resource-exhausted','Address lookup limit reached. Try again later.');
    tx.set(ref,{minute,day,count:count+1,total:total+1});
  });
}
async function lookup(input, context) {
  if (!context.auth) fail('unauthenticated','Sign in to use address lookup.');
  const {role,db}=await testWorkspace(context.auth);
  const op=input?.op;
  if (role==='driver' ? op!=='approach' : role!=='rider' || !['autocomplete','details','forward','reverse','route'].includes(op))
    fail('permission-denied','This lookup is unavailable for this account.');
  const uid=context.auth.uid;
  await limit(db,uid);
  async function addressResult(raw) {
    const result=place(raw);
    const name=type=>raw.address_components?.find(c=>c.types.includes(type))?.long_name;
    const area=[name('neighborhood')||name('sublocality_level_1'),name('locality')].filter(Boolean).join(', ');
    if(area){
      const key=require('node:crypto').createHash('sha256').update(result.address).digest('hex');
      const ref=db.doc('recentRideAreas/'+uid);
      await db.runTransaction(async tx=>{
        const s=await tx.get(ref), entries=(s.get('entries')||[]).filter(e=>e.key!==key && e.at>Date.now()-86400000);
        tx.set(ref,{entries:[{key,area,at:Date.now()},...entries].slice(0,8)});
      });
    }
    return result;
  }
  switch(op) {
    case 'autocomplete': {
      const body=await google('place/autocomplete',{input:string(input.text,3,200),sessiontoken:string(input.token,1,40,/^[\w-]+$/),
        components:'country:us',location:'35.3733,-119.0187',radius:50000});
      return (body.predictions||[]).slice(0,5).map(p=>({place_id:p.place_id,description:p.description}));
    }
    case 'details': return addressResult((await google('place/details',{place_id:string(input.id,1,256,/^[\w-]+$/),
      sessiontoken:string(input.token,1,40,/^[\w-]+$/),fields:'formatted_address,geometry,address_components'})).result);
    case 'forward': return addressResult((await google('geocode',{address:string(input.text,3,300),components:'country:US'})).results?.[0]);
    case 'reverse': return addressResult((await google('geocode',{latlng:point(input.point),result_type:'street_address|premise|subpremise'})).results?.[0]);
    case 'route': return route(input.start,input.end);
    case 'approach': {
      const id=string(input.rideId,1,128,/^[\w-]+$/);
      const offer=db.doc('driverDiscovery/'+uid+'/offers/'+id);
      const ride=db.doc('rideRequests/'+id);
      const [o,r]=await Promise.all([offer.get(),ride.get()]);
      if(!o.exists || r.get('status')!=='bidding' || o.get('expiresAt')<=Date.now())fail('permission-denied','An active invitation is required.');
      if(!r.get('pickupPoint')) fail('failed-precondition','Automatic pickup routing is unavailable for this request.');
      const result=await route(input.start,r.get('pickupPoint'));
      await db.runTransaction(async tx=>{
        const current=await tx.get(offer);
        if(!current.exists || current.get('expiresAt')<=Date.now())fail('failed-precondition','Invitation closed.');
        tx.update(offer,{pickupMeters:result.meters,pickupMiles:result.miles,pickupMinutes:result.minutes,approachSource:'Google driving route'});
      });
      return {miles:result.miles,minutes:result.minutes};
    }
  }
}
module.exports={lookup,route};
