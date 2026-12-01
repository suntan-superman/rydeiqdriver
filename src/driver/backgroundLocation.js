import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { onAuthStateChanged } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth } from '../services/firebase/config';

export const LOCATION_TASK = 'anyryde-online-location';
const modeKey = 'anyryde:location-mode';

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) { console.warn('Background location unavailable', error.message); return; }
  const latest = data?.locations?.at(-1);
  if (!latest || !Number.isFinite(latest.coords?.latitude) || !Number.isFinite(latest.coords?.longitude) ||
      Date.now() - latest.timestamp > 120000) return;
  const user = await new Promise(resolve => {
    let unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(auth, value => { unsubscribe(); resolve(value); }, () => resolve(null));
  });
  if (!user) { await stopBackgroundLocation(); return; }
  const coords = latest.coords;
  try {
    const response = await httpsCallable(getFunctions(auth.app), 'webWorkspace')({ op: 'driverPresence',
      latitude: coords.latitude, longitude: coords.longitude,
      ...(Number.isFinite(coords.heading) && coords.heading >= 0 ? { heading: coords.heading } : {}) });
    const result = response.data;
    if (result.online === false) await stopBackgroundLocation();
  } catch (cause) { console.warn('Background location report failed', cause.message); }
});

export async function stopBackgroundLocation() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  await AsyncStorage.removeItem(modeKey);
}

export async function startBackgroundLocation(activeRide = false, requestPermission = false) {
  if (Platform.OS === 'web') return false;
  let foreground = await Location.getForegroundPermissionsAsync();
  if (!foreground.granted && requestPermission) foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) { await stopBackgroundLocation(); return false; }
  let background = await Location.getBackgroundPermissionsAsync();
  if (!background.granted && requestPermission) background = await Location.requestBackgroundPermissionsAsync();
  if (!background.granted) { await stopBackgroundLocation(); return false; }
  const mode = activeRide ? 'active' : 'available';
  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  if (started && (await AsyncStorage.getItem(modeKey)) === mode) return true;
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: activeRide ? Location.Accuracy.High : Location.Accuracy.Balanced,
    distanceInterval: activeRide ? 20 : 100,
    timeInterval: activeRide ? 15000 : 60000,
    deferredUpdatesInterval: activeRide ? 15000 : 60000,
    pausesUpdatesAutomatically: !activeRide,
    showsBackgroundLocationIndicator: true,
    foregroundService: { notificationTitle: 'AnyRyde Driver is online',
      notificationBody: 'Location updates help match you with nearby rides. Go offline to stop.',
      notificationColor: '#00675E' },
  });
  await AsyncStorage.setItem(modeKey, mode);
  return true;
}
