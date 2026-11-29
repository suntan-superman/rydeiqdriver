import React from 'react';
import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useColors, Type } from './design';

export function Segments({ items, value, onChange }) {
  const c = useColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        borderRadius: 12,
        backgroundColor: c.soft,
      }}
    >
      {items.map((item) => (
        <Pressable
          key={item}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === item }}
          onPress={() => onChange(item)}
          style={{
            flex: 1,
            minHeight: 44,
            alignItems: 'center',
            justifyContent: 'center',
            padding: 4,
            borderRadius: 12,
            backgroundColor: value === item ? c.accent : c.soft,
          }}
        >
          <Text
            style={{
              fontSize: 14,
              fontWeight: '600',
              color: value === item ? c.on : c.ink,
            }}
          >
            {item}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Row({ label, value, icon, onPress }) {
  const c = useColors(),
    Wrap = onPress ? Pressable : View;
  return (
    <Wrap
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: onPress ? 46 : 32,
        gap: 8,
      }}
    >
      {icon && <Ionicons name={icon} size={20} color={c.accent} />}
      <View style={{ flex: 1 }}>
        <Type>{label}</Type>
      </View>
      {value != null && (
        <Text
          style={{
            flexShrink: 1,
            color: c.ink,
            fontSize: 15,
            textAlign: 'right',
          }}
        >
          {value}
        </Text>
      )}
      {onPress && <Ionicons name="chevron-forward" size={16} color={c.muted} />}
    </Wrap>
  );
}
export function readable(value, fallback = 'Location unavailable') {
  return typeof value === 'string' &&
    value.trim() &&
    !/[-+]?\d{1,3}(?:\.\d+)?\s*,\s*[-+]?\d{1,3}(?:\.\d+)?(?![\d\w])/.test(value)
    ? value
    : fallback;
}

export function ScreenTitle({children}) {
  const c=useColors();
  return <Text accessibilityRole="header" style={{fontSize:26,color:c.ink,fontWeight:'700'}}>{children}</Text>;
}
