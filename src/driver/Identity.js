import React, { useState } from 'react';
import { Platform, ScrollView, KeyboardAvoidingView } from 'react-native';
import {
  sendPasswordResetEmail,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { useColors, Type, Card, Button, Field } from './design';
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
  const [email, E] = useState(''),
    [password, P] = useState(''),
    [visible, V] = useState(false),
    [signup, S] = useState(false),
    [msg, M] = useState(''),
    [busy, B] = useState(false);
  async function run(reset) {
    if (busy) return;
    B(true);
    M('');
    try {
      if (reset) {
        await sendPasswordResetEmail(auth, email.trim());
        M('Check your email for password recovery instructions.');
      } else
        await (
          signup ? createUserWithEmailAndPassword : signInWithEmailAndPassword
        )(auth, email.trim(), password);
    } catch (e) {
      M(
        {
          'auth/invalid-credential': 'Check your email and password.',
          'auth/email-already-in-use':
            'This email already has an account. Choose Sign in.',
          'auth/weak-password': 'Use at least six characters.',
        }[e.code] || e.message,
      );
    } finally {
      B(false);
    }
  }
  return (
    <Page>
      <Type kind="title">Set your own fare.</Type>
      <Type>Review your expenses before you bid.</Type>
      <Card>
        <Type kind="heading">
          {signup ? 'Create a driver account' : 'Sign in to AnyRyde'}
        </Type>
        <Field
          label="Email"
          value={email}
          onChange={E}
          autoCapitalize="none"
          keyboardType="email-address"
          autoComplete="email"
        />
        <Field
          label="Password"
          value={password}
          onChange={P}
          secureTextEntry={!visible}
          autoComplete={signup ? 'new-password' : 'current-password'}
        />
        <Button
          secondary
          title={visible ? 'Hide password' : 'Show password'}
          onPress={() => V(!visible)}
        />
        <Button
          disabled={busy}
          title={signup ? 'Create account' : 'Sign in'}
          onPress={() => run(false)}
        />
        {process.env.EXPO_PUBLIC_STANDARD_DEMO === '1' && (<Button
          secondary
          title={signup ? 'Use existing account' : 'Register as a driver'}
          onPress={() => {
            S(!signup);
            M('');
          }}
        />)}
        <Button
          secondary
          disabled={busy}
          title="Reset password"
          onPress={() => run(true)}
        />
        {msg && <Type>{msg}</Type>}
      </Card>
    </Page>
  );
}
