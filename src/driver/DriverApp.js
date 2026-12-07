import React, { useEffect, useState, useContext, createContext, useRef } from 'react';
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
import { Theme, palettes, useColors, Card, Type, Button, prices } from './design';
import { Page, Identity } from './Identity';
import { service, useDriver } from './session';
import { Home, Earnings } from './Dashboard';
import { Requests } from './Bidding';
import { Account } from './Account';
import { usePush } from './push';
import Messages,{useMessageInbox,useMessageAnnouncements,useRiderAnnouncements} from './Messages';
import { readable } from './Controls';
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
function IncomingRequest({ data: d, navigation }) {
  const c = useColors();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const pending = d.active ? [] : d.offers.filter(offer => offer.expiresAt > now && offer.submittedCents == null);
  if (!pending.length) return null;
  const offer = pending[0];
  const remaining = Math.max(0, Math.ceil((offer.expiresAt - now) / 1000));
  const cost = offer.costEstimate;
  return <View style={{ padding: 12, marginHorizontal: 12, marginTop: 8, gap: 5, borderWidth: 2,
    borderColor: c.accent, borderRadius: 16, backgroundColor: c.card }}>
    <Text style={{ color: c.ink, fontWeight: '800', fontSize: 18 }}>New ride request · {pending.length} pending</Text>
    <Text style={{ color: c.muted, fontSize: 14 }}>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} remaining</Text>
    <Text style={{ color: c.ink, fontSize: 15 }}>Pickup: {readable(offer.pickupArea, 'Area unavailable')}</Text>
    <Text style={{ color: c.ink, fontSize: 15 }}>Destination: {readable(offer.destinationArea, 'Area unavailable')}</Text>
    {offer.bookedForOther && <Text style={{ color: c.muted, fontSize: 13 }}>Booked for another passenger</Text>}
    {Number.isFinite(offer.pickupMiles) && Number.isFinite(offer.pickupMinutes) &&
      <Text style={{ color: c.muted, fontSize: 13 }}>{offer.pickupMiles} mi · {offer.pickupMinutes} min to pickup</Text>}
    <Text style={{ color: c.muted, fontSize: 13 }}>{offer.passengerMiles} mi · {offer.tripMinutes} min trip · {offer.passengerCount || 1} passenger(s)</Text>
    {Number.isFinite(cost?.energyCents) && Number.isFinite(cost?.wearCents) &&
      <Text style={{ color: c.muted, fontSize: 13 }}>Estimated vehicle expenses {prices(cost.energyCents + cost.wearCents)}</Text>}
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Requests', { rideId: offer.id })}
        style={{ flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 10, backgroundColor: c.accent }}>
        <Text style={{ color: c.on, fontWeight: '700' }}>Review and bid</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={d.busy} onPress={() => d.send('decline', offer.id, { expectedRevision: offer.revision || 0 })}
        style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}><Text style={{ color: c.ink }}>
          {d.busy && d.pending?.operation === 'decline' && d.pending?.rideId === offer.id ? 'Declining…' : 'Decline'}
        </Text></Pressable>
    </View>
    {!!d.message && <Text style={{ color: c.muted, fontSize: 13 }}>{d.message}</Text>}
    {d.pending && !d.busy && <Pressable accessibilityRole="button" onPress={d.retry} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: c.accent, fontWeight: '700' }}>Retry interrupted action</Text>
    </Pressable>}
  </View>;
}
function Section({ navigation, route }) {
  const { data: d, appearance, setAppearance, onSignOutStart, onSignOutError } = useContext(Session),
    name = route.name,
    c = useColors();
  const [now, setNow] = useState(Date.now());
  const [scheduleView, setScheduleView] = useState('Week');
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 3000); return () => clearInterval(timer); }, []);
  const pendingCount = d.offers.filter(offer => offer.expiresAt > now && offer.submittedCents == null).length;
  const upcoming = d.rides.filter(ride => ride.reservation && ride.status === 'confirmed')
    .sort((a,b)=>a.reservation.pickupAtMs-b.reservation.pickupAtMs);
  const scheduledOffers = d.offers.filter(offer => offer.scheduledPickupAtMs && offer.expiresAt > now);
  return (
    <>
      <IncomingRequest data={d} navigation={navigation} />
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
            <Requests data={d} focusRideId={route.params?.rideId} onFocused={() => navigation.setParams({ rideId: null })} />
          ) : name === 'Earnings' ? (
            <Earnings data={d} />
          ) : name === 'Account' ? (
            <Account {...{ data: d, appearance, setAppearance, onSignOutStart, onSignOutError }} initialPage={route.params?.page} onOpenMessages={()=>navigation.navigate('Messages')} />
          ) : (
            <>
              <Type kind="title">Schedule</Type>
              <View style={{flexDirection:'row',gap:8}}>{['Day','Week','All'].map(value =>
                <Pressable key={value} accessibilityRole="button" accessibilityState={{selected:scheduleView===value}}
                  onPress={()=>setScheduleView(value)} style={{padding:10,borderRadius:8,
                    backgroundColor:scheduleView===value?c.soft:c.card}}><Type>{value}</Type></Pressable>)}</View>
              <Type kind="heading">Upcoming confirmed reservations</Type>
              {upcoming.filter(ride => scheduleView==='All' || ride.reservation.pickupAtMs < now +
                (scheduleView==='Day'?86400000:7*86400000)).map(ride => <Card key={ride.id}>
                <Type kind="heading">{new Intl.DateTimeFormat('en-US',{timeZone:ride.reservation.timeZone||'America/Los_Angeles',
                  dateStyle:'medium',timeStyle:'short'}).format(ride.reservation.pickupAtMs)} Pacific</Type>
                <Type>{readable(ride.pickup,'Pickup')} → {readable(ride.dropoff,'Destination')}</Type>
                <Type kind="hint">{ride.passengerCount||1} passenger(s) · {ride.passengerMiles} mi · {ride.tripMinutes} min</Type>
                <Type>Agreed fare {prices(ride.acceptedBid?.quote?.totalCents)} · payout {prices(ride.acceptedBid?.quote?.payoutCents)}</Type>
                <Type kind="hint">{ride.reservation.confirmedByDriver?'You confirmed this reservation':'Please confirm this reservation'} · {ride.paymentState?.replaceAll('_',' ')}</Type>
                {ride.reservation.monitor?.reasons?.map(reason=><Type key={reason} kind="hint">{reason}</Type>)}
                {!ride.reservation.confirmedByDriver && !ride.reservation.driverUnable && <Button secondary title="Confirm availability" disabled={d.busy}
                  onPress={()=>d.send('confirmReservation',ride.id)} />}
                {!ride.reservation.driverUnable && <Button secondary title="I cannot fulfill this pickup" disabled={d.busy}
                  onPress={()=>d.send('unableReservation',ride.id)} />}
                {ride.reservation.driverUnable && <Type kind="hint">Operations has been alerted to coordinate a replacement.</Type>}
                <Button title="Proceed to pickup" disabled={d.busy || now < ride.reservation.pickupAtMs-
                  (ride.reservation.policy?.activationLeadMinutes||120)*60000 || ride.reservation.driverUnable}
                  onPress={async()=>{if(await d.send('en_route',ride.id))navigation.navigate('Home');}} />
              </Card>)}
              {!upcoming.length && <Type kind="hint">No confirmed reservations yet.</Type>}
              <Type kind="heading">Open scheduled requests</Type>
              {scheduledOffers.map(offer=><Card key={offer.id}>
                <Type>{new Intl.DateTimeFormat('en-US',{timeZone:offer.timeZone||'America/Los_Angeles',
                  dateStyle:'medium',timeStyle:'short'}).format(offer.scheduledPickupAtMs)} Pacific</Type>
                <Type kind="hint">{offer.pickupArea} → {offer.destinationArea}</Type>
                <Button secondary title={offer.submittedCents==null?'Review and bid':'Review your bid'}
                  onPress={()=>navigation.navigate('Requests',{rideId:offer.id})} />
              </Card>)}
              {!scheduledOffers.length && <Type kind="hint">No open scheduled requests.</Type>}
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
            {tab === 'Requests' && pendingCount > 0 &&
              <View style={{ position: 'absolute', top: 0, right: 12, minWidth: 18, height: 18, borderRadius: 9,
                backgroundColor: c.alert, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: c.on, fontSize: 11, fontWeight: '800' }}>{pendingCount}</Text>
              </View>}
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
function Signed({ s, user, appearance, setAppearance, onSignOutStart, onSignOutError }) {
  const data = useDriver(s, user.uid);
  const navigation = useRef(null);
  const [conversationOpen,setConversationOpen]=useState(false);
  usePush(s, navigation, data.refresh, data.M);
  const inbox=useMessageInbox(s,user.uid);
  useMessageAnnouncements(inbox,data.profile?.online===true,!!data.active);
  useRiderAnnouncements(s,user.uid,data.active?.id,data.profile?.online===true);
  return (
    <Session.Provider value={{ data, appearance, setAppearance, onSignOutStart, onSignOutError }}>
      {!conversationOpen&&<View style={{flexDirection:'row',alignItems:'center',gap:8,paddingHorizontal:16,paddingVertical:8,
        borderBottomWidth:1,borderColor:palettes[appearance==='Dark'?'dark':'light'].line}}>
        <Image source={require('../../assets/app-icon-detailed.png')} style={{width:28,height:28,borderRadius:8}}/>
        <Text style={{flex:1,fontSize:18,fontWeight:'800',color:palettes[appearance==='Dark'?'dark':'light'].ink}}>AnyRyde Driver</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Messages, ${inbox.unread} unread`}
          onPress={()=>navigation.current?.navigate('Messages')} style={{minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center'}}>
          <Ionicons name="chatbubbles-outline" size={24} color={palettes[appearance==='Dark'?'dark':'light'].ink}/>
          {inbox.unread>0&&<View style={{position:'absolute',top:0,right:0,minWidth:18,height:18,borderRadius:9,
            backgroundColor:palettes[appearance==='Dark'?'dark':'light'].accent,alignItems:'center'}}>
            <Text style={{color:'#fff',fontSize:11,fontWeight:'700'}}>{inbox.unread>99?'99+':inbox.unread}</Text></View>}
        </Pressable>
      </View>}
      <NavigationContainer ref={navigation} onStateChange={()=>{if(navigation.current?.getCurrentRoute()?.name!=='Messages')setConversationOpen(false);}}>
        <Stack.Navigator
          screenOptions={{ headerShown: false, animation: 'none' }}
        >
          {tabs.map((t) => (
            <Stack.Screen key={t} name={t} component={Section} />
          ))}
          <Stack.Screen name="Messages">{({navigation:nav,route})=><Messages service={s} uid={user.uid} inbox={inbox}
            initialMessageId={route.params?.messageId} onBack={()=>nav.goBack()} onConversationChange={setConversationOpen} activeRide={data.active}/>}</Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </Session.Provider>
  );
}
export default function DriverApp() {
  const [s, S] = useState(null),
    [user, U] = useState(undefined),
    [signingOut, setSigningOut] = useState(false),
    [signOutError, setSignOutError] = useState(''),
    [err, E] = useState(''),
    [appearance, A] = useState('System'),
    scheme = useColorScheme();
  useEffect(() => {
    let stop;
    try {
      const api = service();
      S(api);
      stop = onAuthStateChanged(api.auth, next => {
        U(next);
        if (!next) setSigningOut(false);
      }, (e) => E(e.message));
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
          {!user && <View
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
          </View>}
          {err ? (
            <Type kind="error">{err}</Type>
          ) : user === undefined ? (
            <ActivityIndicator accessibilityLabel="Loading account" />
          ) : signingOut ? (
            <ActivityIndicator accessibilityLabel="Signing out" />
          ) : user ? (
            <>
            {!!signOutError && <Type kind="error">{signOutError}</Type>}
            <Signed
              key={user.uid}
              {...{ s, user, appearance }}
              setAppearance={(v) => {
                A(v);
                AsyncStorage.setItem('driver:appearance', v).catch((e) =>
                  E(e.message),
                );
              }}
              onSignOutStart={() => { setSignOutError(''); setSigningOut(true); }}
              onSignOutError={message => { setSigningOut(false); setSignOutError(message); }}
            />
            </>
          ) : (
            <Identity auth={s.auth} />
          )}
        </SafeAreaView>
      </Theme.Provider>
    </SafeAreaProvider>
  );
}
