import React, { useState } from 'react';
import { Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import { Button, Card, Type, prices } from './design';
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
  if (d.issues.earnings) return <Type kind="error">Simulated earnings: {d.issues.earnings}</Type>;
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
      <Card><Type kind="heading">Personal settlements</Type>
        {d.settlements.loading ? <Type>Loading settlements…</Type> : d.settlements.error ? <Type kind="error">Settlements: {d.settlements.error}</Type> :
          d.settlements.rows.length ? d.settlements.rows.map(v=><Type key={v.id}>Trip {v.rideId} · {v.amountCents==null?'Amount not recorded':prices(v.amountCents)} {v.status}</Type>) : <Type>No historical settlements recorded.</Type>}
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
export function Home({ data: d }) {
  const [point, P] = useState(null),
    [confirm, C] = useState(false);
  const trip = d.active,
    online = d.profile?.online === true,
    eligible = d.profile?.eligible === true && !!d.profile?.vehicleId;
  async function locate(share) {
    try {
      const pos = await position();
      P(pos);
      if (share) await d.send('location', trip.id, pos);
    } catch (e) {
      d.M(e.message);
    }
  }
  return (
    <>
      <Type kind="title">{trip ? labels[trip.status] : 'Driver home'}</Type>
      <RideMap
        point={
          point ||
          (trip?.location
            ? {
                latitude: trip.location.latitude,
                longitude: trip.location.longitude,
              }
            : null)
        }
      />
      {trip?.location?.observedAt && (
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
            Agreed fare {prices(trip.acceptedBid.quote.totalCents)} · payout{' '}
            {prices(trip.acceptedBid.quote.payoutCents)}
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
                trip.status === 'in_progress' ? trip.dropoff : trip.pickup,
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
      <Card>
        <Type kind="heading">{online ? 'Online' : 'Offline'}</Type>
        <Type>
          {!d.s.local ? 'Simulated dispatch is not enabled for this account.' : eligible
            ? 'Verified for standard dispatch'
            : 'Dispatch eligibility unverified'}
        </Type>
        {!!d.application?.outstanding?.length && <Type kind="hint">Outstanding: {d.application.outstanding.join(', ')}</Type>}
        <Type kind="hint">
          {d.offers.filter((o) => o.expiresAt > Date.now()).length} current
          invitations
        </Type>
        <Button
          disabled={!d.s.local || (!online && (!eligible || d.application?.outstanding?.length>0)) || d.busy}
          title={online ? 'Go offline' : 'Go online'}
          onPress={() => d.send('availability', key(), { online: !online })}
        />
        {!trip && (
          <Button secondary title="Locate me" onPress={() => locate(false)} />
        )}
      </Card>
      <Totals d={d} />
    </>
  );
}
