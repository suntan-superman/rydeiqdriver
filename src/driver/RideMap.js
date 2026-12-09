import React, { useRef, useEffect } from 'react';
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useColors, palettes } from './design';
import MapView, { PROVIDER_GOOGLE, Marker } from 'react-native-maps';
const darkMapStyle = [
  {elementType:'geometry',stylers:[{color:'#243b3e'}]},
  {elementType:'labels.text.fill',stylers:[{color:'#d9e8e4'}]},
  {elementType:'labels.text.stroke',stylers:[{color:'#14282a'}]},
  {featureType:'road',elementType:'geometry',stylers:[{color:'#5c7779'}]},
  {featureType:'road.highway',elementType:'geometry',stylers:[{color:'#8b8e78'}]},
  {featureType:'road',elementType:'labels.text.fill',stylers:[{color:'#eaf5f2'}]},
  {featureType:'poi',elementType:'geometry',stylers:[{color:'#2c4947'}]},
  {featureType:'poi',elementType:'labels.text.fill',stylers:[{color:'#d5e6d9'}]},
  {featureType:'poi.park',elementType:'geometry',stylers:[{color:'#28564a'}]},
  {featureType:'water',elementType:'geometry',stylers:[{color:'#21617a'}]},
  {featureType:'water',elementType:'labels.text.fill',stylers:[{color:'#d4ecf4'}]},
];
export default function RideMap({ point, driver, pickup, destination }) {
  const map = useRef(null),
    c = useColors();
  useEffect(() => {
    const markers = [point, driver, pickup, destination].filter(Boolean);
    if (markers.length > 1) map.current?.fitToCoordinates(markers, {
      edgePadding:{top:45,bottom:45,left:35,right:35},animated:true,
    });
    else {
    const p = driver || point || pickup;
    if (p)
      map.current?.animateToRegion(
        {
          latitude: p.latitude,
          longitude: p.longitude,
          latitudeDelta: 0.035,
          longitudeDelta: 0.035,
        },
        250,
      );
    }
  }, [driver, point, pickup, destination]);
  const center = driver || point || pickup || { latitude: 35.3733, longitude: -119.0187 };
  return (
    <MapView
      provider={PROVIDER_GOOGLE}
      ref={map}
      userInterfaceStyle={c === palettes.dark ? 'dark' : 'light'}
      customMapStyle={c===palettes.dark ? darkMapStyle : []}
      accessibilityLabel="Driver location map"
      style={{ flex: 1 }}
      initialRegion={{ ...center, latitudeDelta: 0.07, longitudeDelta: 0.07 }}
      rotateEnabled={false}
    >
      {point && <Marker coordinate={point} title="Your vehicle" anchor={{ x: 0.5, y: 0.5 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.accent,
          borderWidth: 2, borderColor: c.card, alignItems: 'center', justifyContent: 'center',
          transform: [{ rotate: `${Number.isFinite(point.heading) && point.heading >= 0 ? point.heading : 0}deg` }] }}>
          <Ionicons name="car-sport" size={23} color={c.on} />
        </View>
      </Marker>}
      {pickup && <Marker coordinate={pickup} title="Passenger pickup" anchor={{ x: 0.5, y: 0.5 }}>
        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.card,
          borderWidth: 2, borderColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="person" size={22} color={c.accent} />
        </View>
      </Marker>}
      {destination && <Marker coordinate={destination} title="Ride destination" anchor={{ x: 0.5, y: 0.5 }}>
        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.accent,
          borderWidth: 2, borderColor: c.card, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="flag" size={21} color={c.on} />
        </View>
      </Marker>}
      {driver && <Marker coordinate={driver} title="Assigned driver" anchor={{ x: 0.5, y: 0.5 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.accent,
          borderWidth: 2, borderColor: c.card, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="car-sport" size={23} color={c.on} />
        </View>
      </Marker>}
    </MapView>
  );
}
