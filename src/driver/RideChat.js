import React,{useEffect,useState} from 'react';
import {KeyboardAvoidingView,Modal,Platform,Pressable,Text,TextInput,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {collection,getFirestore,limit,onSnapshot,orderBy,query} from 'firebase/firestore';
import Ionicons from '@expo/vector-icons/Ionicons';
import {useColors} from './design';
import ChatHistory from './ChatHistory';

const quick=['I am at the pickup spot.','I will be there shortly.','Please call me.'];
const messageKey=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
export default function RideChat({visible,onClose,service,rideId,uid}){
  const [messages,setMessages]=useState([]),[draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[menu,setMenu]=useState(false);
  const c=useColors();
  useEffect(()=>{
    if(!visible||!rideId||!service?.auth?.app)return undefined;
    const thread=collection(getFirestore(service.auth.app),'integrationTests','standard','rideRequests',rideId,'messages');
    return onSnapshot(query(thread,orderBy('createdAt','desc'),limit(100)),snapshot=>{
      setMessages(snapshot.docs.map(doc=>({id:doc.id,...doc.data()})).reverse());setError('');
    },()=>setError('Messages are unavailable. Try again shortly.'));
  },[visible,rideId,service]);
  async function send(body){if(!body.trim()||busy)return;setBusy(true);
    try{await service.message({rideId,body:body.trim(),key:messageKey()});setDraft('');setError('');}
    catch(_){setError('Could not send. Please try again.');}finally{setBusy(false);}}
  const action=(name,label,onPress,disabled=false)=><Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    onPress={onPress} style={{width:44,height:44,alignItems:'center',justifyContent:'center',opacity:disabled?0.5:1}}>
    <Ionicons name={name} size={22} color={c.accent}/></Pressable>;
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={{flex:1,backgroundColor:c.bg}} edges={['top','bottom']}>
      <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':'height'}>
        <View style={{minHeight:52,flexDirection:'row',alignItems:'center',paddingHorizontal:8,borderBottomWidth:1,borderColor:c.line}}>
          {action('arrow-back','Back to ride',onClose)}
          <View style={{width:34,height:34,borderRadius:17,backgroundColor:c.soft,alignItems:'center',justifyContent:'center'}}><Ionicons name="person" size={18} color={c.accent}/></View>
          <Text numberOfLines={1} style={{flex:1,color:c.ink,fontSize:17,fontWeight:'700',marginLeft:8}}>Ride conversation</Text>
          {action('ellipsis-vertical','Quick messages',()=>setMenu(v=>!v))}
        </View>
        {menu&&<View style={{backgroundColor:c.card,paddingHorizontal:12,borderBottomWidth:1,borderColor:c.line}}>
          {quick.map(value=><Pressable key={value} accessibilityRole="button" onPress={()=>{setMenu(false);send(value);}}
            style={{minHeight:44,justifyContent:'center'}}><Text style={{color:c.ink,fontSize:14}}>{value}</Text></Pressable>)}
        </View>}
        <View style={{flex:1,paddingHorizontal:12}}><ChatHistory messages={messages} uid={uid} colors={c}/></View>
        {!!error&&<Text style={{color:c.alert,fontSize:13,paddingHorizontal:12}}>{error}</Text>}
        <View style={{flexDirection:'row',alignItems:'flex-end',paddingHorizontal:8,paddingVertical:6,borderTopWidth:1,borderColor:c.line,gap:4}}>
          <TextInput value={draft} onChangeText={setDraft} placeholder="Message" placeholderTextColor={c.muted}
            maxLength={1000} multiline accessibilityLabel="Message" style={{flex:1,maxHeight:112,color:c.ink,backgroundColor:c.card,borderWidth:1,borderColor:c.line,borderRadius:20,paddingHorizontal:12,paddingVertical:10,minHeight:44,fontSize:15}}/>
          {action('send','Send message',()=>send(draft),busy||!draft.trim())}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}
