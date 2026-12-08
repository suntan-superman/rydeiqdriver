import {ownWorkspace,usePersonalRecords} from './personal';
import {emulatorHost} from '../standard/emulatorHost';
import { useEffect, useRef, useState } from 'react';
import { Platform, AppState } from 'react-native';
import * as Location from 'expo-location';
import { doc, collection, query, where, onSnapshot } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { standardClient } from '../standard/standardClient';
import { pendingStore } from '../standard/standardControls';
import { startBackgroundLocation, stopBackgroundLocation } from './backgroundLocation';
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
  const account = ownWorkspace(workspace,auth,'driver');
  singleton = {
    auth,local,
    presence: coordinates => workspace({op:'driverPresence',...coordinates}).then(result=>result.data),
    notification: payload => workspace({op:'notificationToken',...payload}).then(result=>result.data),
    participant: rideId => workspace({op:'rideParticipant',role:'driver',rideId}).then(result=>result.data),
    reputation: payload => workspace(payload).then(result=>result.data),
    message: payload => workspace({op:'rideMessageSend',...payload}).then(result=>result.data),
    callRide: payload => httpsCallable(local.fn,'rideVoice')(payload).then(result=>result.data),
    stripe: payload => httpsCallable(local.fn,'stripeTest')(payload).then(result=>result.data),
    automaticBidding: payload => httpsCallable(local.fn,'automaticBidding')(payload).then(result=>result.data),
    communication: payload => httpsCallable(local.fn,'adminCommunications')(payload).then(result=>result.data),
    feeProgress: () => account({op:"driverFeeProgress"}),
    vehicleChange: (fields, revision) => account({op:'vehicleChange', fields, revision}),
    economics: epaId => account({op:'economics',economicsVersion:2,...(epaId?{epaId}:{})}),
    application: () => account({op:'load'}),
    updateDisplayName: displayName => account({op:'accountPersonal',displayName}),
    preferences: fields => account({op:'accountPreferences', fields}),
    personal: section => account({op:'personalRecords',section}),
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
    [availabilityBusy, setAvailabilityBusy] = useState(false),
    [generation, G] = useState(0);
  const [economics, setEconomics]=useState(null),[economicsError,setEconomicsError]=useState('');
  const [presencePosition, setPresencePosition] = useState(null);
  const [autoBidPolicy,setAutoBidPolicy]=useState(null);
  const [autoBidBusy,setAutoBidBusy]=useState(false);
  useEffect(()=>{
    let current=true;
    if(application) s.economics().then(v=>{if(current){setEconomics(v);setEconomicsError('');}}).catch(()=>{if(current)setEconomicsError('Automatic vehicle data is unavailable.');});
    return ()=>{current=false;};
  },[s,application]);
  const personalHistory = usePersonalRecords(s,'history',uid,generation);
  const settlements = usePersonalRecords(s,'settlements',uid,generation);
  const [issues, setIssues] = useState({});
  const lock = useRef(false),
    suppressOffersError = useRef(true),
    offersFor = useRef(''),
    pendingRef = useRef(null),
    appKey = 'ar05:' + uid,
    local = application?.simulationEnabled ? s.local : null;
  useEffect(()=>{
    let alive=true;
    if(local)s.automaticBidding({op:'get'}).then(value=>{if(alive)setAutoBidPolicy(value);})
      .catch(()=>{if(alive)setAutoBidPolicy(null);});
    else setAutoBidPolicy(null);
    return()=>{alive=false;};
  },[s,uid,!!local,generation]);
  async function updateAutoBid(preferences,withdrawOutstanding=false){
    if(autoBidBusy)return false;
    setAutoBidBusy(true);
    try{
      const result=await s.automaticBidding({op:'save',preferences,withdrawOutstanding});
      setAutoBidPolicy(result);
      M(withdrawOutstanding ? 'Automatic bidding paused. Outstanding automatic offers withdrawn: '+result.withdrawn+'.' :
        result.enabled ? 'Automatic bidding preferences saved.' : 'Automatic bidding paused. Existing offers remain available until withdrawn or expired.');
      return true;
    }catch(error){M(error.message||'Could not save automatic bidding preferences.');return false;}
    finally{setAutoBidBusy(false);}
  }
  useEffect(() => {
    let alive = true;
    s.application()
      .then((v) => { if(alive){ A(previous => JSON.stringify(previous) === JSON.stringify(v) ? previous : v);setIssues(i=>({...i,application:''})); } })
      .catch((e) => alive && setIssues(i=>({...i,application:e.message})));
    return () => {
      alive = false;
    };
  }, [s, generation]);
  useEffect(() => {
    let alive = true;
    Promise.allSettled([AsyncStorage.getItem(appKey), pendingStore.get(uid)])
      .then(async ([opts, payload]) => {
        const saved = payload.status==='fulfilled' ? JSON.parse(payload.value || 'null') : null;
        // Availability is a repeatable state change. An old timeout must not
        // block the driver from changing it after reopening the app.
        if (saved?.operation === 'availability') await pendingStore.remove(uid).catch(() => {});
        if (alive) {
          pendingRef.current = saved?.operation === 'availability' ? null : saved;
          U(pendingRef.current);
          S(opts.status==='fulfilled' ? JSON.parse(opts.value || '{}') : {});
          if(opts.status==='rejected' || payload.status==='rejected') M('Some saved device settings could not be loaded.');
        }
      })
      .catch((e) => {if(alive){S({});M('Device preferences: '+e.message);}});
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
    if (!local) { P(null); R([]); H([]); E(null); setReliability(null); return; }
    const db = local.db,
      fail = (section, cb) => e => {cb();setIssues(i=>({...i,[section]:e.message}));};
    const listen = (q, cb, section) =>
      onSnapshot(
        q,
        (snap) => {cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));setIssues(i=>({...i,[section]:''}));},
        fail(section,()=>cb([])),
      );
    const subs = [
      onSnapshot(
        doc(db, 'driver_reliability_scores', uid),
        (snap) => {setReliability(snap.data() || {});setIssues(i=>({...i,reliability:''}));},
        fail('reliability',()=>setReliability(null)),
      ),
      onSnapshot(
        doc(db, 'driverDiscovery', uid),
        (snap) => {const next=snap.data()||{};suppressOffersError.current=next.online!==true;P(next);setIssues(i=>({...i,dispatch:''}));},
        fail('dispatch',()=>P(null)),
      ),
      listen(
        query(collection(db, 'rideRequests'), where('driverId', '==', uid)),
        R, 'trips',
      ),
      listen(collection(db, 'driverDiscovery', uid, 'bidHistory'), H,'bids'),
      listen(
        query(collection(db, 'earnings'), where('driverId', '==', uid)),
        E, 'earnings',
      ),
    ];
    return () => subs.forEach((stop) => stop());
  }, [local, uid, generation]);
  useEffect(() => {
    const identity = [uid, local ? 1 : 0, profile?.online ? 1 : 0, profile?.eligible ? 1 : 0].join();
    // Foreground refreshes bump `generation`; keep the visible offers (and open request cards) while resubscribing.
    if (offersFor.current !== identity) { O([]); offersFor.current = identity; }
    if (local && profile?.eligible)
      return onSnapshot(
        collection(local.db, 'driverDiscovery', uid, 'offers'),
        (v) => {O(v.docs.map((d) => ({ id: d.id, ...d.data() })));setIssues(i=>({...i,offers:''}));},
        (e) => {O([]);setIssues(i=>({...i,offers:suppressOffersError.current?'':e.message}));},
      );
    O([]);setIssues(i=>i.offers?({...i,offers:''}):i);
  }, [uid, local, profile?.online, profile?.eligible, generation]);
  async function save(values) {
    const fields = Object.fromEntries(Object.entries(values).filter(([k]) => ['efficiency','price','wearCentsPerMile'].includes(k)));
    if (Object.keys(fields).length) {
      await s.preferences(fields);
      A(previous => ({...previous,savedSettings:{...previous?.savedSettings,...fields}}));
    }
    const next = { ...settings, ...values };
    await AsyncStorage.setItem(appKey, JSON.stringify(next));
    S(next);
  }
  async function send(operation, rideId, extra = {}, retry = false) {
    if (!local) { M('Simulated dispatch is unavailable for this account.'); return false; }
    if (!settings) { M('Loading driver settings. Try again in a moment.'); return false; }
    if (lock.current) { M('Another ride action is still processing.'); return false; }
    if (operation === 'availability' && !retry) {
      if(extra.online===false && rides.some(ride=>ride.driverId===uid && ['awarded','en_route','arrived','in_progress'].includes(ride.status))){
        M('Complete or cancel the active ride before going offline.');return false;
      }
      lock.current = true;
      B(true);
      setAvailabilityBusy(true);
      M('Updating availability…');
      if(extra.online===false)suppressOffersError.current=true;
      try {
        await local.send({ operation, rideId, key: key(), ...extra });
        if(extra.online===false){O([]);setIssues(i=>({...i,offers:''}));}
        M('');
        return true;
      } catch (e) {
        suppressOffersError.current=profile?.online!==true;
        M(e.code==='functions/failed-precondition'?e.message:'Could not confirm availability. Check the status above and try the switch again.');
        return false;
      } finally {
        lock.current = false;
        B(false);
        setAvailabilityBusy(false);
      }
    }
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
      const code = String(e.code || '').split('/').pop();
      const transient = ['deadline-exceeded', 'internal', 'unavailable'].includes(code);
      M((transient ? 'The service did not confirm this action.' : e.message) +
        (pendingRef.current ? ' Check the current ride status, then use Retry interrupted request.' : ''));
      return false;
    } finally {
      lock.current = false;
      B(false);
    }
  }
  const active = rides.find(
    (t) => !['completed', 'cancelled', 'expired', 'confirmed'].includes(t.status),
  );
  useEffect(() => {
    if (!local) return;
    if (profile?.online === true)
      startBackgroundLocation(!!active?.id).catch(error => setIssues(previous => ({ ...previous, backgroundLocation: error.message })));
    else stopBackgroundLocation().catch(() => {});
  }, [local, profile?.online, active?.id]);
  useEffect(() => {
    if (!local || profile?.online !== true) return;
    let mounted = true;
    let reporting = false;
    const report = async () => {
      if (!mounted || reporting || AppState.currentState !== 'active') return;
      reporting = true;
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.status !== 'granted') return;
        const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!mounted) return;
        const coordinates = { latitude: coords.latitude, longitude: coords.longitude,
          ...(Number.isFinite(coords.heading) && coords.heading >= 0 ? { heading: coords.heading } : {}) };
        setPresencePosition(coordinates);
        await s.presence(coordinates);
      } catch (error) {
        if (mounted) setIssues(previous => ({ ...previous, presence: error.message }));
      } finally { reporting = false; }
    };
    report();
    const timer = setInterval(report, active?.id ? 10000 : 30000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') report(); });
    return () => { mounted = false; clearInterval(timer); subscription.remove(); };
  }, [local, profile?.online, active?.id, s]);
  return {
    uid, economics, economicsError, setEconomics, personalHistory, settlements, issues,
    autoBidPolicy, autoBidBusy, updateAutoBid,
    s: { ...s, local },
    profile,
    presencePosition,
    application,
    reliability,
    offers,
    rides,
    history,
    earnings,
    active,
    settings: {...settings,...application?.savedSettings},
    loaded: settings !== null,
    message,
    M,
    save,
    send,
    busy,
    availabilityBusy,
    pending,
    retry: () => send(null, null, {}, true),
    refresh: () => G((n) => n + 1),
  };
}
