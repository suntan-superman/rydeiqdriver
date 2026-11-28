import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { Button, Card, Type, useColors } from './design';

const emailKey = 'anyryde.lastSignInEmail';

export default function Login({ auth }) {
  const c = useColors();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const dirty = useRef(false);
  const passwordInput = useRef(null);
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(emailKey).then(value => {
      if (mounted && !dirty.current && value) setEmail(value);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  async function submit(reset) {
    if (busy) return;
    const address = email.trim();
    if (!address || (!reset && !password)) {
      setMessage(reset ? 'Enter your email address first.' : 'Enter your email and password.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await AsyncStorage.setItem(emailKey, address).catch(() => {});
      if (reset) {
        await sendPasswordResetEmail(auth, address);
        setMessage('Check your email for password recovery instructions.');
      } else {
        await signInWithEmailAndPassword(auth, address, password);
      }
    } catch (error) {
      setMessage(['auth/invalid-credential','auth/user-not-found','auth/wrong-password'].includes(error.code)
        ? 'Check your email and password.' : error.message);
    } finally { setBusy(false); }
  }
  const inputStyle = { minHeight: 46, paddingHorizontal: 12, fontSize: 16, color: c.ink };
  const border = { borderWidth: 1, borderColor: c.line, borderRadius: 10 };
  return (
    <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
      <Card>
        <Image source={require('../../assets/app-icon-detailed.png')} accessibilityLabel="AnyRyde"
          style={{ width: 56, height: 56, borderRadius: 12 }} />
        <Type kind="heading">Sign in</Type>
        <View style={{ gap: 4 }}>
          <Type kind="hint">Email</Type>
          <TextInput accessibilityLabel="Email" value={email} onChangeText={value => {
            dirty.current = true; setEmail(value);
          }} style={[inputStyle, border]} keyboardType="email-address" autoCapitalize="none"
            autoCorrect={false} textContentType="username" autoComplete="username"
            importantForAutofill="yes" returnKeyType="next" onSubmitEditing={() => passwordInput.current?.focus()} />
        </View>
        <View style={{ gap: 4 }}>
          <Type kind="hint">Password</Type>
          <View style={[border, { flexDirection: 'row', alignItems: 'center' }]}>
            <TextInput ref={passwordInput} accessibilityLabel="Password" value={password}
              onChangeText={setPassword} style={[inputStyle, { flex: 1 }]} secureTextEntry={!visible}
              autoCapitalize="none" autoCorrect={false} autoComplete="current-password"
              textContentType="password" importantForAutofill="yes" returnKeyType="go"
              onSubmitEditing={() => submit(false)} />
            <Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'}
              onPress={() => setVisible(!visible)} style={{ width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={22} color={c.muted} />
            </Pressable>
          </View>
        </View>
        <Button title={busy ? 'Please wait…' : 'Sign in'} disabled={busy} onPress={() => submit(false)} />
        <Pressable accessibilityRole="link" disabled={busy} onPress={() => submit(true)}
          style={{ minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' }}>
          <Text style={{ fontSize: 15, color: c.accent }}>Forgot password?</Text>
        </Pressable>
        {!!message && <Type accessibilityLiveRegion="polite">{message}</Type>}
      </Card>
    </View>
  );
}
