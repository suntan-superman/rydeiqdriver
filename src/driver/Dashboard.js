import React, { useState, useEffect } from 'react';
import {
  Linking,
  Platform,
  Alert,
  View,
  Text,
  Pressable,
  Switch,
  Modal,
  ScrollView,
  Image,
  useWindowDimensions,
} from 'react-native';
import * as Location from 'expo-location';
import { Button, Card, Type, prices, useColors } from './design';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Row, Segments, readable, ScreenTitle } from './Controls';
import RideMap from './RideMap';
import RideChat from './RideChat';
import { key } from './session';
import { startBackgroundLocation, stopBackgroundLocation } from './backgroundLocation';
const stages = {
  awarded: ['Proceed to pickup', 'en_route'],
  en_route: ['Arrived at pickup', 'arrived'],
  arrived: ['Confirm passenger picked up', 'in_progress'],
  in_progress: ['Complete ride', 'completed'],
};
const labels = {
  awarded: 'Ride awarded',
  en_route: 'Proceeding to pickup',
  arrived: 'At pickup',
  in_progress: 'Ride in progress',
};
export async function position() {
  if ((await Location.requestForegroundPermissionsAsync()).status !== 'granted')
    throw Error(
      'Location permission declined. Open device settings to enable location.',
    );
  const { coords } = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });
  return { latitude: coords.latitude, longitude: coords.longitude,
    ...(Number.isFinite(coords.heading) && coords.heading >= 0 ? { heading: coords.heading } : {}) };
}
export function Totals({ d, period = 'Today', details = false }) {
  if (d.issues.earnings)
    return <Type kind="error">Simulated earnings: {d.issues.earnings}</Type>;
  if (!d.s.local) return null;
  if (!d.earnings)
    return (
      <Type kind="hint">
        {d.s.local
          ? 'Loading settlement records…'
          : 'Pilot earnings unavailable.'}
      </Type>
    );
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  if (period === '7 days') since.setDate(since.getDate() - 6);
  if (period === 'Month') since.setDate(1);
  const rows = d.earnings.filter(
      (e) => e.settledAt?.toMillis() >= since.getTime(),
    ),
    sum = (k) => rows.reduce((a, x) => a + x[k], 0),
    full = rows.length > 0 && rows.every((e) => Number.isFinite(e.estimate?.energyCents) && Number.isFinite(e.estimate?.wearCents)),
    gross = rows.reduce(
      (a, e) => a + (e.grossCents ?? e.amountCents + e.deductionCents),
      0,
    ),
    expenses = full
      ? rows.reduce(
          (a, e) => a + e.estimate.energyCents + e.estimate.wearCents,
          0,
        )
      : null,
    activeSeconds =
      rows.length && rows.every((e) => Number.isFinite(e.activeSeconds))
        ? rows.reduce((a, e) => a + e.activeSeconds, 0)
        : null,
    mins = rows.reduce((a, e) => a + (e.estimate?.minutes || 0), 0);
  if (!details) {
    const payout = sum('amountCents'),
      net = expenses !== null ? payout - expenses : rows.length ? null : 0;
    const metrics = [
      ['Driver payout', prices(payout)],
      ['Estimated net', net === null ? '—' : prices(net)],
      ['Completed rides', String(rows.length)],
      [
        'Net / active hour',
        net !== null && activeSeconds > 0
          ? prices(Math.round((net * 3600) / activeSeconds))
          : '—',
      ],
    ];
    return (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
        {metrics.map(([label, value]) => (
          <View key={label} style={{ width: '50%' }}>
            <Type>{value}</Type>
            <Type kind="hint">{label}</Type>
          </View>
        ))}
      </View>
    );
  }
  const valid = (key) => rows.every((e) => Number.isFinite(e[key]));
  const payout = valid('amountCents') ? sum('amountCents') : null;
  const net =
    payout != null && (full || !rows.length) ? payout - (expenses || 0) : null;
  const cash = (value) =>
    Number.isFinite(value) ? prices(value) : 'Unavailable';
  const metrics = [
    ['Completed rides', rows.length],
    [
      'Driving mileage',
      rows.length && rows.every(e=>Number.isFinite(e.estimate?.miles))
        ? rows.reduce((v, e) => v + e.estimate.miles, 0).toFixed(1) + ' mi'
        : rows.length
          ? 'Unavailable'
          : '0 mi',
    ],
    ['Online time', 'Unavailable'],
    [
      'Net / active hour',
      cash(
        net !== null && activeSeconds > 0
          ? Math.round((net * 3600) / activeSeconds)
          : null,
      ),
    ],
  ];
  return (
    <>
      <Card>
        <Type kind="hint">{period} · simulated settlements</Type>
        <Row label="Driver payout" value={cash(payout)} />
        <Row label="Estimated net before taxes" value={cash(net)} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
          {metrics.map(([k, v]) => (
            <View key={k} style={{ width: '50%' }}>
              <Type>{v}</Type>
              <Type kind="hint">{k}</Type>
            </View>
          ))}
        </View>
      </Card>
      <Card>
        {[
          ['Gross fares', gross],
          [
            'Platform deductions',
            valid('deductionCents') ? sum('deductionCents') : null,
          ],
          ['Driver payout', payout],
          [
            'Fuel or energy',
            full
              ? rows.reduce((v, e) => v + e.estimate.energyCents, 0)
              : rows.length
                ? null
                : 0,
          ],
          [
            'Vehicle wear',
            rows.length && rows.every(e=>Number.isFinite(e.estimate?.wearCents))
              ? rows.reduce((v, e) => v + e.estimate.wearCents, 0)
              : rows.length
                ? null
                : 0,
          ],
          ['Estimated net', net],
        ].map(([k, v]) => (
          <Row key={k} label={k} value={cash(v)} />
        ))}
      </Card>
      {rows.map((e) => (
        <Settlement key={e.id} e={e} />
      ))}{' '}
    </>
  );
}
function Settlement({ e, historical }) {
  const [open, select] = useState(false);
  const time = historical ? e.time : e.settledAt?.toMillis();
  return (
    <Card>
      <Row
        label={time ? new Date(time).toLocaleString() : 'Undated settlement'}
        value={
          Number.isFinite(e.amountCents) ? prices(e.amountCents) : 'Unavailable'
        }
        onPress={() => select(!open)}
      />
      {open && (
        <>
          <Type kind="hint">
            {historical ? 'Historical settlement' : 'Simulated settlement'}
          </Type>
          <Row
            label="Gross fare"
            value={
              Number.isFinite(e.grossCents)
                ? prices(e.grossCents)
                : 'Unavailable'
            }
          />
          <Row
            label="Mileage"
            value={
              Number.isFinite(e.estimate?.miles)
                ? e.estimate.miles.toFixed(2) + ' mi'
                : 'Unavailable'
            }
          />
          <Row
            label="Energy"
            value={
              Number.isFinite(e.estimate?.energyCents)
                ? prices(e.estimate.energyCents)
                : 'Unavailable'
            }
          />
          <Row
            label="Wear"
            value={
              Number.isFinite(e.estimate?.wearCents)
                ? prices(e.estimate.wearCents)
                : 'Unavailable'
            }
          />
          {!!e.estimate && (
            <Type kind="hint">
              {e.estimate.efficiencySource} · {e.estimate.priceSource}
            </Type>
          )}
        </>
      )}
    </Card>
  );
}
export function Earnings({ data: d }) {
  const [progress,setProgress]=useState(null);
  const [stripeEarnings,setStripeEarnings]=useState(null);
  useEffect(()=>{let active=true;d.s.stripe({op:'driverEarnings'})
    .then(value=>active&&setStripeEarnings(value)).catch(()=>{});
    return ()=>{active=false;};
  },[d.s,d.settlements.rows.length]);
  useEffect(()=>{
    let current=true;
    if(d.application?.simulationEnabled)d.s.feeProgress().then(value=>current&&setProgress(value)).catch(()=>current&&setProgress(null));
    return ()=>{current=false;};
  },[d.s,d.application?.simulationEnabled,d.earnings]);
  const schedule=progress && (progress.schedule.services.standard||progress.schedule.defaultSchedule);
  const tiers=schedule?.tiers||[];
  const index=progress?tiers.reduce((i,t,j)=>progress.activity.rides>=t.rides || progress.activity.gross>=t.gross?j:i,-1):-1;
  const next=tiers[index+1];
  const [period, P] = useState('Today');
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  if (period === '7 days') since.setDate(since.getDate() - 6);
  if (period === 'Month') since.setDate(1);
  const history = d.settlements.rows.filter((e) => !e.time || e.time >= +since);
  return (
    <>
      <ScreenTitle>Earnings</ScreenTitle>
      <Card><Type kind="heading">Stripe test compensation</Type>
        <Type kind="hint">No real bank deposits. Balances are updated when an administrator reconciles Stripe.</Type>
        <Row label="Stripe account" value={stripeEarnings?.account?.status === 'ready'
          ? 'Ready for test payouts' : stripeEarnings?.account?.status === 'onboarding'
            ? 'Onboarding incomplete' : 'Not set up'} />
        <Row label="Earned compensation" value={prices(stripeEarnings?.earnedCents || 0)} />
        <Row label="Pending settlement" value={prices(stripeEarnings?.pendingCents || 0)} />
        <Row label="Available test balance" value={prices(stripeEarnings?.availableCents || 0)} />
        <Row label="Test payouts" value={String(stripeEarnings?.payouts?.length || 0)} />
      </Card>
      {index>=0 && <Card><Type>{tiers[index].name} · simulated fee tier</Type>
        <Type kind="hint">Last 30 days · {progress.activity.rides} rides · {prices(progress.activity.gross)} gross. Older rides roll off.</Type>
        {next && <Type kind="hint">Next tier at {next.rides} rides or {prices(next.gross)} gross.</Type>}
      </Card>}
      <Segments
        items={['Today', '7 days', 'Month']}
        value={period}
        onChange={P}
      />
      <Totals d={d} period={period} details />
      <Type kind="heading">Historical settlements</Type>
      {d.settlements.error ? (
        <Type>{d.settlements.error}</Type>
      ) : d.settlements.loading ? (
        <Type>Loading settlements…</Type>
      ) : history.length ? (
        history.map((e) => <Settlement key={e.id} e={e} historical />)
      ) : (
        <Type>No historical settlements for this period.</Type>
      )}
    </>
  );
}
export function Home({ data: d, navigate }) {
  const c = useColors(),
    { fontScale, width, height } = useWindowDimensions();
  const [point, P] = useState(null),
    [rider, setRider] = useState(null),
    [chatOpen, setChatOpen] = useState(false),
    [callBusy, setCallBusy] = useState(false),
    [confirm, C] = useState(false),
    [showTrip, setShowTrip] = useState(false);
  const [viewport, setViewport] = useState(0),
    [now, setNow] = useState(Date.now);
  const trip = d.active,
    online = d.profile?.online === true;
  useEffect(() => {
    if (!trip?.id || !d.s.participant) { setRider(null); return; }
    let alive = true;
    d.s.participant(trip.id).then(value => {if (alive) setRider(value);}).catch(() => {});
    return () => {alive = false;};
  }, [trip?.id]);
  useEffect(() => {
    if (d.presencePosition) P(d.presencePosition);
  }, [d.presencePosition]);
  const outstanding = d.application?.outstanding || [];
  const eligible =
    d.profile?.eligible === true &&
    !!d.profile?.vehicleId &&
    !outstanding.length;
  const problems = ['dispatch', 'trips', 'application', 'offers']
    .map((k) => d.issues[k])
    .filter(Boolean);
  const needsRefresh =
    problems.length > 0 || !!d.issues.earnings || !!d.message;
  const overflow =
    fontScale > 1.2 ||
    width < 320 ||
    (viewport > 0 && viewport < 420) ||
    needsRefresh ||
    !!d.pending ||
    outstanding.length > 1;
  const invitations = d.offers.filter((o) => o.expiresAt > now).length;
  useEffect(() => {
    const expiry = Math.min(
      ...d.offers.map((o) => o.expiresAt).filter((t) => t > now),
    );
    if (Number.isFinite(expiry)) {
      const timer = setTimeout(
        () => setNow(Date.now()),
        Math.max(0, expiry - Date.now() + 1),
      );
      return () => clearTimeout(timer);
    }
  }, [d.offers, now]);
  useEffect(() => {
    setShowTrip(false);
    C(false);
  }, [trip?.id]);
  async function locate(share) {
    try {
      const pos = await position();
      P(pos);
      if (share) await d.send('location', trip.id, pos);
    } catch (e) {
      d.M(e.message);
    }
  }
  const row = { flexDirection: 'row', alignItems: 'center', gap: 12 };
  const content = (
    <>
      <View
        style={
          overflow
            ? { height: Math.min(height * 0.35, width * 0.8) }
            : { flex: 1 }
        }
      >
        <RideMap point={point} pickup={trip?.pickupPoint} destination={trip?.dropoffPoint} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Center on my location"
          onPress={() => locate(false)}
          style={{
            position: 'absolute',
            bottom: 12,
            right: 12,
            padding: 12,
            borderRadius: 24,
            backgroundColor: c.card,
          }}
        >
          <Ionicons name="locate" color={c.accent} size={22} />
        </Pressable>
      </View>
      {trip && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowTrip(true)}
          style={{
            ...row,
            backgroundColor: c.accent,
            paddingHorizontal: 16,
            minHeight: 44,
          }}
        >
          <Text
            style={{ flex: 1, color: c.on, fontSize: 16, fontWeight: '700' }}
          >
            {labels[trip.status] || 'Active ride'}
          </Text>
          <Text style={{ color: c.on }}>View trip ›</Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => navigate('Requests')}
        style={{
          ...row,
          minHeight: 48,
          paddingHorizontal: 16,
          backgroundColor: invitations ? c.soft : c.card,
        }}
      >
        <Ionicons name="mail-outline" size={22} color={c.accent} />
        <View style={{ flex: 1 }}>
          <Type>
            {d.issues.offers
              ? 'Requests unavailable'
              : invitations
                ? invitations +
                  ' incoming ' +
                  (invitations === 1 ? 'request' : 'requests')
                : 'No incoming requests'}
          </Type>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Opens Earnings"
        onPress={() => navigate('Earnings')}
        style={{
          paddingHorizontal: 16,
          paddingVertical: 8,
          gap: 8,
          backgroundColor: c.bg,
        }}
      >
        <View style={row}>
          <Text
            style={{ flex: 1, color: c.ink, fontWeight: '600', fontSize: 16 }}
          >
            Today’s earnings
          </Text>
          <Type kind="hint">Simulated</Type>
          <Ionicons name="chevron-forward" size={16} color={c.muted} />
        </View>
        {d.s.local ? (
          <Totals d={d} />
        ) : (
          <Type kind="hint">Simulated earnings unavailable.</Type>
        )}
      </Pressable>
      {(problems.length > 0 ||
        d.message ||
        d.pending ||
        outstanding.length > 0 ||
        needsRefresh) && (
        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          {!!outstanding.length && (
            <Type kind="hint">Outstanding: {outstanding.join(', ')}</Type>
          )}
          {problems.map((v, i) => (
            <Type key={i} kind="error">
              {v}
            </Type>
          ))}
          {!!d.message && <Type kind="hint">{d.message}</Type>}
          {d.pending && !d.busy && (
            <Button title="Retry interrupted request" onPress={d.retry} />
          )}
          {needsRefresh && (
            <Button secondary title="Refresh records" onPress={d.refresh} />
          )}
        </View>
      )}
    </>
  );
  return (
    <View
      style={{ flex: 1, backgroundColor: c.bg }}
      onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
    >
      <View
        style={{
          ...row,
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingVertical: 8,
          backgroundColor: c.card,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.ink, fontWeight: '700', fontSize: 18 }}>
            {online ? 'Online' : 'Offline'}
          </Text>
          <Type kind="hint">
            {d.availabilityBusy
              ? 'Updating availability…'
              : online && trip
              ? 'Finish or cancel this ride before going offline'
              : !d.s.local
              ? 'Simulated dispatch disabled'
              : eligible
                ? '✓ Verified for dispatch'
                : 'Dispatch verification required'}
          </Type>
        </View>
        <Switch
          accessibilityLabel="Online availability"
          value={online}
          disabled={!d.s.local || (!online && !eligible) || d.busy || (online && !!trip)}
          onValueChange={async value => {
            if (!(await d.send('availability', key(), { online: value }))) return;
            if (!value) { await stopBackgroundLocation().catch(() => {}); return; }
            Alert.alert('Background location while online',
              'Allow AnyRyde to update your location while the app is minimized or the screen is locked. Going offline stops tracking.', [
                { text: 'Not now', style: 'cancel' },
                { text: 'Allow', onPress: () => startBackgroundLocation(!!trip?.id, true).catch(error => d.M(error.message)) },
              ]);
          }}
        />
      </View>
      {d.s.local&&<Pressable accessibilityRole="button" accessibilityLabel="Automatic bidding preferences"
        onPress={()=>navigate('Account',{page:'Automatic bidding'})}
        style={{...row,minHeight:44,paddingHorizontal:16,backgroundColor:c.card}}>
        <Ionicons name="flash-outline" size={18} color={c.accent}/>
        <Text style={{flex:1,color:c.ink,fontSize:14}}>
          Automatic bidding {d.autoBidPolicy?.enabled?'on':'paused'}
          {d.autoBidPolicy?.enabled?' · target $'+(d.autoBidPolicy.targetHourlyCents/100).toFixed(2)+'/hr':''}
        </Text>
        <Switch accessibilityLabel="Automatic bidding" value={d.autoBidPolicy?.enabled===true}
          disabled={!d.autoBidPolicy||d.autoBidBusy}
          onValueChange={enabled=>d.updateAutoBid({enabled})}/>
      </Pressable>}
      {overflow ? (
        <ScrollView style={{ flex: 1 }}>{content}</ScrollView>
      ) : (
        content
      )}
      {trip && (
        <Modal
          visible={showTrip}
          animationType="slide"
          onRequestClose={() => setShowTrip(false)}
        >
          <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
            <Button
              secondary
              title="Back to dashboard"
              onPress={() => setShowTrip(false)}
            />
            <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
              <Type kind="heading">{labels[trip.status]}</Type>
              <View style={{height:240,borderRadius:16,overflow:'hidden'}}>
                <RideMap point={point} pickup={trip.pickupPoint} destination={trip.dropoffPoint} />
              </View>
              <Card><View style={{flexDirection:'row',alignItems:'center',gap:12}}>
                {rider?.photo && <Image source={{uri:rider.photo}} accessibilityLabel="Rider photo"
                  style={{width:52,height:52,borderRadius:26}} />}
                <Type kind="heading">{rider?.name || 'Your passenger'}</Type>
              </View>
                {rider?.bookedForOther && <Type kind="hint">Booked by {rider.bookingName || 'another account holder'}</Type>}
                {!!rider?.instructions && <Type>Pickup instructions: {rider.instructions}</Type>}
                <Button secondary title="Message passenger" onPress={() => setChatOpen(true)} />
                <Button secondary title={callBusy?'Calling…':'Call passenger privately'} disabled={callBusy}
                  onPress={async()=>{setCallBusy(true);try{await d.s.callRide({rideId:trip.id});
                    d.M('Your phone will ring, then connect to the passenger.');}
                    catch(e){d.M(e.message);}finally{setCallBusy(false);}}} />
                {rider?.bookedForOther && <Button secondary title="Call booking holder privately" disabled={callBusy}
                  onPress={async()=>{setCallBusy(true);try{await d.s.callRide({rideId:trip.id,target:'booking'});
                    d.M('Your phone will ring, then connect to the booking holder.');}
                    catch(e){d.M(e.message);}finally{setCallBusy(false);}}} />}
              </Card>
              <RideChat visible={chatOpen} onClose={() => setChatOpen(false)}
                service={d.s} rideId={trip.id} uid={d.s.auth.currentUser?.uid} />
              {trip.location?.observedAt && (
                <Type kind="hint">
                  Location last shared at{' '}
                  {trip.location.observedAt.toDate().toLocaleTimeString()}
                </Type>
              )}
              {trip && (
                <Card>
                  <Type kind="heading">
                    {readable(trip.pickup)} → {readable(trip.dropoff)}
                  </Type>
                  <Type>
                    Agreed fare {prices(trip.acceptedBid.quote.totalCents)} ·
                    payout {prices(trip.acceptedBid.quote.payoutCents)}
                  </Type>
                  <Button
                    title={stages[trip.status][0]}
                    disabled={d.busy}
                    onPress={() => d.send(stages[trip.status][1], trip.id)}
                  />
                  <Button
                    secondary
                    title="Open navigation"
                    onPress={() => {
                      const dest = encodeURIComponent(
                        trip.status === 'in_progress'
                          ? trip.dropoff
                          : trip.pickup,
                      );
                      Linking.openURL(
                        Platform.OS === 'ios'
                          ? 'https://maps.apple.com/?daddr=' + dest
                          : 'https://www.google.com/maps/dir/?api=1&destination=' +
                              dest,
                      ).catch((e) => d.M(e.message));
                    }}
                  />
                  <Button
                    secondary
                    title="Share current location"
                    onPress={() => locate(true)}
                  />
                  <Button
                    secondary
                    title="Trip support"
                    onPress={() =>
                      Linking.openURL(
                        'mailto:support@rydealong.com?subject=' +
                          encodeURIComponent('Driver trip ' + trip.id),
                      ).catch((e) => d.M(e.message))
                    }
                  />
                  <Button
                    secondary
                    title="Emergency assistance · call 911"
                    onPress={() =>
                      Linking.openURL('tel:911').catch((e) => d.M(e.message))
                    }
                  />
                  <Button
                    secondary
                    title={confirm ? 'Keep trip' : 'Cancel awarded ride'}
                    onPress={() => C(!confirm)}
                  />
                  {confirm && (
                    <Button
                      title="Confirm cancellation"
                      onPress={() => d.send('cancel', trip.id)}
                    />
                  )}
                </Card>
              )}
              {!!d.message && <Type kind="hint">{d.message}</Type>}
              {d.pending && !d.busy && (
                <Button title="Retry interrupted request" onPress={d.retry} />
              )}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}
