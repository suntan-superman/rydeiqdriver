import React, { useEffect, useState, useContext, createContext } from 'react';
import {
  View,
  Text,
  Pressable,
  ActivityIndicator,
  Image,
  useColorScheme,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { onAuthStateChanged } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Theme, palettes, useColors, Card, Type, Button } from './design';
import { Page, Identity } from './Identity';
import { service, useDriver } from './session';
import { Home, Earnings } from './Dashboard';
import { Requests } from './Bidding';
import { Account } from './Account';
const Stack = createNativeStackNavigator(),
  Session = createContext(null),
  tabs = ['Home', 'Requests', 'Schedule', 'Earnings', 'Account'];
const icons = {
  Home: 'map-outline',
  Requests: 'mail-outline',
  Schedule: 'calendar-outline',
  Earnings: 'wallet-outline',
  Account: 'person-outline',
};
function Section({ navigation, route }) {
  const { data: d, appearance, setAppearance } = useContext(Session),
    name = route.name,
    c = useColors();
  return (
    <>
      {name === 'Home' ? (
        <Home data={d} navigate={navigation.navigate} />
      ) : (
        <Page>
          {d.active && name !== 'Home' && (
            <Button
              title={
                d.settings.notices === false
                  ? 'View active ride'
                  : 'Awarded trip · view active ride'
              }
              onPress={() => navigation.navigate('Home')}
            />
          )}
          {name === 'Requests' ? (
            <Requests data={d} />
          ) : name === 'Earnings' ? (
            <Earnings data={d} />
          ) : name === 'Account' ? (
            <Account {...{ data: d, appearance, setAppearance }} />
          ) : (
            <>
              <Type kind="title">Schedule</Type>
              <Card>
                <Type kind="heading">Upcoming commitments</Type>
                <Type>
                  Scheduled and recurring dispatch are unavailable for standard
                  pilot rides.
                </Type>
              </Card>
            </>
          )}
          {Object.entries(d.issues)
            .filter(
              ([section, value]) =>
                value &&
                (
                  {
                    Requests: ['bids', 'offers', 'trips'],
                    Account: ['application', 'reliability', 'dispatch'],
                  }[name] || []
                ).includes(section),
            )
            .map(([section, value]) => (
              <Type key={section} kind="error">
                {section}: {value}
              </Type>
            ))}
          {d.message && <Type kind="hint">{d.message}</Type>}
          {d.pending && !d.busy && (
            <Button title="Retry interrupted request" onPress={d.retry} />
          )}
          {d.message ||
          Object.values(d.issues).some(Boolean) ||
          d.settlements.error ||
          d.personalHistory.error ? (
            <Button secondary title="Refresh records" onPress={d.refresh} />
          ) : null}
        </Page>
      )}
      <View
        style={{
          backgroundColor: c.card,
          borderTopWidth: 1,
          borderColor: c.line,
          flexDirection: 'row',
        }}
      >
        {tabs.map((tab) => (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: name === tab }}
            onPress={() => navigation.navigate(tab)}
            style={{
              flex: 1,
              minHeight: 50,
              paddingHorizontal: 3,
              alignItems: 'center',
              justifyContent: 'center',
              borderTopWidth: 3,
              borderColor: name === tab ? c.accent : 'transparent',
            }}
          >
            <Ionicons
              name={icons[tab]}
              size={22}
              color={name === tab ? c.accent : c.muted}
            />
            <Text
              style={{
                color: name === tab ? c.accent : c.muted,
                fontWeight: '600',
                fontSize: 11,
              }}
            >
              {tab}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}
function Signed({ s, user, appearance, setAppearance }) {
  const data = useDriver(s, user.uid);
  return (
    <Session.Provider value={{ data, appearance, setAppearance }}>
      <NavigationContainer>
        <Stack.Navigator
          screenOptions={{ headerShown: false, animation: 'none' }}
        >
          {tabs.map((t) => (
            <Stack.Screen key={t} name={t} component={Section} />
          ))}
        </Stack.Navigator>
      </NavigationContainer>
    </Session.Provider>
  );
}
export default function DriverApp() {
  const [s, S] = useState(null),
    [user, U] = useState(undefined),
    [err, E] = useState(''),
    [appearance, A] = useState('System'),
    scheme = useColorScheme();
  useEffect(() => {
    let stop;
    try {
      const api = service();
      S(api);
      stop = onAuthStateChanged(api.auth, U, (e) => E(e.message));
      AsyncStorage.getItem('driver:appearance')
        .then((v) => v && A(v))
        .catch((e) => E(e.message));
    } catch (e) {
      E(e.message);
    }
    return () => stop?.();
  }, []);
  const dark =
      appearance === 'Dark' || (appearance === 'System' && scheme === 'dark'),
    c = palettes[dark ? 'dark' : 'light'];
  return (
    <SafeAreaProvider>
      <Theme.Provider value={c}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <StatusBar style={dark ? 'light' : 'dark'} />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderColor: c.line,
            }}
          >
            <Image
              source={require('../../assets/app-icon-detailed.png')}
              style={{ width: 28, height: 28, borderRadius: 8 }}
            />
            <Text style={{ fontSize: 18, fontWeight: '800', color: c.ink }}>
              AnyRyde Driver
            </Text>
          </View>
          {err ? (
            <Type kind="error">{err}</Type>
          ) : user === undefined ? (
            <ActivityIndicator accessibilityLabel="Loading account" />
          ) : user ? (
            <Signed
              key={user.uid}
              {...{ s, user, appearance }}
              setAppearance={(v) => {
                A(v);
                AsyncStorage.setItem('driver:appearance', v).catch((e) =>
                  E(e.message),
                );
              }}
            />
          ) : (
            <Identity auth={s.auth} />
          )}
        </SafeAreaView>
      </Theme.Provider>
    </SafeAreaProvider>
  );
}
