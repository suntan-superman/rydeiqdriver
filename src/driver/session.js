import {emulatorHost} from '../standard/emulatorHost';
import { useEffect, useRef, useState } from 'react';
import { Platform, AppState } from 'react-native';
import { doc, collection, query, where, onSnapshot } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { standardClient } from '../standard/standardClient';
import { pendingStore } from '../standard/standardControls';
export const demo = process.env.EXPO_PUBLIC_STANDARD_DEMO === '1';
export const key = () =>
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
let singleton;
export function service() {
  if (singleton) return singleton;
  const local = demo
    ? standardClient(emulatorHost(Platform.OS))
    : standardClient();
  const auth = demo ? local.auth : require('../services/firebase/config').auth,
    workspace = httpsCallable(
      local?.fn || getFunctions(auth.app),
      'webWorkspace',
    );
  singleton = {
    auth,
    local,
    vehicleChange: async (fields, revision) =>
      (
        await workspace({
          role: 'driver',
          op: 'vehicleChange',
          fields,
          revision,
        })
      ).data,
    application: async () =>
      (await workspace({ role: 'driver', op: 'load' })).data,
  };
  return singleton;
}
export function useDriver(s, uid) {
  const [profile, P] = useState(null),
    [application, A] = useState(null),
    [reliability, setReliability] = useState(null),
    [offers, O] = useState([]),
    [rides, R] = useState([]),
    [history, H] = useState([]),
    [earnings, E] = useState(null),
    [message, M] = useState(''),
    [settings, S] = useState(null),
    [pending, U] = useState(null),
    [busy, B] = useState(false),
    [generation, G] = useState(0);
  const lock = useRef(false),
    pendingRef = useRef(null),
    appKey = 'ar05:' + uid,
    local = application?.simulationEnabled ? s.local : null;
  useEffect(() => {
    let alive = true;
    s.application()
      .then((v) => alive && A(v))
      .catch((e) => alive && M(e.message));
    return () => {
      alive = false;
    };
  }, [s, generation]);
  useEffect(() => {
    let alive = true;
    Promise.all([AsyncStorage.getItem(appKey), pendingStore.get(uid)])
      .then(([opts, payload]) => {
        if (alive) {
          pendingRef.current = JSON.parse(payload || 'null');
          U(pendingRef.current);
          S(JSON.parse(opts || '{}'));
        }
      })
      .catch((e) => M(e.message));
    return () => {
      alive = false;
    };
  }, [uid, appKey]);
  useEffect(() => {
    const l = AppState.addEventListener('change', (v) => {
      if (v === 'active') G((n) => n + 1);
    });
    return () => l.remove();
  }, []);
  useEffect(() => {
    if (!local) return;
    const db = local.db,
      fail = (e) => M(e.message + ' Reconnect and refresh.');
    const listen = (q, cb) =>
      onSnapshot(
        q,
        (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        fail,
      );
    const subs = [
      onSnapshot(
        doc(db, 'driver_reliability_scores', uid),
        (snap) => setReliability(snap.data() || {}),
        fail,
      ),
      onSnapshot(
        doc(db, 'driverDiscovery', uid),
        (snap) => P(snap.data() || {}),
        fail,
      ),
      listen(
        query(collection(db, 'rideRequests'), where('driverId', '==', uid)),
        R,
      ),
      listen(collection(db, 'driverDiscovery', uid, 'bidHistory'), H),
      listen(
        query(collection(db, 'earnings'), where('driverId', '==', uid)),
        E,
      ),
    ];
    return () => subs.forEach((stop) => stop());
  }, [local, uid, generation]);
  useEffect(() => {
    O([]);
    if (local && profile?.online && profile?.eligible)
      return onSnapshot(
        collection(local.db, 'driverDiscovery', uid, 'offers'),
        (v) => O(v.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (e) => M(e.message),
      );
  }, [uid, local, profile?.online, profile?.eligible, generation]);
  async function save(values) {
    const next = { ...settings, ...values };
    await AsyncStorage.setItem(appKey, JSON.stringify(next));
    S(next);
  }
  async function send(operation, rideId, extra = {}, retry = false) {
    if (!local || !settings || lock.current) return false;
    if (pendingRef.current && !retry) {
      M('Retry your interrupted request first.');
      return false;
    }
    const payload = retry
      ? pendingRef.current
      : { operation, rideId, key: key(), ...extra };
    if (!payload) return false;
    lock.current = true;
    B(true);
    M('');
    try {
      pendingRef.current = payload;
      U(payload);
      await pendingStore.set(uid, JSON.stringify(payload));
      await local.send(payload);
      await pendingStore.remove(uid);
      pendingRef.current = null;
      U(null);
      return true;
    } catch (e) {
      if (
        [
          'permission-denied',
          'failed-precondition',
          'invalid-argument',
          'not-found',
          'already-exists',
          'unauthenticated',
        ].some((x) => e.code === 'functions/' + x)
      ) {
        await pendingStore.remove(uid);
        pendingRef.current = null;
        U(null);
      }
      M(
        e.message +
          (pendingRef.current ? ' Reconnect and retry the same request.' : ''),
      );
      return false;
    } finally {
      lock.current = false;
      B(false);
    }
  }
  const active = rides.find(
    (t) => !['completed', 'cancelled', 'expired'].includes(t.status),
  );
  return {
    uid,
    s: { ...s, local },
    profile,
    application,
    reliability,
    offers,
    rides,
    history,
    earnings,
    active,
    settings: settings || {},
    loaded: settings !== null,
    message,
    M,
    save,
    send,
    busy,
    pending,
    retry: () => send(null, null, {}, true),
    refresh: () => G((n) => n + 1),
  };
}
