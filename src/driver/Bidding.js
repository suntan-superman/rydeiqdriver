import React, { useEffect, useMemo, useRef, useState } from 'react';
import { bucketMiles, createQuoteStore, quoteKey } from './quoteStore';
import {
  View,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Row, Segments, readable, ScreenTitle } from './Controls';
import { Button, Card, Field, Type, prices, useColors } from './design';
import { key } from './session';
import { httpsCallable } from 'firebase/functions';
import * as Location from 'expo-location';
import { position } from './Dashboard';
import {PublicReputation} from './Reputation';

const quotes = createQuoteStore();
const debugLines = [];
const timeline = [];
const requested = new Set();

async function pickupPosition() {
  const permission = await Location.getForegroundPermissionsAsync();
  if (permission.status === 'granted') {
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 300000, requiredAccuracy: 200 });
    if (recent) return { latitude: recent.coords.latitude, longitude: recent.coords.longitude };
  }
  let timer;
  try {
    return await Promise.race([
      position(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Location timed out')), 6000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export function RequestCard({ offer: o, data: d, now, focus, onFocused }) {
  const [fare, F] = useState(
      o.submittedCents != null ? (o.submittedCents / 100).toFixed(2) :
        Number.isSafeInteger(o.proposedFareCents) ? (o.proposedFareCents / 100).toFixed(2) : '18.00',
    ),
    [open, show] = useState(false),
    [details, expand] = useState(false),
    [result, Q] = useState(null),
    [error, E] = useState('');
  const [miles, setMiles] = useState(''),
    [minutes, setMinutes] = useState('');
  const [routing, setRouting] = useState('idle');
  const [routeAttempt, retryRoute] = useState(0);
  const hasRoute = !!o.scheduledPickupAtMs || o.approachSource === 'Google driving route';
  const functions = d.s.local?.fn;
  useEffect(() => {
    if (!open || hasRoute || !functions) return;
    let active = true;
    setRouting('loading');
    pickupPosition()
      .then(
        (start) =>
          active &&
          httpsCallable(
            functions,
            'anyRydeMaps',
          )({ op: 'approach', rideId: o.id, start }),
      )
      .then(() => {
        if (active) setRouting('ready');
      })
      .catch(() => {
        if (active) setRouting('fallback');
      });
    return () => {
      active = false;
    };
  }, [open, hasRoute, functions, o.id, routeAttempt]);
  const needsApproach = !o.scheduledPickupAtMs &&
    (o.approachSource === 'Driver profile fallback' || !Number.isFinite(o.pickupMiles) || !Number.isFinite(o.pickupMinutes));
  const approach = useMemo(
    () =>
      needsApproach && miles.trim() && minutes.trim()
        ? { miles: Number(miles), minutes: Number(minutes) }
        : null,
    [needsApproach, miles, minutes],
  );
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
  const expired = now >= o.expiresAt;
  // Pickup distance only counts once: later route/GPS changes matter only if they move by more than 0.5 mi.
  const baseline = useRef({ miles: null, epoch: 0 });
  const miles0 = bucketMiles(o.pickupMiles);
  if (miles0 != null) {
    if (baseline.current.miles == null) baseline.current.miles = miles0;
    else if (Math.abs(miles0 - baseline.current.miles) > 0.5) {
      baseline.current = { miles: miles0, epoch: baseline.current.epoch + 1 };
    }
  }
  const [forced, setForced] = useState(0);
  const parts = {
    offerId: o.id, cents, overrides, approach,
    vehicle: d.profile?.vehicleId || '', route: baseline.current.epoch, forced,
  };
  const qk = quoteKey(parts);
  const previousParts = useRef(null);
  if (previousParts.current && previousParts.current.key !== qk) {
    const changed = Object.keys(parts).filter((n) => JSON.stringify(parts[n]) !== JSON.stringify(previousParts.current.parts[n]));
    const line = new Date().toISOString().slice(14, 23) + ' key changed: ' + changed.join(',');
    console.log('[quote] ' + line);
    debugLines.unshift(line);
    debugLines.length = Math.min(debugLines.length, 5);
  }
  previousParts.current = { key: qk, parts };
  const t0 = useRef(Date.now());
  const mark = (name) => {
    const line = name + ' +' + (Date.now() - t0.current) + 'ms';
    console.log('[quote] ' + o.id + ' ' + line);
    timeline.push(line);
    if (timeline.length > 8) timeline.shift();
  };
  const routeMarked = useRef(false);
  if (hasRoute && !routeMarked.current) { routeMarked.current = true; mark('route ready'); }
  const sendQuote = d.s.local?.send;
  const latest = useRef({});
  latest.current = { cents, overrides, approach, sendQuote, id: o.id };
  const lastCents = useRef(cents);
  useEffect(() => { if (focus && !expired) { show(true); onFocused?.(); } }, [focus, expired, onFocused]);
  const ready = !expired && (open || !needsApproach);
  const invalid = needsApproach && approach && (!Number.isFinite(approach.miles) || !Number.isFinite(approach.minutes))
    ? 'Enter your estimated distance and time to the pickup area.'
    : !Number.isSafeInteger(cents) || cents < 100 || cents > 100000
      ? 'Enter a fare from $1.00 to $1,000.00 with up to two decimal places.'
      : '';
  // Runs only when the deterministic key changes; the shown estimate is never cleared while refreshing.
  useEffect(() => {
    if (!ready) return;
    if (invalid) { E(invalid); return; }
    E('');
    const hit = quotes.peek(qk);
    if (hit) { Q({ ...hit.value, key: qk, offerId: o.id }); return; }
    // Hard block: a key is requested at most once (cleared only if that request failed).
    if (requested.has(qk)) {
      console.log('[quote] BLOCKED duplicate key ' + o.id, new Error('duplicate').stack);
      let attached = true;
      quotes.load(qk, () => Promise.reject(Error('blocked'))).then((v) => { if (attached) Q({ ...v, key: qk, offerId: o.id }); }).catch(() => {});
      return () => { attached = false; };
    }
    requested.add(qk);
    let alive = true;
    let started = false;
    const typed = lastCents.current !== latest.current.cents;
    lastCents.current = latest.current.cents;
    const began = Date.now();
    const timer = setTimeout(() => {
      const args = latest.current;
      mark('request sent');
      started = true;
      quotes.load(qk, () => args.sendQuote({
        operation: 'quote', economicsVersion: 2, rideId: args.id, key: key(), cents: args.cents,
        overrides: args.overrides, ...(args.approach ? { approach: args.approach } : {}),
      })).then((v) => {
        mark('response (' + (Date.now() - began) + 'ms round trip)');
        if (alive) { E(''); Q({ ...v, key: qk, offerId: args.id }); }
      }).catch((e) => { requested.delete(qk); if (alive) E(
        ['deadline-exceeded', 'internal', 'unavailable'].includes(String(e.code || '').split('/').pop()) && !/\(/.test(e.message)
          ? 'Fare estimate is taking too long. Reopen this request to retry.'
          : e.message,
      ); });
    }, typed ? 700 : 0);
    const giveUp = setTimeout(() => alive && E('Estimate timed out. Use Recalculate to retry.'), 15000);
    return () => { alive = false; if (!started) requested.delete(qk); clearTimeout(timer); clearTimeout(giveUp); };
  }, [qk, ready, invalid, o.id]);
  const q = result?.offerId === o.id ? result.quote : null;
  const current = result?.key === qk;
  const c = useColors();
  const pickup = readable(o.pickupArea, 'Pickup area unavailable'),
    destination = readable(o.destinationArea, 'Destination area unavailable');
  const route = o.scheduledPickupAtMs ? 'Future pickup approach unknown · costs provisional' : needsApproach
    ? 'Pickup estimate unavailable'
    : o.pickupMeters === 0 && o.pickupMinutes === 0
      ? 'Already at pickup · Google route'
      : (o.pickupMiles === 0 && o.pickupMeters !== 0
          ? '<0.01'
          : o.pickupMiles) +
        ' mi / ' +
        o.pickupMinutes +
        ' min to pickup';
  const submit = async () => {
    if (
      q && current &&
      (await d.send('bid', o.id, {
        cents,
        expectedRevision: o.revision || 0,
        confirmEstimate: result.estimateId, economicsVersion:2,
        overrides,
        ...(approach ? { approach } : {}),
      }))
    )
      show(false);
  };
  return (
    <Card>
      {o.scheduledPickupAtMs && <Type kind="hint">Scheduled · {new Intl.DateTimeFormat('en-US',
        {timeZone:o.timeZone||'America/Los_Angeles',dateStyle:'medium',timeStyle:'short'}).format(o.scheduledPickupAtMs)} Pacific</Type>}
      <Type kind="heading">{pickup}</Type>
      <PublicReputation service={d.s} rideId={o.id} subjectRole="rider" subjectId={o.riderId}/>
      {Number.isSafeInteger(o.proposedFareCents) && <Type kind="hint">Passenger suggests {prices(o.proposedFareCents)} total · you set your own fare</Type>}
      {o.source === 'automatic' && <Type kind="hint">Automatic offer · review or withdraw anytime</Type>}
      {o.bookedForOther && <Type kind="hint">Booked for another passenger</Type>}
      <Type>{destination}</Type>
      <Type kind="hint">
        {route} · {o.passengerMiles} mi / {o.tripMinutes} min trip
      </Type>
      <Type kind="hint">
        {o.passengerCount || 1} passenger(s) · Standard · expires{' '}
        {new Date(o.expiresAt).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        })}
      </Type>
      <Type kind="hint">
        Operating cost ·{' '}
        {q
          ? (o.scheduledPickupAtMs && q.passengerExpenseCents!=null ? prices(q.passengerExpenseCents)+' passenger trip only; approach excluded' :
            q.energyCents==null ? (q.efficiency==null ? 'Select your vehicle in Account for fuel cost' : 'Partial estimate') : prices(q.energyCents + q.wearCents))
          : o.costEstimate
            ? (o.scheduledPickupAtMs && o.costEstimate.passengerExpenseCents!=null ? prices(o.costEstimate.passengerExpenseCents)+' passenger trip only; approach excluded' :
              o.costEstimate.energyCents==null ? 'Partial estimate' : prices(o.costEstimate.energyCents + o.costEstimate.wearCents))
            : error
              ? 'Estimate unavailable · tap Review and bid'
              : needsApproach
                ? 'Requires pickup estimate'
                : 'Calculating…'}
      </Type>
      <Row
        label={
          o.submittedCents != null
            ? 'Review bid · ' + prices(o.submittedCents)
            : 'Review and bid'
        }
        onPress={() => show(true)}
      />
      <Modal
        visible={open}
        animationType="slide"
        onRequestClose={() => show(false)}
      >
        <SafeAreaProvider>
          <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
            <KeyboardAvoidingView
              style={{ flex: 1, paddingHorizontal: 16 }}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <Row
                label="Back to requests"
                icon="arrow-back"
                onPress={() => show(false)}
              />
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
              >
                <Type kind="heading">{pickup}</Type>
                {Number.isSafeInteger(o.proposedFareCents) && <>
                  <Type>Passenger-proposed fare · {prices(o.proposedFareCents)} total</Type>
                  <Button secondary title={'Match ' + prices(o.proposedFareCents)}
                    onPress={() => F((o.proposedFareCents / 100).toFixed(2))} />
                  <Type kind="hint">You may match, change your fare, or decline. The passenger still chooses the driver.</Type>
                </>}
                {o.scheduledPickupAtMs && <Type kind="hint">Pickup · {new Intl.DateTimeFormat('en-US',
                  {timeZone:o.timeZone||'America/Los_Angeles',dateStyle:'medium',timeStyle:'short'}).format(o.scheduledPickupAtMs)} Pacific · approach costs provisional</Type>}
                {o.bookedForOther && <Type kind="hint">Booked for another passenger</Type>}
                <Type>{destination}</Type>
                <Type kind="hint">
                  {route} · {o.passengerMiles} mi · {o.tripMinutes} min passenger trip
                </Type>
                {!hasRoute && routing === 'loading' && (
                  <Type>Calculating pickup route…</Type>
                )}
                {routing === 'fallback' && (
                  <>
                    <Type kind="hint">
                      Pickup routing did not complete. The estimate below excludes the drive to pickup until you enter it manually.
                    </Type>
                    <Button secondary title="Retry automatic pickup route" onPress={() => retryRoute(n => n + 1)} />
                  </>
                )}
                {needsApproach && (!functions || routing === 'fallback') && (
                  <>
                    <Field
                      label="Estimated miles to pickup"
                      value={miles}
                      onChange={setMiles}
                      keyboardType="decimal-pad"
                    />
                    <Field
                      label="Estimated minutes to pickup"
                      value={minutes}
                      onChange={setMinutes}
                      keyboardType="number-pad"
                    />
                  </>
                )}
                <View
                  style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}
                >
                  <Button
                    secondary
                    title="−"
                    disabled={!cents || cents < 200}
                    onPress={() => F(((cents - 100) / 100).toFixed(2))}
                  />
                  <View style={{ flex: 1 }}>
                    <Field
                      label="Your fare ($)"
                      value={fare}
                      onChange={F}
                      keyboardType="decimal-pad"
                    />
                  </View>
                  <Button
                    secondary
                    title="+"
                    disabled={!cents || cents > 99900}
                    onPress={() => F(((cents + 100) / 100).toFixed(2))}
                  />
                </View>
                {!!error && <Type kind="error">{error}</Type>}
                {!q && !error && <Type kind="hint">Calculating fare and vehicle costs…</Type>}
                {q && (
                  <>
                    <Row
                      label="Estimated driving"
                      value={q.miles==null ? 'Approach unknown' : q.miles.toFixed(2) + ' mi · ' + q.minutes + ' min'}
                    />
                    <Row label="AnyRyde fee" value={prices(q.deductionCents)} />
                    {q.fee && <Type kind="hint">{q.fee.tier} · {q.fee.bps / 100}% nominal · {q.fee.effectiveBps / 100}% effective{q.fee.floorApplied ? ' · minimum fee applied' : ''}</Type>}
                    {q.estimatedNetCents < 0 && <Type kind="error">Estimated expenses exceed your payout.</Type>}
                    <Row label="Driver payout" value={prices(q.payoutCents)} />
                    <Row
                      label="Vehicle expenses"
                      value={(q.energyCents==null ? (q.efficiency==null ? 'Select vehicle in Account' : 'Partial estimate') : prices(q.energyCents + q.wearCents))}
                    />
                    <Row
                      label="Estimated net before taxes"
                      value={prices(q.estimatedNetCents)}
                    />
                    <Row
                      label="Net / estimated driving hour"
                      value={prices(q.estimatedHourlyCents)}
                    />
                    <Row
                      label="Expense details and sources"
                      onPress={() => expand(!details)}
                    />
                    {details && (
                      <>
                        <Row label="Energy" value={prices(q.energyCents)} />
                        <Row label="Wear" value={prices(q.wearCents)} />
                        {timeline.length > 0 && <Type kind="hint">Timeline: {timeline.join(' | ')}</Type>}
                        {debugLines.length > 0 && <Type kind="hint">Recalculated: {debugLines.join(' | ')}</Type>}
                        <Row label="Recalculate" onPress={() => setForced((n) => n + 1)} />
                        <Type kind="hint">
                          {q.efficiency?.toFixed(2) ?? 'Unavailable'} mi/{q.unit} ·{' '}
                          {q.efficiencySource}.{' '}
                          {q.price==null?'Unavailable':prices(Math.round(q.price * 100))}/{q.unit} ·{' '}
                          {q.fuelGrade} · {q.priceSource}{' '}
                          {q.priceAsOfMs
                            ? new Date(q.priceAsOfMs).toISOString().slice(0, 10)
                            : ''}
                          .
                        </Type>
                        <Type kind="hint">
                          {q.approachSource}. Hourly estimate excludes idle time. Excludes {q.excludes.toLowerCase()}.
                        </Type>
                      </>
                    )}
                  </>
                )}
                {o.submittedCents != null && (
                  <Row
                    label={d.busy && d.pending?.operation === 'withdraw' && d.pending?.rideId === o.id ? 'Withdrawing bid…' : 'Withdraw bid'}
                    onPress={async () => {
                      if (
                        !d.busy &&
                        (await d.send('withdraw', o.id, {
                          expectedRevision: o.revision || 0,
                        }))
                      )
                        show(false);
                    }}
                  />
                )}
                <Row
                  label={d.busy && d.pending?.operation === 'decline' && d.pending?.rideId === o.id ? 'Declining request…' : 'Decline request'}
                  onPress={async () => {
                    if (
                      !d.busy &&
                      (await d.send('decline', o.id, {
                        expectedRevision: o.revision || 0,
                      }))
                    )
                      show(false);
                  }}
                />
                {!!d.message && <Type kind="hint">{d.message}</Type>}
                {d.pending && !d.busy && (
                  <Button secondary title="Retry interrupted action" onPress={async () => {
                    const operation = d.pending.operation;
                    if (await d.retry() && operation === 'decline') show(false);
                  }} />
                )}
              </ScrollView>
              <Button
                disabled={!q || !current || expired || d.busy}
                title={
                  (d.busy && d.pending?.rideId === o.id && d.pending?.operation === 'bid'
                    ? 'Submitting bid…'
                    : o.submittedCents != null ? 'Revise bid' : 'Submit bid') +
                  (q ? ' · ' + prices(cents) : '')
                }
                onPress={submit}
              />
            </KeyboardAvoidingView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </Card>
  );
}
export function Requests({ data: d, focusRideId, onFocused }) {
  const [now, T] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => T(Date.now()), 3000);
    return () => clearInterval(id);
  }, []);
  const [tab, setTab] = useState('Available');
  const offers = d.offers.filter(
    (o) =>
      o.expiresAt > now &&
      (tab === 'Available'
        ? o.submittedCents == null
        : o.submittedCents != null),
  );
  return (
    <>
      <ScreenTitle>Requests</ScreenTitle>
      <Segments
        items={['Available', 'My Bids']}
        value={tab}
        onChange={setTab}
      />
      {!d.active &&
        offers.map((o) => (
          <RequestCard key={o.id} offer={o} data={d} now={now} focus={focusRideId === o.id} onFocused={onFocused} />
        ))}
      {(d.active || !offers.length) && (
        <Type>
          {d.active
            ? 'New bidding resumes after this trip.'
            : tab === 'My Bids'
              ? 'No outstanding bids.'
              : d.profile?.online
                ? 'Waiting for eligible requests.'
                : 'Go online to receive requests.'}
        </Type>
      )}
      {tab === 'My Bids' &&
        [...d.history]
          .filter((h) => !offers.some((o) => o.id === h.id))
          .sort(
            (a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0),
          )
          .map((h) => (
            <Row
              key={h.id}
              label={
                ['Submitted', 'Revised'].includes(h.state) && h.expiresAt <= now
                  ? 'Expired'
                  : h.state
              }
              value={h.cents ? prices(h.cents) : null}
            />
          ))}
    </>
  );
}
