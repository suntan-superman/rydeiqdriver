import { emulatorHost } from '../standard/emulatorHost';
import React, { useState } from 'react';
import { AppState, Linking, Platform, Image, Switch, View, Text, Pressable } from 'react-native';
import { signOut } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Row, Segments, readable, ScreenTitle } from './Controls';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useColors, Button, Card, Field, Type } from './design';
import { testRequestSound, unregisterPush, registerPush } from './push';
import { stopBackgroundLocation } from './backgroundLocation';
function AutomaticBiddingSettings({d}) {
  const p=d.autoBidPolicy;
  const [form,setForm]=useState(null);
  React.useEffect(()=>{
    if(p)setForm({target:String((p.targetHourlyCents/100).toFixed(2)),
      fare:String((p.minimumFareCents/100).toFixed(2)),pickup:String(p.maxPickupMiles),
      trip:String(p.maxTripMiles),minutes:String(p.maxDrivingMinutes),offers:String(p.maxOutstandingOffers)});
  },[p?.version]);
  const field=(name,label,keyboardType='decimal-pad')=><Field label={label} value={form[name]}
    onChange={value=>setForm(previous=>({...previous,[name]:value}))} keyboardType={keyboardType}/>;
  const values=()=>{
    const dollars=value=>/^\d+(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):NaN;
    return {targetHourlyCents:dollars(form.target),minimumFareCents:dollars(form.fare),
      maxPickupMiles:Number(form.pickup),maxTripMiles:Number(form.trip),
      maxDrivingMinutes:Number(form.minutes),maxOutstandingOffers:Number(form.offers)};
  };
  if(!p||!form)return <Card><Type>Loading automatic bidding preferences…</Type></Card>;
  return <Card>
    <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
      <View style={{flex:1}}><Type kind="heading">Automatic bidding</Type>
        <Type kind="hint">{p.enabled?'Enabled':'Paused'} · immediate standard rides only</Type></View>
      <Switch accessibilityLabel="Automatic bidding" value={p.enabled} disabled={d.autoBidBusy}
        onValueChange={enabled=>d.updateAutoBid({...values(),enabled})}/>
    </View>
    <Type kind="hint">You set the fare rules. Estimated net earnings are not guaranteed.</Type>
    {field('target','Target estimated net per driving hour ($)')}
    {field('fare','Minimum passenger fare ($)')}
    {field('pickup','Maximum distance to pickup (miles)')}
    {field('trip','Maximum passenger trip distance (miles)')}
    {field('minutes','Maximum total driving time (minutes)','number-pad')}
    {field('offers','Maximum outstanding automatic offers','number-pad')}
    <Button title={d.autoBidBusy?'Saving…':'Save preferences'} disabled={d.autoBidBusy}
      onPress={()=>d.updateAutoBid({...values(),enabled:p.enabled})}/>
    {p.enabled&&<Button secondary title="Pause automatic bidding" disabled={d.autoBidBusy}
      onPress={()=>d.updateAutoBid({enabled:false})}/>}
    {!p.enabled&&<Button secondary title="Withdraw outstanding automatic offers" disabled={d.autoBidBusy}
      onPress={()=>d.updateAutoBid({enabled:false},true)}/>}
    <Type kind="hint">Pausing stops new automatic offers. Existing offers remain until withdrawn or expired; awarded rides are unaffected.</Type>
    {!!d.message&&<Type kind="hint">{d.message}</Type>}
  </Card>;
}
export function Account({ data: d, appearance, setAppearance, onSignOutStart, onSignOutError, onOpenMessages, initialPage }) {
  const app = d.application,
    f = app?.fields || {},
    [eff, E] = useState(String(d.settings.efficiency ?? '')),
    [price, P] = useState(String(d.settings.price ?? '')),
    [wear, W] = useState(String(d.settings.wearCentsPerMile ?? '')),
    [del, D] = useState(false);
  const [displayName,setDisplayName]=useState('');
  const [stripeStatus,setStripeStatus]=useState(null);
  const stripeService=React.useRef(d.s);
  stripeService.current=d.s;
  React.useEffect(()=>{
    let active=true, pending=false;
    const refresh=async()=>{
      if(pending)return;
      pending=true;
      try{const value=await stripeService.current.stripe({op:'accountStatus'});
        if(active)setStripeStatus(value);
      }catch{if(active)setStripeStatus({status:'unavailable'});}
      finally{pending=false;}
    };
    refresh();
    const subscription=AppState.addEventListener('change',state=>{if(state==='active')refresh();});
    return()=>{active=false;subscription.remove();};
  },[]);
  React.useEffect(()=>{setDisplayName(app?.displayName||f.name||'');},[app?.displayName,f.name]);
  const [page, open] = useState(''),
    [matching, match] = useState(false),
    [editingExpenses, setEditingExpenses] = useState(false);
  const c = useColors(),
    economics = d.economics,
    title =
      [f.year, f.make, f.model, f.trim].filter(Boolean).join(' ') ||
      'Vehicle unavailable';
  const currentVehicleName = (d.profile?.publicVehicleLabel || title)
    .split(/\s+\d{4}\s*·/)[0]
    .replace(/\s+(?:4WD|2WD|AWD)$/i, '');
  const date = (v) =>
    v && Number.isFinite(Date.parse(v))
      ? new Date(String(v).slice(0, 10) + 'T12:00:00').toLocaleDateString()
      : 'Unavailable';
  const menu = [
    ['Personal information', 'person-outline'],
    ['My vehicles', 'car-outline'],
    ['Documents and credentials', 'documents-outline'],
    ['Driver application', 'clipboard-outline'],
    ['Operating expenses', 'calculator-outline'],
    ['Automatic bidding', 'flash-outline'],
    ['Reliability', 'stats-chart-outline'],
    ['Trip history', 'time-outline'],
    ['Appearance', 'contrast-outline'],
    ['Notifications', 'notifications-outline'],
    ['Messages', 'chatbubbles-outline'],
    ['Safety and support', 'shield-outline'],
    ['Driver agreement', 'document-text-outline'],
    ['Privacy policy', 'lock-closed-outline'],
    ['Manage account', 'settings-outline'],
    ['Sign out', 'log-out-outline'],
  ];
  const logout = async () => {
    if(d.active){onSignOutError('Complete or cancel the active ride before signing out.');return;}
    onSignOutStart();
    try {
      if (d.s.local && d.profile?.online)
        await Promise.race([
          d.send('availability', Date.now().toString(), { online: false }).catch(() => false),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      await unregisterPush(d.s).catch(() => {});
      await stopBackgroundLocation().catch(() => {});
      await signOut(d.s.auth);
    } catch (error) {
      onSignOutError(error.message || 'Could not sign out. Please try again.');
    }
  };
  function choosePage(label){
    if(label==='Messages'){onOpenMessages();return;}
    if(label==='Operating expenses'){
      E(String(d.settings.efficiency??''));P(String(d.settings.price??''));W(String(d.settings.wearCentsPerMile??''));
      setEditingExpenses(false);
    }
    open(label);
  }
  React.useEffect(()=>{if(initialPage==='Automatic bidding')open('Automatic bidding');},[initialPage]);
  const url = (address) =>
    Linking.openURL(address).catch((e) => d.M(e.message));
  async function save() {
    const values = { efficiency: eff, price, wearCentsPerMile: wear };
    for (const [k, max, min] of [
      ['efficiency', 500, 0.01],
      ['price', 100, 0],
      ['wearCentsPerMile', 500, 0],
    ])
      if (
        values[k] !== '' &&
        (!Number.isFinite(Number(values[k])) ||
          values[k].trim() === '' ||
          +values[k] < min ||
          +values[k] > max)
      ) {
        d.M(
          'Review your ' + k + ' value. Allowed range ' + min + '–' + max + '.',
        );
        return;
      }
    try { await d.save(values); d.M('Expense preferences saved.'); } catch (e) { d.M(e.message); }
  }
  if (!page)
    return (
      <>
        <ScreenTitle>Account</ScreenTitle>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          {d.s.auth.currentUser?.photoURL || app?.profilePhoto ? (
            <Image
              source={{
                uri: app?.profilePhoto || d.s.auth.currentUser?.photoURL,
              }}
              style={{ width: 48, height: 48, borderRadius: 24 }}
            />
          ) : (
            <Ionicons name="person-circle-outline" size={48} color={c.accent} />
          )}
          <View style={{ flex: 1 }}>
            <Type kind="heading">{app?.displayName || f.name || 'Driver'}</Type>
            <Type kind="hint">{d.s.auth.currentUser?.email}</Type>
          </View>
        </View>
        <Card>
          <Type kind="heading">Stripe test payouts</Type>
          <Type kind="hint">{stripeStatus?.status==='ready'
            ? 'Ready for Stripe test payouts · transfers active. No real bank deposit.'
            : stripeStatus?.status==='onboarding' ? 'Test onboarding is incomplete.'
              : stripeStatus?.status==='not_started' ? 'No Stripe test payout account yet.'
                : stripeStatus?.status==='unavailable' ? 'Could not refresh Stripe status.'
                  : 'Checking Stripe test status…'}</Type>
          {stripeStatus?.status!=='ready' && <Button secondary title={stripeStatus?.status==='onboarding'?'Continue test onboarding':'Set up test payouts'} onPress={async()=>{
            try{const result=await d.s.stripe({op:'onboard'});
              if(result.url)await Linking.openURL(result.url);
              else setStripeStatus(result);
            }catch(e){d.M(e.message);}
          }} />}
        </Card>
        {[menu.slice(0, 7), menu.slice(7, 12), menu.slice(12)].map((group) => (
          <Card key={group[0][0]}>
            {group.map(([label, icon]) => (
              <Row
                key={label}
                label={label}
                icon={icon}
                onPress={() =>
                  label === 'Sign out'
                    ? logout()
                    : choosePage(label)
                }
              />
            ))}
          </Card>
        ))}
      </>
    );
  const portal = () =>
    url(
      process.env.EXPO_PUBLIC_STANDARD_DEMO === '1'
        ? 'http://' + emulatorHost(Platform.OS) + ':3000/account'
        : 'https://anyryde.com/account',
    );
  return (
    <>
      {['My vehicles', 'Operating expenses'].includes(page) ? <><Pressable accessibilityRole="button" accessibilityLabel="Back to Account" onPress={() => { open(''); D(false); }} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 }}><Ionicons name="arrow-back" size={22} color={c.accent} /><Text style={{ fontSize: 16, color: c.ink }}>Account</Text></Pressable>{page === 'Operating expenses' && <Text accessibilityRole="header" style={{ color: c.ink, fontSize: 22, fontWeight: '700' }}>Operating expenses</Text>}</> : <><Row label="Account" icon="arrow-back" onPress={() => { open(''); D(false); }} /><ScreenTitle>{page}</ScreenTitle></>}
      {page === 'Personal information' && (
        <Card>
          <Row label="Registered name" value={f.name} />
          <Field label="Display name" value={displayName} onChange={setDisplayName} />
          <Button title="Save display name" onPress={async()=>{try{await d.s.updateDisplayName(displayName);d.refresh();d.M('Display name saved.');}catch(e){d.M(e.message);}}} />
          <Row label="Email" value={d.s.auth.currentUser?.email} />
          <Row label="Phone" value={f.phone || 'Unavailable'} />
          <Row label="Open profile" onPress={portal} />
        </Card>
      )}
      {page === 'Driver application' && (
        <Card>
          <Row
            label="Application status"
            value={app?.status || 'Unavailable'}
          />
          {!!app?.reason && <Type>{app.reason}</Type>}
          {!!app?.outstanding?.length && (
            <Type>{app.outstanding.join(', ')}</Type>
          )}
          <Row label="Open driver application" onPress={portal} />
        </Card>
      )}
      {page === 'Driver agreement' && (
        <Card>
          <Type>
            {app?.agreementRecorded || f.terms
              ? 'Acceptance recorded' + (f.terms ? ' · ' + f.terms : '')
              : ['approved', 'active'].includes(app?.status)
                ? 'Approved application. Agreement acceptance date or version is unavailable in this record.'
                : 'No acceptance recorded.'}
          </Type>
          <Row
            label="View terms"
            onPress={() => url('https://anyryde.com/terms')}
          />
        </Card>
      )}
      {page === 'Documents and credentials' && (
        <Card>
          <Button secondary title="View reviews and renew documents online" onPress={() => Linking.openURL('https://anyryde.com/account?section=Documents').catch(e => d.M(e.message))} />
          {(app?.documentTypes || []).map((k) => {
            const label = /license.*front/i.test(k)
              ? 'Driver’s license — front'
              : /license.*back/i.test(k)
                ? 'Driver’s license — back'
                : /insurance/i.test(k)
                  ? 'Insurance'
                  : /registration/i.test(k)
                    ? 'Vehicle registration'
                    : /photo/i.test(k)
                      ? 'Profile photograph'
                      : 'Supporting document';
            return (
              <Row
                key={k}
                label={label}
                onPress={
                  app.documentLinks?.[k]
                    ? () => url(app.documentLinks[k])
                    : undefined
                }
                value={
                  app.verifiedDocuments?.includes(k) ? 'Verified' : 'On file'
                }
              />
            );
          })}
          <Row label="License expires" value={date(f.licenseExpiry)} />
          <Row label="Insurance expires" value={date(f.insuranceExpiry)} />
          <Row
            label="Registration expires"
            value={date(f.registrationExpiry)}
          />
          {(app?.accountReviews||[]).filter(item=>item.type!=='vehicle').slice(0,5).map((item,index)=><Type key={index}>{item.type} · {item.status}{item.reason?' · '+item.reason:''}</Type>)}
        </Card>
      )}
      {page === 'My vehicles' && (
        <View style={{ backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 16, padding: 14, gap: 9 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {app?.vehiclePhotos?.[0] && <Image accessibilityLabel="Registered vehicle" source={{ uri: app.vehiclePhotos[0] }} style={{ width: 54, height: 54, borderRadius: 9 }} />}
            <View style={{ flex: 1 }}><Text accessibilityRole="header" style={{ color: c.ink, fontSize: 20, fontWeight: '700' }}>{currentVehicleName}</Text><Text style={{ color: c.muted, fontSize: 13 }}>Current vehicle for ride requests</Text></View>
          </View>
          <Row label="Fuel" value={economics?.selection?.fuel || f.fuel || 'Unavailable'} />
          <Row label="Passenger seats" value={String(d.profile?.verifiedPassengerSeats || app?.passengerSeats || f.seats || 'Unavailable')} />
          <Row label="Plate" value={d.profile?.publicLicensePlate || app?.declaredPlate || 'Unavailable'} />
          <Row label="Dispatch" value={d.profile?.eligible ? 'Eligible for simulated rides' : 'Not yet eligible'} />
          <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 9, gap: 3 }}><Text style={{ color: c.muted, fontSize: 13 }}>EPA configuration</Text><Text style={{ color: c.ink, fontSize: 14 }}>{economics?.selection?.configuration || 'No configuration selected'}</Text></View>
          <Button secondary title="Manage vehicles online" onPress={() => Linking.openURL('https://anyryde.com/account?section=My%20vehicles').catch(e => d.M(e.message))} />
        </View>
      )}
      {page === 'Operating expenses' && (
        <View style={{ backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 16, padding: 14, gap: 9 }}>
          <Text accessibilityRole="header" style={{ color: c.ink, fontSize: 20, fontWeight: '700' }}>{currentVehicleName}</Text>
          {!economics && (
            <Type>{d.economicsError || 'Loading vehicle and fuel data…'}</Type>
          )}
          {!!economics?.issue && <Type>{economics.issue}</Type>}
          <View style={{ gap: 3 }}><Text style={{ color: c.muted, fontSize: 13 }}>EPA configuration</Text><Text style={{ color: c.ink, fontSize: 14 }}>{economics?.selection?.configuration || 'No confirmed match'}</Text></View>
          {economics?.options?.length > 0 && (
            <Row
              label="Select vehicle configuration"
              onPress={() => match(!matching)}
            />
          )}
          {matching &&
            economics?.options?.map((o) => (
              <Row
                key={o.id}
                label={o.label}
                onPress={async () => {
                  try {
                    const v = await d.s.economics(o.id);
                    d.setEconomics(v);
                    match(false);
                  } catch (e) {
                    d.M(e.message);
                  }
                }}
              />
            ))}
          {economics && (
            <>
              <Row
                label={d.settings.efficiency ? 'Efficiency · manual' : 'EPA efficiency'}
                value={
                  (d.settings.efficiency || economics.efficiency)==null?'Unavailable':Number(d.settings.efficiency || economics.efficiency).toFixed(2) + ' mi/' + economics.unit
                }
              />
              <Type kind="hint">{economics.efficiencySource} · {economics.selection?.fuel || 'Fuel type unconfirmed'}</Type>
              {!!economics.warning && <Type kind="hint">{economics.warning}</Type>}
              <Row
                label={d.settings.price ? 'Fuel price · manual' : 'Fuel price · automatic'}
                value={(d.settings.price || economics.price)==null?'Unavailable':'$' + Number(d.settings.price || economics.price).toFixed(3) + '/' + economics.unit}
              />
              <Type kind="hint">
                {economics.priceSource}{' '}
                {economics.observed
                  ? new Date(economics.observed).toISOString().slice(0, 10)
                  : ''}
              </Type>
              <Row
                label="Operating cost per mile"
                value={
                  !(d.settings.efficiency || economics.efficiency) || (d.settings.price || economics.price)==null || economics.selection?.plugInHybrid ? 'Unavailable' : '$' +
                  (
                    Number(d.settings.price || economics.price) /
                      Number(d.settings.efficiency || economics.efficiency) +
                    Number(d.settings.wearCentsPerMile || economics.wear) / 100
                  ).toFixed(3)
                }
              />
              <Type kind="hint">
                Wear allowance · {d.settings.wearCentsPerMile || economics.wear}{' '}
                cents/mile
              </Type>
            </>
          )}
          <Button secondary title={editingExpenses ? 'Hide expense overrides' : 'Edit expense overrides'} onPress={() => setEditingExpenses(!editingExpenses)} />
          {editingExpenses && <>
          <Field
            label={
              'Efficiency override (mi/' +
              (economics?.unit || 'energy unit') +
              ')'
            }
            value={eff}
            onChange={E}
            keyboardType="decimal-pad"
          />
          <Field
            label={
              'Price override ($/' + (economics?.unit || 'energy unit') + ')'
            }
            value={price}
            onChange={P}
            keyboardType="decimal-pad"
          />
          <Field
            label="Wear override (cents/mile)"
            value={wear}
            onChange={W}
            keyboardType="decimal-pad"
          />
          <Button title="Save overrides" onPress={save} />
          <Row
            label="Return to automatic"
            onPress={async () => {
              try { await d.save({ efficiency: '', price: '', wearCentsPerMile: '' }); } catch (e) { d.M(e.message); return; }
              E('');
              P('');
              W('');
            }}
          />
          <Button secondary title="Change vehicle MPG on web" onPress={() => Linking.openURL('https://anyryde.com/account?section=Operating%20expenses').catch(e => d.M(e.message))} />
          </>}
        </View>
      )}
      {page === 'Automatic bidding' && <AutomaticBiddingSettings d={d}/>}
      {page === 'Reliability' && (
        <Card>
          <Row
            label="Verified score"
            value={String(
              d.reliability?.score ??
                d.profile?.verifiedReliabilityScore ??
                'Unavailable',
            )}
          />
          <Row
            label="Completed rides"
            value={String(
              d.rides.filter((t) => t.status === 'completed').length,
            )}
          />
          {['driver', 'rider'].map((role) => (
            <Row
              key={role}
              label={
                role === 'driver'
                  ? 'Driver cancellations'
                  : 'Rider cancellations'
              }
              value={String(
                d.rides.filter(
                  (t) =>
                    t.status === 'cancelled' && t.cancellationRole === role,
                ).length,
              )}
            />
          ))}
          <Row
            label="Unattributed cancellations"
            value={String(
              d.rides.filter(
                (t) => t.status === 'cancelled' && !t.cancellationRole,
              ).length,
            )}
          />
          <Type kind="hint">
            Declines and unawarded withdrawals carry no penalty.
          </Type>
          <Row
            label="Request review"
            onPress={() =>
              url('mailto:support@rydealong.com?subject=Driver%20review')
            }
          />
        </Card>
      )}
      {page === 'Trip history' && (
        <>
          {d.personalHistory.error && <Type>{d.personalHistory.error}</Type>}
          {[...d.personalHistory.rows, ...d.rides].map((t, i) => (
            <Card key={i}>
              <Type>
                {readable(t.pickup)} → {readable(t.dropoff)}
              </Type>
              <Type kind="hint">
                {t.historical ? 'Historical' : 'Simulated'} · {t.status}
              </Type>
            </Card>
          ))}
          {!d.personalHistory.rows.length && !d.rides.length && (
            <Type>
              {d.personalHistory.loading
                ? 'Loading history…'
                : 'No trips recorded.'}
            </Type>
          )}
        </>
      )}
      {page === 'Appearance' && (
        <Segments
          items={['System', 'Light', 'Dark']}
          value={appearance}
          onChange={setAppearance}
        />
      )}
      {page === 'Notifications' && (
        <><View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Type>Native ride alerts</Type>
          <Switch value={d.settings.pushAlerts !== false} onValueChange={async pushAlerts => {
            await d.save({ pushAlerts });
            await AsyncStorage.setItem('driver:push-alerts', pushAlerts ? 'on' : 'off');
            if (pushAlerts) await registerPush(d.s).catch(error => d.M(error.message));
            else await unregisterPush(d.s).catch(error => d.M(error.message));
          }} />
        </View><View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Type>In-app award notices</Type>
          <Switch
            value={d.settings.notices !== false}
            onValueChange={(notices) => d.save({ notices })}
          />
        </View>
        <Type kind="hint">Ride requests use native notifications. Device sound and vibration follow your phone settings.</Type>
        <Row label="Test request sound" onPress={() => testRequestSound().catch(error => d.M(error.message))} /></>
      )}
      {page === 'Safety and support' && (
        <Row
          label="Contact support"
          onPress={() => url('mailto:support@rydealong.com')}
        />
      )}
      {page === 'Privacy policy' && (
        <Row
          label="Open privacy policy"
          onPress={() => url('https://anyryde.com/privacy')}
        />
      )}
      {page === 'Manage account' && (
        <>
          <Row label="Request account deletion" onPress={() => D(!del)} />
          {del && (
            <Button
              title="Confirm request by email"
              onPress={() =>
                url('mailto:privacy@rydealong.com?subject=Account%20deletion')
              }
            />
          )}
        </>
      )}
    </>
  );
}
