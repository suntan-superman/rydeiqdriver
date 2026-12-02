import AsyncStorage from '@react-native-async-storage/async-storage';
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  // Firebase exposes this member through its React Native conditional export.
  // eslint-disable-next-line import/named
  getReactNativePersistence,
  connectAuthEmulator,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  getFunctions,
  connectFunctionsEmulator,
  httpsCallable,
} from 'firebase/functions';
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  query,
  where,
  onSnapshot,
  doc,
} from 'firebase/firestore';

const projectId = 'demo-anyryde-ar02';
let services;

// Quotes are read-only, so a stalled SDK call is raced by a direct request after 3 s.
async function hedgedSend(fn, auth, call, payload) {
  if (payload?.operation !== 'quote') return (await call(payload)).data;
  const began = Date.now();
  const sdk = httpsCallable(fn, 'standardRide', { timeout: 6000 })(payload).then((r) => r.data);
  const backup = new Promise((resolve, reject) => {
    setTimeout(async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const response = await fetch(fn._url('standardRide'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await auth.currentUser.getIdToken()) },
          body: JSON.stringify({ data: payload }),
          signal: controller.signal,
        }).finally(() => clearTimeout(timer));
        const body = await response.json().catch(() => null);
        if (!response.ok || body?.error)
          throw Object.assign(Error(body?.error?.message || 'Estimate failed.'),
            { code: 'functions/' + String(body?.error?.status || 'internal').toLowerCase().replace(/_/g, '-') });
        resolve(body.result ?? body.data);
      } catch (error) { reject(error); }
    }, 1500);
  });
  backup.catch(() => {});
  const transient = (e) => ['internal', 'unavailable', 'deadline-exceeded'].includes(String(e.code || '').split('/').pop());
  try {
    return await new Promise((resolve, reject) => {
      let failures = 0;
      const fail = (e) => { if (!transient(e) || ++failures === 2) reject(e); };
      sdk.then((v) => { console.log('[quote] sdk ' + (Date.now() - began) + 'ms'); resolve(v); }, fail);
      backup.then((v) => { console.log('[quote] direct ' + (Date.now() - began) + 'ms'); resolve(v); }, fail);
    });
  } catch (error) {
    console.warn('standardRide quote failed after ' + (Date.now() - began) + 'ms', error.code, error.message);
    if (!transient(error)) throw error;
    const reason = String(error.code || 'network').split('/').pop();
    throw Object.assign(Error('Fare estimate is taking too long. Check your connection and reopen the request. (' +
      reason + ', ' + Math.round((Date.now() - began) / 1000) + 's)'), { code: error.code });
  }
}
export function standardClient(host) {
  if (services) return services;
  let auth, db, fn;
  if (host) {
    const app =
      getApps().find((a) => a.name === projectId) ||
      initializeApp(
        { projectId, apiKey: 'demo-anyryde', appId: '1:1:web:demo' },
        projectId,
      );
    auth = getReactNativePersistence
      ? initializeAuth(app, {
          persistence: getReactNativePersistence(AsyncStorage),
        })
      : getAuth(app);
    db = getFirestore(app);
    fn = getFunctions(app);
    connectAuthEmulator(auth, 'http://' + host + ':19099', {
      disableWarnings: true,
    });
    connectFirestoreEmulator(db, host, 18280);
    connectFunctionsEmulator(fn, host, 15001);
  } else {
    auth = require('../services/firebase/config').auth;
    if (auth?.app.options.projectId !== 'ryde-9d4bf') throw Error('Configure AnyRyde Firebase client settings.');
    db = doc(getFirestore(auth.app), 'integrationTests/standard');
    fn = getFunctions(auth.app);
  }
  const call = httpsCallable(fn, 'standardRide');
  services = {
    auth,
    db,
    fn,
    login: (name) =>
      signInWithEmailAndPassword(
        auth,
        name + '@example.test',
        process.env.EXPO_PUBLIC_FIXTURE_PASSWORD || '',
      ),
    send: (payload) => hedgedSend(fn, auth, call, payload),
    watch: (role, uid, receive, error) => {
      const listen = (q, kind) =>
        onSnapshot(
          q,
          (s) =>
            receive(
              kind,
              s.docs.map((d) => ({ id: d.id, ...d.data() })),
            ),
          error,
        );
      const stop = [
        listen(
          query(
            collection(db, 'rideRequests'),
            where(role === 'rider' ? 'riderId' : 'driverId', '==', uid),
          ),
          'rides',
        ),
      ];
      if (role === 'driver')
        stop.push(
          listen(collection(db, 'driverDiscovery', uid, 'offers'), 'offers'),
        );
      return () => stop.forEach((f) => f());
    },
    defaultMethod: (uid, receive, error) =>
      onSnapshot(
        doc(db, 'paymentPreferences', uid),
        (s) => receive(s.data()?.defaultMethod || 'sim-default'),
        error,
      ),
    ledger: (role, id, receive, error) =>
      onSnapshot(
        doc(db, role === 'rider' ? 'payments' : 'earnings', id),
        (s) => receive(s.data()),
        error,
      ),
  };
  return services;
}
