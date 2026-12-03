import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';

const deviceKey = 'anyryde:push-device-id';
const tokenKey = 'anyryde:push-token';
const seen = new Set();
const projectId = Constants.easConfig?.projectId || Constants.expoConfig?.extra?.eas?.projectId;

Notifications.setNotificationHandler({ handleNotification: async () => ({
  shouldShowAlert: true, shouldShowBanner: true, shouldShowList: true,
  shouldPlaySound: true, shouldSetBadge: false,
}) });

async function identity() {
  let id = await AsyncStorage.getItem(deviceKey);
  if (!id) { id = Crypto.randomUUID(); await AsyncStorage.setItem(deviceKey, id); }
  return id;
}

let registration;
export async function registerPush(s, devicePushToken) {
  if (registration) return registration;
  registration = registerPushOnce(s, devicePushToken);
  try { return await registration; } finally { registration = null; }
}

async function registerPushOnce(s, devicePushToken) {
  if (!Device.isDevice || !projectId || Platform.OS === 'web') return false;
  if (await AsyncStorage.getItem('driver:push-alerts') === 'off') return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('ride-requests', {
      name: 'Ride requests', importance: Notifications.AndroidImportance.MAX,
      sound: 'anyryde_request.wav', vibrationPattern: [0, 250, 120, 250],
    });
    await Notifications.setNotificationChannelAsync('ride-updates', {
      name: 'Ride updates', importance: Notifications.AndroidImportance.HIGH, sound: 'default',
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return false;
  // A token-change event already includes the native token. Fetching it again
  // can emit another event and repeatedly register the same device.
  const token = (await Notifications.getExpoPushTokenAsync({ projectId, ...(devicePushToken ? { devicePushToken } : {}) })).data;
  const accountTokenKey = tokenKey + ':' + s.auth.currentUser?.uid;
  if (token === await AsyncStorage.getItem(accountTokenKey)) return true;
  const deviceId = await identity();
  await s.notification({ action: 'register', deviceId, token, appRole: 'driver', platform: Platform.OS });
  await AsyncStorage.setItem(accountTokenKey, token);
  return true;
}

export async function unregisterPush(s) {
  const accountTokenKey = tokenKey + ':' + s.auth.currentUser?.uid;
  const [deviceId, token] = await Promise.all([AsyncStorage.getItem(deviceKey), AsyncStorage.getItem(accountTokenKey)]);
  if (!deviceId) return;
  await s.notification({ action: 'unregister', deviceId, token, appRole: 'driver', platform: Platform.OS });
  await AsyncStorage.removeItem(accountTokenKey);
}

export async function testRequestSound() {
  await Notifications.scheduleNotificationAsync({
    content: { title: 'AnyRyde sound test', body: 'This is how a new ride request sounds.',
      sound: 'anyryde_request.wav', channelId: 'ride-requests' }, trigger: null,
  });
}

export function usePush(s, navigation, refresh, report) {
  const callbacks = useRef({ refresh, report });
  callbacks.current = { refresh, report };
  useEffect(() => {
    registerPush(s).catch(error => callbacks.current.report(error.message));
    const tokenListener = Notifications.addPushTokenListener(devicePushToken => { registerPush(s, devicePushToken).catch(error => callbacks.current.report(error.message)); });
    const open = response => {
      const data = response?.notification?.request?.content?.data || {};
      const id = data.eventId || response?.notification?.request?.identifier;
      if (!id || seen.has(id)) return;
      seen.add(id);
      if (seen.size > 100) seen.clear();
      callbacks.current.refresh();
      const tab = data.type === 'admin_message' ? 'Messages' : data.type === 'request' || data.type === 'bid' ? 'Requests' : data.type === 'account' ? 'Account' : 'Home';
      const navigate = (attempt = 0) => {
        if (navigation.current?.isReady()) navigation.current.navigate(tab, data.messageId ? {messageId:data.messageId} : data.rideId ? { rideId: data.rideId } : undefined);
        else if (attempt < 10) setTimeout(() => navigate(attempt + 1), 250);
      };
      navigate();
    };
    const responseListener = Notifications.addNotificationResponseReceivedListener(open);
    Notifications.getLastNotificationResponseAsync().then(response => response && open(response)).catch(() => {});
    return () => { tokenListener.remove(); responseListener.remove(); };
  }, [s, navigation]);
}
