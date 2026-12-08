import React,{useEffect,useState} from 'react';
import {Pressable,TextInput,View} from 'react-native';
import {Button,Type,useColors} from './design';

const tags={
  rider:{positive:[['professional','Professional'],['clean_vehicle','Clean vehicle'],['safe_driving','Safe driving'],['friendly','Friendly'],['on_time','On time'],['good_communication','Good communication']],
    negative:[['late_arrival','Late arrival'],['vehicle_cleanliness','Vehicle cleanliness concern'],['driving_concern','Driving concern'],['communication_concern','Communication concern'],['unprofessional','Unprofessional behavior']]},
  driver:{positive:[['ready_at_pickup','Ready at pickup'],['respectful','Respectful'],['good_communication','Good communication'],['accurate_pickup','Accurate pickup location'],['considerate','Clean and considerate']],
    negative:[['late_to_pickup','Late to pickup'],['incorrect_pickup','Incorrect pickup location'],['disrespectful','Disrespectful behavior'],['communication_concern','Communication concern'],['passenger_behavior','Passenger behavior concern']]},
};
export function ReputationSummary({service,role}){
  const [data,setData]=useState(null),[error,setError]=useState('');
  useEffect(()=>{let active=true;service?.reputation({op:'ratingOwn',role}).then(v=>{if(active)setData(v);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[service,role]);
  if(!service)return null;
  const recent=data?.windows?.[0];
  return <View style={{gap:4}}>
    <Type kind="heading">Ratings and reliability</Type>
    {error?<Type kind="error">{error}</Type>:!data?<Type>Loading reputation…</Type>:<>
      <Type>{data.ratingCount?`${data.rating} stars · ${data.ratingCount} published ratings`:'No published ratings yet'}</Type>
      <Type>{data.windows?.[2]?.completed||0} completed rides</Type>
      <Type>{recent?.insufficientHistory?'Insufficient history for a 30-day cancellation rate':`${Math.round(recent.cancellationRate*100)}% 30-day attributable cancellation rate`}</Type>
    </>}
  </View>;
}
export function PublicReputation({service,rideId,subjectRole,subjectId}){
  const [data,setData]=useState(null);
  useEffect(()=>{if(!service||!rideId||!subjectId)return;let active=true;
    service.reputation({op:'ratingPublic',rideId,subjectRole,subjectId})
      .then(v=>{if(active)setData(v);}).catch(()=>{});
    return()=>{active=false;};
  },[service,rideId,subjectRole,subjectId]);
  if(!data)return null;
  return <Type kind="hint">{data.ratingCount?`${data.rating} ★ (${data.ratingCount} ratings)`:'No published ratings'} · {data.completedRides} completed rides{data.recentCancellationRate!=null?` · ${Math.round(data.recentCancellationRate*100)}% recent cancellation rate`:''}</Type>;
}
export function RateRide({service,ride,role,onDone}){
  const c=useColors();
  const [stars,setStars]=useState(0),[selected,setSelected]=useState([]),[comment,setComment]=useState(''),
    [busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false);
  if(!service||ride?.status!=='completed'||done)return null;
  const available=tags[role][stars>=4?'positive':'negative'];
  async function submit(){
    setBusy(true);setError('');
    try{await service.reputation({op:'ratingSubmit',rideId:ride.id,stars,tags:selected,comment});setDone(true);onDone?.();}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <View style={{gap:8}}>
    <Type kind="heading">Rate your {role==='rider'?'driver':'rider'}</Type>
    <View style={{flexDirection:'row',gap:8}}>{[1,2,3,4,5].map(n=><Pressable key={n} accessibilityRole="button"
      accessibilityLabel={`${n} stars`} onPress={()=>{setStars(n);setSelected([]);}}
      style={{minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center'}}><Type>{n<=stars?'★':'☆'}</Type></Pressable>)}</View>
    {stars>0&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>{available.map(([code,label])=><Pressable key={code}
      accessibilityRole="checkbox" accessibilityState={{checked:selected.includes(code)}}
      onPress={()=>setSelected(v=>v.includes(code)?v.filter(x=>x!==code):v.length<5?[...v,code]:v)}
      style={{minHeight:44,padding:8,justifyContent:'center',borderWidth:1,borderColor:c.line,backgroundColor:selected.includes(code)?c.soft:c.card,borderRadius:8}}>
      <Type>{selected.includes(code)?'✓ ':''}{label}</Type></Pressable>)}</View>}
    <TextInput accessibilityLabel="Private written feedback" placeholder="Private feedback (optional)" placeholderTextColor={c.muted} value={comment}
      onChangeText={setComment} maxLength={1000} multiline style={{color:c.ink,borderColor:c.line,borderWidth:1,borderRadius:8,minHeight:52,padding:8}}/>
    {error&&<Type kind="error">{error}</Type>}
    <Button title={busy?'Submitting…':'Submit rating'} disabled={busy||!stars} onPress={submit}/>
    <Button secondary title="Skip for now" onPress={()=>{setDone(true);onDone?.();}}/>
  </View>;
}
