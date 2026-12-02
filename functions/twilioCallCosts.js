const validSid = value => typeof value === 'string' && /^CA[a-f\d]{32}$/.test(value);

async function callCost(sid) {
  if (!validSid(sid)) return null;
  const account = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!account || !token) return null;
  const headers = {Authorization: 'Basic ' + Buffer.from(account + ':' + token).toString('base64')};
  const root = `https://api.twilio.com/2010-04-01/Accounts/${account}`;
  const [parentResponse, childrenResponse] = await Promise.all([
    fetch(`${root}/Calls/${sid}.json`, {headers}),
    fetch(`${root}/Calls.json?ParentCallSid=${sid}&PageSize=100`, {headers}),
  ]);
  if (!parentResponse.ok || !childrenResponse.ok) return null;
  const parent = await parentResponse.json();
  const children = (await childrenResponse.json()).calls || [];
  const legs = [parent, ...children];
  if (legs.some(leg => leg.price == null || leg.price_unit?.toUpperCase() !== 'USD')) return null;
  const providerPriceUsd = legs.reduce((sum, leg) => sum + Math.abs(Number(leg.price)), 0);
  if (!Number.isFinite(providerPriceUsd)) return null;
  return {amountCents: Math.round(providerPriceUsd * 100), providerPriceUsd,
    legCount: legs.length, status: parent.status || null};
}

module.exports = {callCost};
