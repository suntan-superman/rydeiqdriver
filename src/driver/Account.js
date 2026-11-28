import {emulatorHost} from '../standard/emulatorHost';
import React, { useState } from 'react';
import { Linking, Platform, Image } from 'react-native';
import { signOut } from 'firebase/auth';
import { Button, Card, Field, Type } from './design';
export function Account({ data: d, appearance, setAppearance }) {
  const app = d.application,
    f = app?.fields || {},
    [eff, E] = useState(String(d.settings.efficiency ?? '')),
    [price, P] = useState(String(d.settings.price ?? '')),
    [wear, W] = useState(String(d.settings.wearCentsPerMile ?? '')),
    [del, D] = useState(false),
    [vehicle, editVehicle] = useState(null);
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
    await d.save(values);
    d.M('Expense preferences saved on this device.');
  }
  return (
    <>
      <Type kind="title">Account</Type>
      <Card>
        <Type kind="heading">{f.name || 'Driver profile'}</Type>
        <Type>{d.s.auth.currentUser?.email}</Type>
        <Type>
          Application ·{' '}
          {app?.status === 'submitted'
            ? 'Submitted · awaiting review'
            : app?.status || (d.issues.application?'Unavailable':'Loading')}
        </Type>
        {app?.profileLinkPending && <Type>A historical profile matches your email. Contact support to confirm its account link before editing.</Type>}
        {app?.reason && <Type>{app.reason}</Type>}
        {app?.status === 'draft' && (
          <Type kind="hint">
            Outstanding:{' '}
            {[
              'name',
              'phone',
              'license',
              'year',
              'make',
              'model',
              'licenseFile',
              'insurance',
              'registration',
              'terms',
            ]
              .filter((k) => !f[k])
              .join(', ') || 'Review and submit'}
          </Type>
        )}
        <Type kind="hint">
          Driver agreement · {f.terms || 'Awaiting acceptance'}
        </Type>
        <Button
          secondary
          title="Open driver application"
          onPress={() =>
            url(
              process.env.EXPO_PUBLIC_STANDARD_DEMO==='1'
                ? 'http://' +
                    emulatorHost(Platform.OS) +
                    ':3000/driver-onboarding'
                : 'https://anyryde.com/driver-onboarding',
            )
          }
        />
      </Card>
      <Card>
        <Type kind="heading">Vehicle and documents</Type>
        <Type>
          {[f.year, f.make, f.model, f.trim].filter(Boolean).join(' ') ||
            'Vehicle details unavailable'}
        </Type>
        <Type>
          {f.fuel || 'Fuel unspecified'} · {f.seats || 'Unknown'} declared
          passenger seats
        </Type>
        <Type>Verified vehicle · {d.profile?.vehicleId || app?.verifiedVehicle || 'Not verified'}</Type>
        <Type>
          Plate ·{' '}
          {d.profile?.publicLicensePlate || app?.declaredPlate || 'Unavailable'}
        </Type>
        <Type>Declared capabilities · {f.capabilities || 'None recorded'}</Type>
        <Type kind="hint">
          Insurance {f.insuranceExpiry || 'date unavailable'} · registration{' '}
          {f.registration ? 'on file' : 'not recorded'}. Changes to vehicle
          identity and documents require application review.
        </Type>
        {app?.vehiclePhotos?.map((uri, i) => (
          <Image
            key={i}
            accessibilityLabel={'Vehicle photograph ' + (i + 1)}
            source={{ uri }}
            style={{ width: '100%', height: 150, borderRadius: 12 }}
          />
        ))}
        {app?.documentTypes?.length > 0 && (
          <Type kind="hint">
            Existing documents: {app.documentTypes.join(', ')}
          </Type>
        )}
        {app?.pendingVehicle && (
          <Type kind="hint">
            Vehicle change awaiting review · {app.pendingVehicle.make}{' '}
            {app.pendingVehicle.model}
          </Type>
        )}
        {['approved', 'active'].includes(app?.status) && (
          <Button
            secondary
            title="Request vehicle change"
            onPress={() =>
              editVehicle({
                ...Object.fromEntries(
                  ['year', 'make', 'model', 'trim', 'fuel', 'seats'].map(
                    (k) => [k, String(f[k] || '')],
                  ),
                ),
                plate: d.profile?.publicLicensePlate || '',
                ...app.pendingVehicle,
              })
            }
          />
        )}
        {vehicle && (
          <>
            {Object.entries(vehicle).map(([k, v]) => (
              <Field
                key={k}
                label={'Vehicle ' + k}
                value={v}
                onChange={(val) => editVehicle({ ...vehicle, [k]: val })}
              />
            ))}
            <Button
              title="Send vehicle for review"
              onPress={async () => {
                try {
                  await d.s.vehicleChange(vehicle, app.vehicleRevision || 0);
                  editVehicle(null);
                  d.refresh();
                  d.M('Vehicle change submitted for review.');
                } catch (e) {
                  d.M(e.message);
                }
              }}
            />
          </>
        )}
      </Card>
      <Card>
        <Type kind="heading">Expense preferences</Type>
        <Type kind="hint">
          Leave blank for the trusted vehicle profile or simulation fallback.
          EPA reference: {d.profile?.epaEfficiency ?? 'unavailable'}.
        </Type>
        {[
          ['Efficiency (miles per gallon or kWh)', eff, E],
          ['Energy price (dollars per gallon or kWh)', price, P],
          ['Wear allowance (cents per mile)', wear, W],
        ].map(([label, v, fn]) => (
          <Field
            key={label}
            label={label}
            value={v}
            onChange={fn}
            keyboardType="decimal-pad"
          />
        ))}
        <Button
          title="Save expense preferences"
          onPress={() => save().catch((e) => d.M(e.message))}
        />
      </Card>
      <Card>
        <Type kind="heading">Reliability</Type>
        <Type>
          {d.rides.filter((r) => r.status === 'completed').length} recorded
          completed standard rides
        </Type>
        <Type>
          Verified score ·{' '}
          {d.reliability?.score ??
            d.profile?.verifiedReliabilityScore ??
            'Unavailable'}
        </Type>
        <Type kind="hint">
          Stored on-time arrival measure:{' '}
          {d.reliability?.ontime_arrival ?? 'unavailable'}. Awarded
          cancellations (all participants):{' '}
          {d.rides.filter((t) => t.status === 'cancelled').length}. Declines and
          unawarded withdrawals carry no penalty.
        </Type>
        <Button
          secondary
          title="Request a review"
          onPress={() =>
            url('mailto:support@rydealong.com?subject=Driver%20review')
          }
        />
      </Card>
      <Card>
        <Type kind="heading">Appearance</Type>
        {['System', 'Light', 'Dark'].map((v) => (
          <Button
            key={v}
            secondary
            title={v + (v === appearance ? ' ✓' : '')}
            onPress={() => setAppearance(v)}
          />
        ))}
        <Button
          secondary
          title={
            'In-app award notice · ' +
            (d.settings.notices === false ? 'off' : 'on')
          }
          onPress={() =>
            d
              .save({ notices: d.settings.notices === false })
              .catch((e) => d.M(e.message))
          }
        />
      </Card>
      {['terms', 'privacy'].map((v) => (
        <Button
          key={v}
          secondary
          title={v === 'terms' ? 'Driver terms' : 'Privacy policy'}
          onPress={() => url('https://anyryde.com/' + v)}
        />
      ))}
      <Button
        secondary
        title="Safety and support"
        onPress={() => url('mailto:support@rydealong.com')}
      />
      <Button
        secondary
        title="Request account deletion"
        onPress={() => D(!del)}
      />
      {del && (
        <Button
          title="Confirm request by email"
          onPress={() =>
            url(
              'mailto:privacy@rydealong.com?subject=Driver%20account%20deletion',
            )
          }
        />
      )}
      <Button
        title="Sign out"
        onPress={async () => {
          if (d.s.local && d.profile?.online) {
            await Promise.race([d.send('availability',Date.now().toString(),{online:false}).catch(()=>false),new Promise(resolve=>setTimeout(resolve,3000))]);
          }
          await signOut(d.s.auth);
        }}
      />
    </>
  );
}
