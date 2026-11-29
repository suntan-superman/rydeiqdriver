import React from 'react';
import { View } from 'react-native';
import { Type, useColors } from './design';
export default function RideMap({ point, driver }) {
  const c = useColors(),
    p = driver || point;
  return (
    <View
      style={{ padding: 20, backgroundColor: c.soft, borderRadius: 16, gap: 6 }}
    >
      <Type kind="heading">{p ? 'Trip location' : 'Bakersfield'}</Type>
      <Type kind="hint">
        {p
          ? 'Location available in the native map'
          : 'Native map available on iOS and Android'}
      </Type>
    </View>
  );
}
