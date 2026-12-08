import React,{useEffect,useState,useRef} from 'react';
import {View,Text,TextInput,Pressable,ScrollView,Switch,AppState,KeyboardAvoidingView,Platform} from 'react-native';
import {collection,getFirestore,limit,onSnapshot,orderBy,query} from 'firebase/firestore';
import * as Speech from 'expo-speech';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import {useColors,Button,Card,Type} from './design';
import RideChat from './RideChat';
import ChatHistory from './ChatHistory';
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
export default function Messages({service,uid,inbox,initialMessageId,onBack,onConversationChange,activeRide}){
  const c=useColors();
  const [selected,setSelected]=useState(initialMessageId||null),[archived,setArchived]=useState(false);
  const [thread,setThread]=useState(null),[draft,setDraft]=useState(''),[pending,setPending]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[auto,setAuto]=useState(false);
  const [opsVoice,setOpsVoice]=useState(true),[rideVoice,setRideVoice]=useState(false);
  const [duringRide,setDuringRide]=useState(false);
  const [voiceReplies,setVoiceReplies]=useState(true);
  const [rideOpen,setRideOpen]=useState(false);
  const [listening,setListening]=useState(false),[dictated,setDictated]=useState(false);
  const [menuOpen,setMenuOpen]=useState(false),[reading,setReading]=useState(false);
  useEffect(()=>{if(!selected)return undefined;let active=true;
    AsyncStorage.getItem('driver:message:draft:'+selected).then(value=>{if(active)setDraft(value||'');}).catch(()=>{});
    return()=>{active=false;};
  },[selected]);
  useSpeechRecognitionEvent('start',()=>{if(!rideOpen)setListening(true)});
  useSpeechRecognitionEvent('end',()=>{if(!rideOpen)setListening(false)});
  useSpeechRecognitionEvent('result',event=>{if(rideOpen)return;const words=event.results?.[0]?.transcript;
    if(words){setDraft(words);setDictated(true);}});
  useSpeechRecognitionEvent('error',event=>{if(!rideOpen){setListening(false);setError(event.message||'Dictation unavailable.')}});
  useEffect(()=>{if(initialMessageId)setSelected(initialMessageId);},[initialMessageId]);
  useEffect(()=>{onConversationChange?.(Boolean(selected));return()=>onConversationChange?.(false);},[selected,onConversationChange]);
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
      setDraft('');AsyncStorage.removeItem('driver:message:draft:'+selected).catch(()=>{});setDictated(false);setPending(null);
      setThread(await service.communication({op:'threadDriver',messageId:selected}));
    }catch(e){setPending({body,status:'failed'});setError(e.message||'Message was not sent.');}
    finally{setBusy(false);}
  }
  const speak=body=>{if(!body)return;Speech.stop();setReading(true);Speech.speak(body,{language:'en-US',rate:0.9,onDone:()=>setReading(false),onStopped:()=>setReading(false),onError:()=>setReading(false)});};
  async function startDictation(){
    if(AppState.currentState!=='active')return;
    try{const permission=await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if(!permission.granted){setError('Microphone or speech recognition permission was denied.');return;}
      setError('');Speech.stop();ExpoSpeechRecognitionModule.start({lang:'en-US',continuous:false,interimResults:false});
    }catch(e){setError(e.message||'Dictation unavailable.');}
  }
  const rows=inbox.items.filter(item=>Boolean(item.archived)===archived);
  const history=thread?[{id:'original',senderId:'operations',body:thread.message.body,createdAt:thread.message.createdAt},
    ...(thread.replies||[]).map(row=>({...row,senderId:row.from===uid?uid:'operations'}))]:[];
  const icon=(name,label,onPress,disabled=false)=><Pressable accessibilityRole="button" accessibilityLabel={label}
    disabled={disabled} onPress={onPress} style={{width:44,height:44,alignItems:'center',justifyContent:'center',opacity:disabled?0.45:1}}>
    <Ionicons name={name} size={22} color={c.accent}/></Pressable>;
  return <View style={{flex:1,backgroundColor:c.bg}}>
    <RideChat visible={rideOpen} onClose={()=>setRideOpen(false)} service={service} rideId={activeRide?.id} uid={uid}/>
    {selected?<KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':'height'} keyboardVerticalOffset={0}>
      <View style={{flexDirection:'row',alignItems:'center',paddingHorizontal:8,borderBottomWidth:1,borderColor:c.line,minHeight:52}}>
        {icon('arrow-back','Back to messages',()=>setSelected(null))}
        <View style={{width:34,height:34,borderRadius:17,backgroundColor:c.soft,alignItems:'center',justifyContent:'center'}}><Ionicons name="person" size={18} color={c.accent}/></View>
        <Text numberOfLines={1} style={{flex:1,color:c.ink,fontSize:17,fontWeight:'700',marginLeft:8}}>AnyRyde Operations</Text>
        {icon(reading?'stop-circle-outline':'volume-high-outline',reading?'Stop reading':'Read conversation aloud',()=>reading?(Speech.stop(),setReading(false)):speak(history.map(row=>row.body).join('. ')))}
        {icon('ellipsis-vertical','Conversation options',()=>setMenuOpen(v=>!v))}
      </View>
      {menuOpen&&message&&<View style={{padding:8,backgroundColor:c.card,borderBottomWidth:1,borderColor:c.line,gap:6}}>
        {[[message.readAt?'Mark unread':'Mark read',message.readAt?'unread':'read'],[message.archived?'Unarchive':'Archive',message.archived?'unarchive':'archive'],
          [message.muted?'Unmute':'Mute',message.muted?'unmute':'mute'],['Remove from inbox','delete']].map(([label,action])=><Pressable key={action}
          accessibilityRole="button" onPress={()=>{setMenuOpen(false);manage(selected,action);}} style={{minHeight:44,justifyContent:'center',paddingHorizontal:12}}>
          <Text style={{fontSize:15,color:c.ink}}>{label}</Text></Pressable>)}
      </View>}
      <View style={{flex:1,paddingHorizontal:12}}>
        <ChatHistory messages={history} uid={uid} colors={c} pending={pending}/>
      </View>
      {!!error&&<Text style={{color:c.alert,fontSize:13,paddingHorizontal:12}}>{error}</Text>}
      {listening&&<View style={{paddingHorizontal:12,paddingVertical:6,flexDirection:'row',alignItems:'center',gap:8}}>
        <Text style={{flex:1,color:c.ink,fontSize:14}}>Listening… {draft}</Text>
        <Button secondary title="Cancel" onPress={()=>{ExpoSpeechRecognitionModule.abort();setListening(false);}}/>
        <Button secondary title="Done" onPress={()=>ExpoSpeechRecognitionModule.stop()}/>
      </View>}
      {dictated&&!listening&&<View style={{paddingHorizontal:12,flexDirection:'row',alignItems:'center',gap:8}}>
        <Text style={{flex:1,color:c.muted,fontSize:13}}>Review before sending</Text>
        {icon('volume-medium-outline','Read transcription back',()=>speak(draft))}
        {icon('refresh','Retry dictation',startDictation)}
        {icon('trash-outline','Discard transcription',()=>{setDraft('');setDictated(false);})}
      </View>}
      <View style={{flexDirection:'row',alignItems:'flex-end',paddingHorizontal:8,paddingVertical:6,borderTopWidth:1,borderColor:c.line,gap:4}}>
        <TextInput value={draft} onChangeText={value=>{setDraft(value);AsyncStorage.setItem('driver:message:draft:'+selected,value).catch(()=>{});}} placeholder="Message" placeholderTextColor={c.muted}
          accessibilityLabel="Message" multiline maxLength={320} style={{flex:1,maxHeight:112,color:c.ink,backgroundColor:c.card,borderWidth:1,borderColor:c.line,borderRadius:20,paddingHorizontal:12,paddingVertical:10,minHeight:44,fontSize:15}}/>
        {voiceReplies&&icon('mic-outline','Dictate message',startDictation,listening)}
        {icon('send','Send message',send,busy||!draft.trim()||listening)}
      </View>
    </KeyboardAvoidingView>:<View style={{flex:1,padding:12,gap:8}}>
      <Pressable accessibilityRole="button" onPress={onBack} style={{minHeight:44,flexDirection:'row',alignItems:'center',gap:8}}>
        <Ionicons name="arrow-back" size={23} color={c.accent}/><Text style={{color:c.ink,fontSize:16}}>Back</Text></Pressable>
      <Text accessibilityRole="header" style={{color:c.ink,fontSize:24,fontWeight:'700'}}>Messages</Text>
      {!!inbox.error&&<Type kind="error">{inbox.error}</Type>}{!!error&&<Type kind="error">{error}</Type>}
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
    </View>}
  </View>;
}
