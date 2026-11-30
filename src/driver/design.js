import React, { createContext, useContext } from 'react';
import { Text, TextInput, Pressable, View } from 'react-native';
export const palettes = {
  light: {
    bg: '#F6F5EF',
    card: '#FFFFFF',
    ink: '#102F30',
    muted: '#445F5B',
    line: '#C4D1C9',
    accent: '#00675E',
    on: '#FFFFFF',
    soft: '#DFEFE7',
    alert: '#903C25',
  },
  dark: {
    bg: '#102224',
    card: '#193032',
    ink: '#EFF9F4',
    muted: '#B4CCC3',
    line: '#496461',
    accent: '#9AE0C7',
    on: '#102725',
    soft: '#284842',
    alert: '#FFB49D',
  },
};
export const Theme = createContext(palettes.light);
export const useColors = () => useContext(Theme);
export function Type({ children, kind = 'body', ...props }) {
  const c = useColors();
  return (
    <Text
      {...props}
      accessibilityRole={
        kind === 'title' || kind === 'heading' ? 'header' : undefined
      }
      style={{
        color: kind === 'hint' ? c.muted : kind === 'error' ? c.alert : c.ink,
        fontSize: { title: 35, heading: 22, price: 29, hint: 14, body: 16 }[
          kind
        ],
        fontWeight: ['title', 'heading', 'price'].includes(kind)
          ? '700'
          : '400',
        letterSpacing: kind === 'title' ? -1.3 : 0,
      }}
    >
      {children}
    </Text>
  );
}
export function Card({ children }) {
  const c = useColors();
  return (
    <View
      style={{
        backgroundColor: c.card,
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: 18,
        padding: 17,
        gap: 12,
      }}
    >
      {children}
    </View>
  );
}
export function Button({
  title,
  onPress,
  secondary = false,
  disabled = false,
  selected,
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: secondary ? c.soft : c.accent,
        opacity: disabled ? 0.55 : pressed ? 0.78 : 1,
        borderRadius: 12,
        minHeight: 46,
        justifyContent: 'center',
        paddingVertical: 11,
        paddingHorizontal: 15,
      })}
    >
      <Text
        style={{
          fontSize: 16,
          fontWeight: '600',
          color: secondary ? c.ink : c.on,
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}
export function Field({ label, value, onChange, ...props }) {
  const c = useColors();
  return (
    <View style={{ gap: 5 }}>
      <Type kind="hint">{label}</Type>
      <TextInput
        accessibilityLabel={label}
        value={value || ''}
        onChangeText={onChange}
        placeholderTextColor={c.muted}
        style={{
          minHeight: 47,
          borderWidth: 1,
          borderColor: c.line,
          borderRadius: 10,
          paddingHorizontal: 12,
          color: c.ink,
          backgroundColor: c.card,
          fontSize: 17,
        }}
        {...props}
      />
    </View>
  );
}
export const prices = (cents) => Number.isFinite(cents) ? '$' + (cents / 100).toFixed(2) : 'Unavailable';
export const methodNames = {
  'sim-default': 'Simulated method A',
  'sim-alternate': 'Simulated method B',
  'sim-declined': 'Decline test method',
};
export const statusNames = {
  bidding: 'Waiting for offers',
  awarded: 'Driver selected',
  en_route: 'Driver approaching',
  arrived: 'Driver arrived',
  in_progress: 'Ride in progress',
  completed: 'Ride completed',
  cancelled: 'Ride cancelled',
  expired: 'Request expired',
};
export const terminal = (status) =>
  ['completed', 'expired', 'cancelled'].includes(status);
