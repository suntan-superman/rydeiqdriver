import Login from './Login';
import React from 'react';
import { Platform, ScrollView, KeyboardAvoidingView } from 'react-native';
import { useColors } from './design';
export function Page({ children }) {
  const c = useColors();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, paddingBottom: 35, gap: 15 }}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
export function Identity({ auth }) {
  return <Page><Login auth={auth} /></Page>;
}
