import React,{useEffect,useState,useRef} from 'react';
import {View,Text,TextInput,Pressable,ScrollView,Switch,AppState} from 'react-native';
import {collection,getFirestore,limit,onSnapshot,orderBy,query} from 'firebase/firestore';
import * as Speech from 'expo-speech';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import {useColors,Button,Card,Type} from './design';
import RideChat from './RideChat';
import {ExpoSpeechRecognitionModule,useSpeechRecognitionEvent} from 'expo-speech-recognition';

export function useMessageInbox(service,uid){
  const [items,setItems]=useState([]),[error,setError]=useState('');
  useEffect(()=>{
    if(!service?.auth?.app||!uid)return undefined;
    const ref=collection(getFirestore(service.auth.app),'driverInbox',uid,'messages');
    return onSnapshot(query(ref,orderBy('createdAt','desc'),limit(100)),snap=>{
      setItems(snap.docs.map(doc=>({id:doc.id,...doc.data()})).filter(item=>!item.deleted));setError('');
    },()=>setError('Messages are temporarily unavailable.'));
  },[service,uid]);
  return {items,error,unread:items.filter(item=>!item.readAt&&!item.archived).length};
}
export function useMessageAnnouncements(inbox,online,activeRide){
  const seen=useRef(new Map()),primed=useRef(false);
  useEffect(()=>{
    const rows=inbox.items;
    if(!primed.current){rows.forEach(item=>seen.current.set(item.id,item.lastMessageAt?.seconds||item.createdAt?.seconds||0));primed.current=true;return;}
    if(AppState.currentState!=='active'||!online)return;
    let cancelled=false;
    AsyncStorage.multiGet(['driver:voice:auto','driver:voice:ops','driver:voice:duringRide']).then(values=>{
      const prefs=Object.fromEntries(values);
      if(cancelled||prefs['driver:voice:auto']!=='on'||prefs['driver:voice:ops']==='off'||
        (activeRide&&prefs['driver:voice:duringRide']!=='on'))return;
      const fresh=rows.filter(item=>{
        const at=item.lastMessageAt?.seconds||item.createdAt?.seconds||0;
        const prior=seen.current.get(item.id)||0;seen.current.set(item.id,at);
        return at>prior&&!item.muted&&!item.readAt;
      });
      if(fresh.length){Speech.stop();Speech.speak('New message from AnyRyde Operations. '+(fresh[0].lastBody||fresh[0].body),
        {language:'en-US',rate:0.9});}
    }).catch(()=>{});
    return()=>{cancelled=true;};
  },[inbox.items,online,activeRide]);
  useEffect(()=>()=>{Speech.stop();},[]);
}
export function useRiderAnnouncements(service,uid,rideId,online){
  const seen=useRef(new Set()),primed=useRef(false);
  useEffect(()=>{
    primed.current=false;seen.current.clear();
    if(!rideId||!service?.auth?.app)return undefined;
    const ref=collection(getFirestore(service.auth.app),'integrationTests','standard','rideRequests',rideId,'messages');
    return onSnapshot(query(ref,orderBy('createdAt','desc'),limit(20)),snapshot=>{
      const rows=snapshot.docs.map(doc=>({id:doc.id,...doc.data()}));
      if(!primed.current){rows.forEach(row=>seen.current.add(row.id));primed.current=true;return;}
      const fresh=rows.filter(row=>!seen.current.has(row.id)&&row.senderId!==uid);
      rows.forEach(row=>seen.current.add(row.id));
      if(!fresh.length||!online||AppState.currentState!=='active')return;
      AsyncStorage.multiGet(['driver:voice:auto','driver:voice:ride','driver:voice:duringRide'])
        .then(values=>{const p=Object.fromEntries(values);
          if(p['driver:voice:auto']==='on'&&p['driver:voice:ride']==='on'&&p['driver:voice:duringRide']==='on'){
            Speech.stop();Speech.speak('New message from your rider. '+fresh[0].body,{language:'en-US',rate:0.9});
          }}).catch(()=>{});
    },()=>{});
  },[service,uid,rideId,online]);
}

const stamp=value=>{
  const date=value?.toDate?.() || (value?new Date(value):null);
  return date&&!Number.isNaN(date.getTime())?date.toLocaleString():'';
};
export default function Messages({service,uid,inbox,initialMessageId,onBack,activeRide}){
  const c=useColors();
  const [selected,setSelected]=useState(initialMessageId||null),[archived,setArchived]=useState(false);
  const [thread,setThread]=useState(null),[draft,setDraft]=useState(''),[pending,setPending]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[auto,setAuto]=useState(false);
  const [opsVoice,setOpsVoice]=useState(true),[rideVoice,setRideVoice]=useState(false);
  const [duringRide,setDuringRide]=useState(false);
  const [voiceReplies,setVoiceReplies]=useState(true);
  const [rideOpen,setRideOpen]=useState(false);
  const [listening,setListening]=useState(false),[dictated,setDictated]=useState(false);
  useSpeechRecognitionEvent('start',()=>setListening(true));
  useSpeechRecognitionEvent('end',()=>setListening(false));
  useSpeechRecognitionEvent('result',event=>{const words=event.results?.[0]?.transcript;
    if(words){setDraft(words);setDictated(true);}});
  useSpeechRecognitionEvent('error',event=>{setListening(false);setError(event.message||'Dictation unavailable.');});
  useEffect(()=>{if(initialMessageId)setSelected(initialMessageId);},[initialMessageId]);
  useEffect(()=>{Promise.all(['auto','ops','ride','duringRide','replies'].map(k=>AsyncStorage.getItem('driver:voice:'+k)))
    .then(([a,o,r,d,v])=>{setAuto(a==='on');setOpsVoice(o!=='off');setRideVoice(r==='on');setDuringRide(d==='on');setVoiceReplies(v!=='off');}).catch(()=>{});},[]);
  useEffect(()=>()=>{Speech.stop();ExpoSpeechRecognitionModule.abort();},[]);
  const message=inbox.items.find(item=>item.id===selected);
  useEffect(()=>{
    if(!selected)return;
    let live=true;
    const load=()=>service.communication({op:'threadDriver',messageId:selected})
      .then(value=>{if(live){setThread(value);setError('');}})
      .catch(()=>{if(live)setError('Conversation unavailable.');});
    load();
    return()=>{live=false;};
  },[selected,service,message?.replyCount]);
  useEffect(()=>{if(!selected||!message||message.readAt)return;
    service.communication({op:'manage',messageId:selected,action:'read'}).catch(()=>{});
  },[selected,message,service]);
  async function manage(id,action){
    setBusy(true);setError('');
    try{await service.communication({op:'manage',messageId:id,action});
      if(action==='delete'||action==='archive')setSelected(null);
    }catch(e){setError(e.message||'Could not update this conversation.');}
    finally{setBusy(false);}
  }
  async function send(){
    const body=draft.trim();if(!body||busy||!selected)return;
    const key=pending?.body===body?pending.key:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    setBusy(true);setPending({body,key,status:'sending'});setError('');
    try{await service.communication({op:'reply',messageId:selected,body,key});
      setDraft('');setDictated(false);setPending(null);
      setThread(await service.communication({op:'threadDriver',messageId:selected}));
    }catch(e){setPending({body,status:'failed'});setError(e.message||'Message was not sent.');}
    finally{setBusy(false);}
  }
  const speak=body=>{Speech.stop();Speech.speak(body,{language:'en-US',rate:0.9});};
  async function startDictation(){
    if(AppState.currentState!=='active')return;
    try{const permission=await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if(!permission.granted){setError('Microphone or speech recognition permission was denied.');return;}
      setError('');Speech.stop();ExpoSpeechRecognitionModule.start({lang:'en-US',continuous:false,interimResults:false});
    }catch(e){setError(e.message||'Dictation unavailable.');}
  }
  const rows=inbox.items.filter(item=>Boolean(item.archived)===archived);
  return <View style={{flex:1,padding:12,backgroundColor:c.bg,gap:8}}>
    <RideChat visible={rideOpen} onClose={()=>setRideOpen(false)} service={service} rideId={activeRide?.id} uid={uid}/>
    <Pressable accessibilityRole="button" onPress={()=>selected?setSelected(null):onBack()} style={{minHeight:44,flexDirection:'row',alignItems:'center',gap:8}}>
      <Ionicons name="arrow-back" size={23} color={c.accent}/><Text style={{color:c.ink,fontSize:16}}>{selected?'Messages':'Back'}</Text>
    </Pressable>
    <Text accessibilityRole="header" style={{color:c.ink,fontSize:24,fontWeight:'700'}}>{selected?'Conversation':'Messages'}</Text>
    {!!inbox.error&&<Type kind="error">{inbox.error}</Type>}{!!error&&<Type kind="error">{error}</Type>}
    {selected?<>
      <ScrollView style={{flex:1}} contentContainerStyle={{gap:8,paddingBottom:16}}>
        {thread&&<Card><Type kind="hint">AnyRyde Operations · {stamp(thread.message.createdAt)}</Type><Type>{thread.message.body}</Type></Card>}
        {(thread?.replies||[]).map(row=><Card key={row.id}><Type kind="hint">{row.from===uid?'You':'AnyRyde Operations'} · {stamp(row.createdAt)}</Type><Type>{row.body}</Type></Card>)}
        {pending&&<Card><Type kind="hint">You · {pending.status}</Type><Type>{pending.body}</Type>
          {pending.status==='failed'&&<Button secondary title="Retry" onPress={send}/>}</Card>}
      </ScrollView>
      <View style={{flexDirection:'row',gap:8}}>
        <Button secondary title="Read aloud" onPress={()=>speak([thread?.message?.body,...(thread?.replies||[]).map(r=>r.body)].filter(Boolean).join('. '))}/>
        <Button secondary title="Stop" onPress={()=>Speech.stop()}/>
      </View>
      <TextInput value={draft} onChangeText={setDraft} placeholder="Write a reply" placeholderTextColor={c.muted}
        accessibilityLabel="Message" multiline maxLength={320} style={{color:c.ink,borderWidth:1,borderColor:c.line,borderRadius:10,padding:12,minHeight:48}}/>
      <View style={{flexDirection:'row',gap:8}}>
        {voiceReplies&&<Button secondary title={listening?'Stop listening':'Dictate'} onPress={()=>listening?ExpoSpeechRecognitionModule.stop():startDictation()}/>}
        {dictated&&<Button secondary title="Read back" onPress={()=>speak(draft)}/>}
        {dictated&&<Button secondary title="Cancel dictation" onPress={()=>{ExpoSpeechRecognitionModule.abort();setDraft('');setDictated(false);}}/>}
      </View>
      {dictated&&<Type kind="hint">Review the transcription before sending. Send always requires a tap.</Type>}
      <Button title={busy?'Sending…':'Send reply'} disabled={busy||!draft.trim()} onPress={send}/>
      {message&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
        <Button secondary title={message.readAt?'Mark unread':'Mark read'} onPress={()=>manage(selected,message.readAt?'unread':'read')}/>
        <Button secondary title={message.archived?'Unarchive':'Archive'} onPress={()=>manage(selected,message.archived?'unarchive':'archive')}/>
        <Button secondary title={message.muted?'Unmute':'Mute'} onPress={()=>manage(selected,message.muted?'unmute':'mute')}/>
        <Button secondary title="Remove from inbox" onPress={()=>manage(selected,'delete')}/>
      </View>}
    </>:<>
      <View style={{flexDirection:'row',gap:8}}><Button secondary={!archived} title="Inbox" onPress={()=>setArchived(false)}/>
        <Button secondary={archived} title="Archived" onPress={()=>setArchived(true)}/></View>
      <ScrollView style={{flex:1}} contentContainerStyle={{gap:8}}>
        {!archived&&activeRide?.id&&<Pressable accessibilityRole="button" onPress={()=>setRideOpen(true)}>
          <Card><Type kind="heading">Current rider conversation</Type><Type kind="hint">Open ride messages</Type></Card></Pressable>}
        {rows.map(item=><Pressable key={item.id} accessibilityRole="button" onPress={()=>setSelected(item.id)}>
          <Card><Type kind="heading">{!item.readAt?'● ':''}AnyRyde Operations</Type>
            <Type>{item.lastBody||item.body}</Type><Type kind="hint">{stamp(item.lastMessageAt||item.createdAt)}</Type></Card>
        </Pressable>)}
        {!rows.length&&<Type>{archived?'No archived conversations.':'No messages yet.'}</Type>}
        <Card><Type kind="heading">Voice and messaging</Type>
          {[[auto,setAuto,'auto','Automatic read aloud'],[opsVoice,setOpsVoice,'ops','Operations messages'],
            [rideVoice,setRideVoice,'ride','Rider messages'],[voiceReplies,setVoiceReplies,'replies','Voice replies'],
            [duringRide,setDuringRide,'duringRide','Announce during active rides']]
            .map(([value,set,k,label])=><View key={k} style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:48}}>
              <Type>{label}</Type><Switch value={value} onValueChange={v=>{set(v);AsyncStorage.setItem('driver:voice:'+k,v?'on':'off');}}/></View>)}
          <Type kind="hint">Announcements play only while this screen is open and the driver is online. Dictation is awaiting device verification.</Type>
        </Card>
      </ScrollView>
    </>}
  </View>;
}
