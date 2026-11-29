import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Field, Type, prices } from './design';
import { key } from './session';
import {httpsCallable} from 'firebase/functions';
import {position} from './Dashboard';
export function RequestCard({ offer: o, data: d, now }) {
  const [fare, F] = useState(
      o.submittedCents != null ? (o.submittedCents / 100).toFixed(2) : '18.00',
    ),
    [open, show] = useState(false),
    [result, Q] = useState(null),
    [error, E] = useState('');
  const [miles, setMiles] = useState(''), [minutes, setMinutes] = useState('');
  const [routing, setRouting] = useState('idle');
  const hasRoute = o.approachSource === 'Google driving route';
  const functions = d.s.local?.fn;
  useEffect(() => {
    if (!open || hasRoute || !functions) return;
    let active = true;
    setRouting('loading');
    position().then(start => active && httpsCallable(functions,'anyRydeMaps')({op:'approach',rideId:o.id,start}))
      .then(() => { if (active) setRouting('ready'); })
      .catch(() => { if (active) setRouting('fallback'); });
    return () => { active=false; };
  }, [open,hasRoute,functions,o.id]);
  const needsApproach = !Number.isFinite(o.pickupMiles) || !Number.isFinite(o.pickupMinutes);
  const approach = useMemo(() => needsApproach && miles.trim() && minutes.trim() ?
    { miles: Number(miles), minutes: Number(minutes) } : null, [needsApproach, miles, minutes]);
  const cents = /^\d+(\.\d{1,2})?$/.test(fare)
    ? Math.round(Number(fare) * 100)
    : null;
  const overrides = useMemo(
    () =>
      Object.fromEntries(
        ['efficiency', 'price', 'wearCentsPerMile']
          .filter((k) => d.settings[k] != null && d.settings[k] !== '')
          .map((k) => [k, Number(d.settings[k])]),
      ),
    [d.settings],
  );
  const token = JSON.stringify([cents, overrides, approach, o.revision || 0, o.id]);
  const expired = now >= o.expiresAt;
  useEffect(() => {
    let alive = true;
    Q(null);
    E('');
    if (!open || expired || (functions && !hasRoute && routing !== 'fallback')) return;
    if (needsApproach && (!approach || !Number.isFinite(approach.miles) || !Number.isFinite(approach.minutes))) {
      E('Enter your estimated distance and time to the pickup area.');
      return;
    }
    if (!Number.isSafeInteger(cents) || cents < 100 || cents > 100000) {
      E('Enter a fare from $1.00 to $1,000.00 with up to two decimal places.');
      return;
    }
    const timer = setTimeout(
      () =>
        d.s.local
          .send({
            operation: 'quote',
            rideId: o.id,
            key: key(),
            cents,
            overrides,
            ...(approach ? { approach } : {}),
          })
          .then((v) => alive && Q({ ...v, token }))
          .catch((e) => alive && E(e.message)),
      250,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [token, open, expired, d.s.local, cents, o.id, overrides, needsApproach, approach, routing, hasRoute, functions]);
  const q = result?.token === token ? result.quote : null;
  return (
    <Card>
      <Type kind="heading">{o.pickupArea || 'Standard passenger request'}</Type>
      <Type>
        {needsApproach ? 'Pickup estimate needed' : o.pickupMiles + ' mi to pickup'} · {o.passengerMiles} passenger mi
      </Type>
      <Type kind="hint">
        {needsApproach ? '' : o.pickupMinutes + ' +'} {o.tripMinutes} min · {o.passengerCount || 1}{' '}
        passenger(s) · standard service
      </Type>
      <Type kind="hint">
        {o.approachSource || 'Estimated approach'} · expires{' '}
        {new Date(o.expiresAt).toLocaleTimeString()}
      </Type>
      {o.submittedCents != null && (
        <Type>Outstanding bid · {prices(o.submittedCents)}</Type>
      )}
      {!open ? (
        <Button
          disabled={expired}
          title={expired ? 'Request expired' : 'Review trip economics'}
          onPress={() => show(true)}
        />
      ) : (
        <>
          {!hasRoute && routing==='loading' && <Type>Calculating the driving route to pickup…</Type>}
          {routing==='fallback' && <Type kind="hint">Driving route unavailable. Using a fallback pickup estimate.</Type>}
          {needsApproach && (!functions || routing==='fallback') && <>
            <Field label="Miles to pickup area" value={miles} onChange={setMiles} keyboardType="decimal-pad" />
            <Field label="Minutes to pickup area" value={minutes} onChange={setMinutes} keyboardType="number-pad" />
          </>}
          <Field
            label="Your fare in dollars"
            value={fare}
            onChange={F}
            keyboardType="decimal-pad"
          />
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {[-100, 100].map((delta) => (
              <Button
                key={delta}
                secondary
                title={delta < 0 ? '− $1' : '+ $1'}
                disabled={
                  !Number.isSafeInteger(cents) ||
                  cents + delta < 100 ||
                  cents + delta > 100000
                }
                onPress={() => F(((cents + delta) / 100).toFixed(2))}
              />
            ))}
          </View>
          {error && <Type kind="error">{error}</Type>}
          {!q && !error && !expired && <Type>Updating estimate…</Type>}
          {q && (
            <>
              <Type kind="price">
                {prices(q.estimatedNetCents)} estimated net
              </Type>
              <Type>
                {prices(q.estimatedHourlyCents)} per estimated driving hour ·
                before taxes
              </Type>
              <Type>
                Gross {prices(q.driverFareCents)} · deduction{' '}
                {prices(q.deductionCents)} · payout {prices(q.payoutCents)}
              </Type>
              <Type>
                Energy {prices(q.energyCents)} + wear {prices(q.wearCents)} ={' '}
                {prices(q.energyCents + q.wearCents)} estimated expenses
              </Type>
              <Type kind="hint">
                Approach {prices(q.approachExpenseCents)} · passenger trip{' '}
                {prices(q.passengerExpenseCents)} · {q.miles} mi · {q.minutes}{' '}
                min
              </Type>
              <Type kind="hint">
                {q.efficiency} miles/{q.unit} ({q.efficiencySource}); {q.price}{' '}
                dollars/{q.unit} ({q.priceSource}).{' '}
                {q.priceAsOfMs
                  ? 'Price dated ' +
                    new Date(q.priceAsOfMs).toLocaleDateString()
                  : 'Price date unavailable'}
                . Excludes {q.excludes.toLowerCase()}. No labor valuation
                included.
              </Type>
              {q.estimatedNetCents < 0 && (
                <Type kind="error">
                  This payout is below estimated vehicle expenses.
                </Type>
              )}
              <Button
                disabled={expired || d.busy}
                title={
                  (o.submittedCents != null
                    ? 'Revise bid · '
                    : 'Submit bid · ') + prices(q.driverFareCents)
                }
                onPress={() =>
                  d.send('bid', o.id, {
                    cents,
                    expectedRevision: o.revision || 0,
                    confirmEstimate: result.estimateId,
                    overrides,
                    ...(approach ? { approach } : {}),
                  })
                }
              />
            </>
          )}
          {o.submittedCents != null && (
            <Button
              secondary
              title="Withdraw bid"
              onPress={() =>
                d.send('withdraw', o.id, { expectedRevision: o.revision || 0 })
              }
            />
          )}
          <Button
            secondary
            title="Decline request"
            onPress={() =>
              d.send('decline', o.id, { expectedRevision: o.revision || 0 })
            }
          />
        </>
      )}
    </Card>
  );
}
export function Requests({ data: d }) {
  const [now, T] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => T(Date.now()), 3000);
    return () => clearInterval(id);
  }, []);
  return (
    <>
      <Type kind="title">Requests</Type>
      <Type kind="hint">Review and price trips while parked.</Type>
        <Type kind="heading">Ride history</Type>
        {d.personalHistory.loading ? <Type>Loading history…</Type> : d.personalHistory.error ? <Type kind="error">History: {d.personalHistory.error}</Type> :
          d.personalHistory.rows.length ? d.personalHistory.rows.map(t=><Card key={t.id}><Type>{t.pickup || 'Pickup not recorded'} → {t.dropoff || 'Destination not recorded'}</Type><Type>{t.status}</Type></Card>) : <Type>No historical rides recorded.</Type>}
      {!d.active &&
        d.offers.map((o) => (
          <RequestCard key={o.id} offer={o} data={d} now={now} />
        ))}
      {(d.active || !d.offers.length) && (
        <Card>
          <Type>
            {d.active
              ? 'New bidding resumes after this trip.'
              : d.profile?.online
                ? 'Waiting for eligible standard requests.'
                : 'Go online to receive eligible requests.'}
          </Type>
        </Card>
      )}
      {d.history.length > 0 && <Type kind="heading">Bid activity</Type>}
      {[...d.history]
        .sort(
          (a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0),
        )
        .map((h) => (
          <Card key={h.id}>
            <Type>
              {['Submitted', 'Revised'].includes(h.state) && h.expiresAt <= now
                ? 'Expired'
                : h.state}
              {h.cents ? ' · ' + prices(h.cents) : ''}
            </Type>
            <Type kind="hint">Trip {h.id}</Type>
          </Card>
        ))}
    </>
  );
}
