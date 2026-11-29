import React from 'react';
import MapView, { PROVIDER_GOOGLE, Marker } from 'react-native-maps';
export default function RideMap({ point, driver }) {
  const center = driver || point || { latitude: 35.3733, longitude: -119.0187 };
  return (
    <MapView
      provider={PROVIDER_GOOGLE}
      accessibilityLabel="Driver location map"
      style={{ height: 184, borderRadius: 17 }}
      region={{ ...center, latitudeDelta: 0.07, longitudeDelta: 0.07 }}
      rotateEnabled={false}
    >
      {point && <Marker coordinate={point} title="Your location" />}
      {driver && <Marker coordinate={driver} title="Assigned driver" />}
    </MapView>
  );
}
