import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { ScrollView, Text, TextInput, Button, Platform } from 'react-native';
export const host = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
export const Panel = ({ children }) => (
  <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
    {children}
  </ScrollView>
);
export const Label = ({ children }) => <Text>{children}</Text>;
export const Action = Button;
export const Field = ({ label, value, onChange }) => (
  <>
    <Text>{label}</Text>
    <TextInput
      value={value}
      onChangeText={onChange}
      accessibilityLabel={label}
    />
  </>
);

export const pendingStore = {
  get: (uid) => AsyncStorage.getItem('ar02:' + uid),
  set: (uid, v) => AsyncStorage.setItem('ar02:' + uid, v),
  remove: (uid) => AsyncStorage.removeItem('ar02:' + uid),
};
