import React, { useRef, useEffect } from 'react';
import { useColors, palettes } from './design';
import MapView, { PROVIDER_GOOGLE, Marker } from 'react-native-maps';
const darkMapStyle = [
  {elementType:'geometry',stylers:[{color:'#233438'}]},
  {elementType:'labels.text.fill',stylers:[{color:'#c4d8d3'}]},
  {elementType:'labels.text.stroke',stylers:[{color:'#203033'}]},
  {featureType:'road',elementType:'geometry',stylers:[{color:'#465b5c'}]},
  {featureType:'water',elementType:'geometry',stylers:[{color:'#123745'}]},
];
export default function RideMap({ point, driver }) {
  const map = useRef(null),
    c = useColors();
  useEffect(() => {
    const p = driver || point;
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
  }, [driver, point]);
  const center = driver || point || { latitude: 35.3733, longitude: -119.0187 };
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
      {point && <Marker coordinate={point} title="Your location" />}
      {driver && <Marker coordinate={driver} title="Assigned driver" />}
    </MapView>
  );
}
