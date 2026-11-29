const admin = require('firebase-admin');
const { https } = require('firebase-functions');
const { createHash } = require('node:crypto');
const day = 86400000;
const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function json(url) {
  const r = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw Error('Data provider unavailable');
  return r.json();
}
const items = (data) => [].concat(data.menuItem || []);
async function epa(path, params = {}) {
  return json(
    'https://www.fueleconomy.gov/ws/rest/vehicle/' +
      path +
      '?' +
      new URLSearchParams(params),
  );
}
async function catalogue(year, make, model) {
  const models = items(await epa('menu/model', { year, make })).map(
    (v) => v.value,
  );
  const norm = (s) =>
    String(s)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const names = models.filter(
    (s) =>
      norm(s) === norm(model) ||
      s.toLowerCase().startsWith(model.toLowerCase() + ' '),
  );
  const opts = await Promise.all(
    names.map(async (name) =>
      items(await epa('menu/options', { year, make, model: name })).map(
        (v) => ({ id: String(v.value), label: name + ' · ' + v.text }),
      ),
    ),
  );
  return opts.flat();
}
async function configuration(id) {
  const v = await epa(encodeURIComponent(id));
  const electric = v.fuelType1 === 'Electricity';
  const efficiency = electric ? 100 / Number(v.combE) : Number(v.comb08);
  if (!Number.isFinite(efficiency) || efficiency <= 0)
    throw Error('EPA efficiency unavailable');
  const grade =
    {
      Diesel: 'diesel',
      'Regular Gasoline': 'regular',
      'Midgrade Gasoline': 'midgrade',
      'Premium Gasoline': 'premium',
      Electricity: 'electric',
    }[v.fuelType1] || 'other';
  return {
    id,
    efficiency,
    electric,
    grade,
    fuel: v.fuelType1,
    configuration: [
      v.year,
      v.make,
      v.model,
      v.trany,
      v.displ && v.displ + ' L',
      v.drive,
      v.fuelType1,
    ]
      .filter(Boolean)
      .join(' · '),
    source: 'EPA FuelEconomy.gov',
  };
}
async function refreshFuel(db = admin.firestore()) {
  const ref = db.doc('vehicleEconomicsCache/californiaFuel'),
    today = new Date().toISOString().slice(0, 10);
  const fetchNow = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (s.get('attemptDay') === today) return false;
    tx.set(ref, { attemptDay: today }, { merge: true });
    return true;
  });
  if (fetchNow) {
    const grades = {
      EPMR: 'regular',
      EPMM: 'midgrade',
      EPMP: 'premium',
      EPD2DXL0: 'diesel',
    };
    const params = new URLSearchParams({
      api_key: process.env.EIA_API_KEY || 'DEMO_KEY',
      frequency: 'weekly',
      'data[0]': 'value',
      'facets[duoarea][]': 'SCA',
      'sort[0][column]': 'period',
      'sort[0][direction]': 'desc',
      length: '32',
    });
    try {
      const data = await json(
        'https://api.eia.gov/v2/petroleum/pri/gnd/data/?' + params,
      );
      const prices = {};
      for (const r of data.response.data) {
        const grade = grades[r.product];
        if (
          grade &&
          !prices[grade] &&
          r.duoarea === 'SCA' &&
          r.process === 'PTE' &&
          r.units === '$/GAL' &&
          Number(r.value) > 0 &&
          r.series.endsWith('_SCA_DPG')
        )
          prices[grade] = {
            value: Number(r.value),
            observed: r.period,
            source: 'EIA California statewide weekly · ' + grade,
          };
      }
      if (!Object.keys(prices).length) throw Error('Fuel series unavailable');
      await ref.set({ prices, successDay: today }, { merge: true });
    } catch {
      console.warn(
        'California EIA refresh failed; retaining previous observations',
      );
    }
  }
  return (await ref.get()).get('prices') || {};
}
function automatic(vehicle, selection, prices) {
  const electric =
    selection?.electric ?? /electric|^ev$/i.test(vehicle.powertrain || '');
  const grade =
    selection?.grade ||
    (electric
      ? 'electric'
      : /diesel/i.test(vehicle.powertrain || '')
        ? 'diesel'
        : 'regular');
  const observation = prices[grade];
  const values = { ...vehicle, powertrain: electric ? 'electric' : grade };
  if (selection)
    Object.assign(values, {
      efficiency: selection.efficiency,
      efficiencySource: 'EPA ' + selection.id,
      epaId: selection.id,
    });
  if (observation)
    Object.assign(values, {
      price: observation.value,
      priceAsOfMs: Date.parse(observation.observed),
      priceSource: observation.source,
    });
  return values;
}
async function driverEconomics(workspace, uid, fields, selectedId) {
  const db = admin.firestore(),
    { year, make, model, trim, fuel } = fields;
  const signature = hash([
    year || '',
    make || '',
    model || '',
    trim || '',
    fuel || '',
  ]);
  const ref = workspace.db.doc('vehicleEconomics/' + uid),
    previous = (await ref.get()).data() || {};
  const schemaMatch = previous.signature === signature;
  let choice = schemaMatch ? previous.selection || null : null,
    options = [],
    issue = '';
  if (/^\d{4}$/.test(year) && make && model) {
    const cache = db.doc('vehicleEconomicsCache/' + hash([year, make, model])),
      saved = (await cache.get()).data();
    try {
      if (saved && Date.now() - saved.time < 30 * day) options = saved.options;
      else {
        options = await catalogue(year, make, model);
        await cache.set({ options, time: Date.now() });
      }
      const id =
        selectedId ||
        choice?.id ||
        (options.length === 1 ? options[0].id : null);
      if (id && !options.some((x) => x.id === id))
        throw new https.HttpsError(
          'invalid-argument',
          'Select a configuration for your registered vehicle.',
        );
      if (id && id !== choice?.id) choice = await configuration(id);
    } catch (e) {
      if (e instanceof https.HttpsError) throw e;
      issue = 'EPA lookup unavailable. Retry later.';
      options = saved?.options || [];
    }
  } else
    issue =
      'Registered vehicle year, make and model are needed for EPA lookup.';
  const profile=(await workspace.profileDb.doc('driverDiscovery/'+uid).get()).data()||{};
  const vehicleLabel=profile.publicVehicleLabel||'', vehicleId=profile.vehicleId||'';
  if(!schemaMatch || choice?.id!==previous.selection?.id || previous.vehicleLabel!==vehicleLabel || previous.vehicleId!==vehicleId){
    await workspace.db.runTransaction(async tx=>{
      const current=(await tx.get(ref)).data()||{};
      if(current.signature===signature && current.selection && !selectedId && current.selection.id!==choice?.id)choice=current.selection;
      tx.set(ref,{signature,selection:choice,vehicleLabel,vehicleId,fuel:fuel||''});
    });
  }
  const prices=(await db.doc('vehicleEconomicsCache/californiaFuel').get()).get('prices')||{};
  const v = automatic(
    { ...profile, powertrain: profile.powertrain || fuel || '' },
    choice,
    prices,
  );
  const stale = v.priceAsOfMs && Date.now() - v.priceAsOfMs > 7 * day;
  return {
    options,
    selection: choice,
    issue,
    efficiency: v.efficiency ?? (v.powertrain === 'electric' ? 3 : 25),
    efficiencySource:
      v.efficiencySource ||
      (v.efficiency ? 'Vehicle profile' : 'Simulation fallback'),
    price: v.price ?? (v.powertrain === 'electric' ? 0.3 : 3.45),
    priceSource:
      (v.priceSource ||
        (v.price != null ? 'Vehicle profile' : 'Simulation fallback')) +
      (stale ? ' · stale' : ''),
    observed: v.priceAsOfMs || null,
    wear: v.wearCentsPerMile ?? 20,
    unit: v.powertrain === 'electric' ? 'kWh' : 'gal',
  };
}
module.exports = {
  automatic,
  driverEconomics,
  refreshFuel,
  catalogue,
  configuration,
};
