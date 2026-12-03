import React,{useEffect,useRef} from 'react';
import {ScrollView,Text,View} from 'react-native';

const asDate=value=>value?.toDate?.()||(value?new Date(value):null);
export default function ChatHistory({messages,uid,colors,pending}){
  const scroll=useRef(null),nearBottom=useRef(true),first=useRef(true);
  useEffect(()=>{if(first.current||nearBottom.current)requestAnimationFrame(()=>scroll.current?.scrollToEnd({animated:!first.current}));first.current=false;},[messages.length,pending?.status]);
  let day='';
  return <ScrollView ref={scroll} style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled"
    onScroll={event=>{const {contentOffset,contentSize,layoutMeasurement}=event.nativeEvent;
      nearBottom.current=contentSize.height-contentOffset.y-layoutMeasurement.height<90;}}
    scrollEventThrottle={100} contentContainerStyle={{paddingVertical:12,gap:6}}>
    {messages.map(item=>{
      const date=asDate(item.createdAt),label=date&&!Number.isNaN(date.getTime())?date.toDateString():'';
      const separator=label&&label!==day;day=label;
      const outgoing=item.senderId===uid;
      return <React.Fragment key={item.id}>
        {separator&&<Text style={{alignSelf:'center',color:colors.muted,fontSize:12,marginVertical:8}}>{date.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}</Text>}
        <View style={{alignSelf:outgoing?'flex-end':'flex-start',maxWidth:'82%',minWidth:72,backgroundColor:outgoing?colors.soft:colors.card,
          borderColor:colors.line,borderWidth:1,borderRadius:16,paddingHorizontal:12,paddingVertical:8}}>
          <Text style={{color:colors.ink,fontSize:15,lineHeight:21}}>{item.body}</Text>
          <Text style={{color:colors.muted,fontSize:11,alignSelf:'flex-end',marginTop:3}}>{date&&!Number.isNaN(date.getTime())?date.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'Sending…'}</Text>
        </View>
      </React.Fragment>;
    })}
    {pending&&<View style={{alignSelf:'flex-end',maxWidth:'82%',backgroundColor:colors.soft,borderRadius:16,padding:10}}>
      <Text style={{color:colors.ink,fontSize:15}}>{pending.body}</Text>
      <Text style={{color:pending.status==='failed'?colors.alert:colors.muted,fontSize:11,alignSelf:'flex-end'}}>{pending.status==='failed'?'Not sent · tap Send to retry':'Sending…'}</Text>
    </View>}
  </ScrollView>;
}
