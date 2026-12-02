import React, {useEffect, useState} from 'react';
import {Modal, ScrollView, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {collection, getFirestore, limit, onSnapshot, orderBy, query} from 'firebase/firestore';
import {Button, Card, Type, useColors} from './design';

const quick = ['I am at the pickup spot.', 'I will be there shortly.', 'Please call me.'];
const messageKey = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

export default function RideChat({visible, onClose, service, rideId, uid}) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const c = useColors();
  useEffect(() => {
    if (!visible || !rideId || !service?.auth?.app) return;
    const thread = collection(getFirestore(service.auth.app), 'integrationTests', 'standard',
      'rideRequests', rideId, 'messages');
    return onSnapshot(query(thread, orderBy('createdAt', 'desc'), limit(100)), snapshot => {
      setMessages(snapshot.docs.map(doc => ({id: doc.id, ...doc.data()})).reverse());
      setError('');
    }, () => setError('Messages are unavailable. Try again shortly.'));
  }, [visible, rideId, service]);
  async function send(body) {
    if (!body.trim() || busy) return;
    setBusy(true);
    try {
      await service.message({rideId, body: body.trim(), key: messageKey()});
      setDraft(''); setError('');
    } catch (_) { setError('Could not send. Please try again.'); }
    finally { setBusy(false); }
  }
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={{flex:1,backgroundColor:c.bg,padding:16,gap:12}}>
      <Button secondary title="Back to ride" onPress={onClose} />
      <Type kind="heading">Ride messages</Type>
      <ScrollView style={{flex:1}} contentContainerStyle={{gap:8}}>
        {messages.length ? messages.map(item => <Card key={item.id}>
          <Type kind="hint">{item.senderId === uid ? 'You' : 'Other participant'}</Type>
          <Type>{item.body}</Type>
        </Card>) : <Type>No messages yet.</Type>}
      </ScrollView>
      {!!error && <Type kind="error">{error}</Type>}
      <ScrollView horizontal keyboardShouldPersistTaps="always" style={{flexGrow:0}}>
        <View style={{flexDirection:'row',gap:8}}>{quick.map(value =>
          <Button key={value} secondary title={value} onPress={() => send(value)} />)}</View>
      </ScrollView>
      <TextInput value={draft} onChangeText={setDraft} placeholder="Write a message"
        placeholderTextColor={c.muted} maxLength={1000} multiline accessibilityLabel="Message"
        style={{color:c.ink,borderWidth:1,borderColor:c.line,borderRadius:10,padding:12,minHeight:48}} />
      <Button title={busy ? 'Sending…' : 'Send message'} disabled={busy || !draft.trim()}
        onPress={() => send(draft)} />
    </SafeAreaView>
  </Modal>;
}
