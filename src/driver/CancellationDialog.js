import React, {useState} from 'react';
import {Modal, Pressable, ScrollView, TextInput, View} from 'react-native';
import {Button, Type, useColors} from './design';

const reasons=[
  ['mechanical_issue','Vehicle or mechanical issue'], ['personal_emergency','Personal emergency'],
  ['unable_to_reach','Unable to reach pickup'], ['passenger_absent','Passenger not at pickup'],
  ['unable_to_contact','Unable to contact passenger'], ['passenger_requested','Passenger requested cancellation'],
  ['incorrect_information','Incorrect passenger or trip information'], ['safety_concern','Safety concern'],
  ['other','Other'],
];
export default function CancellationDialog({visible,onClose,onSubmit}){
  const [reason,setReason]=useState(''),[comment,setComment]=useState(''),[busy,setBusy]=useState(false);
  const c=useColors();
  async function submit(){
    if(!reason||(reason==='other'&&comment.trim().length<3))return;
    setBusy(true);
    try{if(await onSubmit({reasonCode:reason,comment:comment.trim()}))onClose();}
    finally{setBusy(false);}
  }
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={{flex:1,justifyContent:'flex-end',backgroundColor:'#0008'}}>
      <View style={{maxHeight:'88%',margin:12,backgroundColor:c.card,borderRadius:18,padding:16,gap:12}}>
        <Type kind="heading">Cancel ride</Type><Type>Choose a reason.</Type>
        <ScrollView keyboardShouldPersistTaps="handled">
          {reasons.map(([code,label])=><Pressable key={code} accessibilityRole="radio"
            accessibilityState={{selected:reason===code}} onPress={()=>setReason(code)}
            style={{minHeight:44,justifyContent:'center',paddingHorizontal:12,borderRadius:8,
              backgroundColor:reason===code?c.soft:c.card,marginVertical:2}}><Type>{label}</Type></Pressable>)}
          <TextInput accessibilityLabel="Additional details" placeholder="Additional details"
            placeholderTextColor={c.muted} value={comment} onChangeText={setComment} maxLength={500}
            multiline style={{color:c.ink,borderColor:c.line,borderWidth:1,borderRadius:8,minHeight:52,padding:10}}/>
          {reason==='other'&&comment.trim().length<3&&<Type kind="hint">Briefly explain your reason.</Type>}
        </ScrollView>
        <Button title={busy?'Cancelling…':'Confirm cancellation'} disabled={busy||!reason||(reason==='other'&&comment.trim().length<3)} onPress={submit}/>
        <Button secondary title="Return to ride" onPress={onClose}/>
      </View>
    </View>
  </Modal>;
}
