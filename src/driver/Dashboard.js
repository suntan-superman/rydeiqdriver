import React, { useState, useEffect } from 'react';
import {
  Linking,
  Platform,
  View,
  Text,
  Pressable,
  Switch,
  Modal,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import * as Location from 'expo-location';
import { Button, Card, Type, prices, useColors } from './design';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import RideMap from './RideMap';
import { key } from './session';
const stages = {
  awarded: ['Proceed to pickup', 'en_route'],
  en_route: ['Arrived at pickup', 'arrived'],
  arrived: ['Passenger picked up', 'in_progress'],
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
  return { latitude: coords.latitude, longitude: coords.longitude };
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
    full = rows.length > 0 && rows.every((e) => e.estimate),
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
  return (
    <>
      <Card>
        <Type kind="heading">{period} · simulated earnings</Type>
        <Type kind="price">{prices(sum('amountCents'))} payout</Type>
        <Type>
          {rows.length} completed · gross {prices(gross)} · deduction{' '}
          {prices(sum('deductionCents'))}
        </Type>
        <Type>
          Estimated vehicle expenses ·{' '}
          {expenses !== null
            ? prices(expenses)
            : rows.length
              ? 'Unavailable'
              : '$0.00'}
        </Type>
        <Type>
          Estimated net before taxes ·{' '}
          {expenses !== null
            ? prices(sum('amountCents') - expenses)
            : rows.length
              ? 'Unavailable'
              : '$0.00'}
        </Type>
        {full && (
          <Type kind="hint">
            {rows.reduce((a, e) => a + e.estimate.miles, 0).toFixed(1)}{' '}
            estimated mi · {mins} estimated driving min ·{' '}
            {prices(Math.round(((sum('amountCents') - expenses) * 60) / mins))}
            /estimated driving hour
          </Type>
        )}
        {details && full && activeSeconds > 0 && (
          <Type kind="hint">
            {prices(
              Math.round(
                ((sum('amountCents') - expenses) * 3600) / activeSeconds,
              ),
            )}{' '}
            estimated net per measured active hour.
          </Type>
        )}
        <Type kind="hint">
          Online hours unavailable.{' '}
          {rows.length > 0 &&
          rows.every((e) => Number.isFinite(e.activeSeconds))
            ? 'Measured active trip time: ' +
              Math.round(rows.reduce((a, e) => a + e.activeSeconds, 0) / 60) +
              ' min.'
            : 'Measured active trip time unavailable.'}
        </Type>
      </Card>
      {details &&
        d.earnings
          .filter((e) => rows.includes(e) || !e.settledAt)
          .map((e) => (
            <Card key={e.id}>
              <Type kind="heading">
                {e.settledAt?.toDate().toLocaleDateString() ||
                  'Undated settlement'}
              </Type>
              <Type>
                Trip {e.id} · payout {prices(e.amountCents)}
              </Type>
              <Type kind="hint">
                {e.estimate
                  ? 'Energy ' +
                    prices(e.estimate.energyCents) +
                    ' · wear ' +
                    prices(e.estimate.wearCents)
                  : 'Historical expense estimate unavailable'}
              </Type>
            </Card>
          ))}
    </>
  );
}
export function Earnings({ data: d }) {
  const [period, P] = useState('Today');
  return (
    <>
      <Type kind="title">Earnings</Type>
      <Card>
        <Type kind="heading">Personal settlements</Type>
        {d.settlements.loading ? (
          <Type>Loading settlements…</Type>
        ) : d.settlements.error ? (
          <Type kind="error">Settlements: {d.settlements.error}</Type>
        ) : d.settlements.rows.length ? (
          d.settlements.rows.map((v) => (
            <Type key={v.id}>
              Trip {v.rideId} ·{' '}
              {v.amountCents == null
                ? 'Amount not recorded'
                : prices(v.amountCents)}{' '}
              {v.status}
            </Type>
          ))
        ) : (
          <Type>No historical settlements recorded.</Type>
        )}
      </Card>
      {['Today', '7 days', 'Month'].map((k) => (
        <Button
          key={k}
          secondary
          selected={k === period}
          title={k + (k === period ? ' ✓' : '')}
          onPress={() => P(k)}
        />
      ))}
      <Totals d={d} period={period} details />
    </>
  );
}
export function Home({ data: d, navigate }) {
  const c = useColors(),
    { fontScale, width, height } = useWindowDimensions();
  const [point, P] = useState(null),
    [confirm, C] = useState(false),
    [showTrip, setShowTrip] = useState(false);
  const [viewport, setViewport] = useState(0),
    [now, setNow] = useState(Date.now);
  const trip = d.active,
    online = d.profile?.online === true;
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
        <RideMap point={point || trip?.location} />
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
            {!d.s.local
              ? 'Simulated dispatch disabled'
              : eligible
                ? '✓ Verified for dispatch'
                : 'Dispatch verification required'}
          </Type>
        </View>
        <Switch
          accessibilityLabel="Online availability"
          value={online}
          disabled={!d.s.local || (!online && !eligible) || d.busy}
          onValueChange={(value) =>
            d.send('availability', key(), { online: value })
          }
        />
      </View>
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
              {trip.location?.observedAt && (
                <Type kind="hint">
                  Location last shared at{' '}
                  {trip.location.observedAt.toDate().toLocaleTimeString()}
                </Type>
              )}
              {trip && (
                <Card>
                  <Type kind="heading">
                    {trip.pickup} → {trip.dropoff}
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
                  <Type kind="hint">
                    Rider contact details are unavailable for this pilot trip.
                  </Type>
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
