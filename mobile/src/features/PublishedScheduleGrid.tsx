import { useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useTheme } from '../ui/theme';

export type PublishedScheduleItem = {
  id: string;
  title: string;
  time: string;
  startMinute?: number;
  endMinute?: number;
  detail?: string;
  cancelled?: boolean;
  color?: string;
  onPress(): void;
};
export type PublishedScheduleDay = { key: string; label: string; items: PublishedScheduleItem[] };

export function clockMinute(value: string, zone?: string): number | undefined {
  if (!zone) {
    const match=/^(\d{2}):(\d{2})/.exec(value);
    return match ? Number(match[1])*60+Number(match[2]) : undefined;
  }
  try {
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value));
    return Number(parts.find(part=>part.type==='hour')?.value)*60+Number(parts.find(part=>part.type==='minute')?.value);
  } catch { return undefined; }
}
export function scheduleInterval(start: string, end: string, zone?: string) {
  const startMinute=clockMinute(start,zone), endMinute=clockMinute(end,zone);
  return {startMinute,endMinute: endMinute!==undefined&&startMinute!==undefined&&endMinute<=startMinute?1440:endMinute};
}

/** One shared time axis, with parallel lanes for simultaneous entries. The
 * minimum height keeps short meetings identifiable without covering each other. */
export function scheduleLanes(items: PublishedScheduleItem[]) {
  const timed=items.filter(item=>Number.isFinite(item.startMinute)&&Number.isFinite(item.endMinute)&&item.endMinute!>item.startMinute!).sort((a,b)=>a.startMinute!-b.startMinute!||a.endMinute!-b.endMinute!);
  const ends:number[]=[];
  const placed=timed.map(item=>{
    const start=item.startMinute!,end=Math.min(1440,Math.max(item.endMinute!,start+36));
    let lane=ends.findIndex(value=>value<=start);
    if(lane<0)lane=ends.length;
    ends[lane]=end;
    return {item,start,end,lane};
  });
  return {placed, lanes:Math.max(1,ends.length), allDay:items.filter(item=>!timed.includes(item))};
}

export function PublishedScheduleGrid({ days, label = 'Published timetable' }: { days: PublishedScheduleDay[]; label?: string }) {
  const { colors } = useTheme(), { width } = useWindowDimensions();
  const [allDayExpanded,setAllDayExpanded]=useState(false);
  const columns=days.map(day=>({day,...scheduleLanes(day.items)}));
  const blocks=columns.flatMap(column=>column.placed);
  const start=blocks.length?Math.max(0,Math.floor(Math.min(...blocks.map(item=>item.start))/60)*60):8*60;
  const end=blocks.length?Math.min(1440,Math.ceil(Math.max(...blocks.map(item=>item.end))/60)*60):17*60;
  const height=Math.max(60,end-start),maximumAllDay=Math.max(0,...columns.map(column=>column.allDay.length));
  const allDayHeight=(allDayExpanded?maximumAllDay:Math.min(3,maximumAllDay))*42+(maximumAllDay>3?30:0);
  const hours=Array.from({length:Math.ceil(height/60)+1},(_,index)=>start+index*60);
  const gutter=50, available=Math.min(920,Math.max(250,width-40))-gutter;
  const columnWidth=Math.max(columns.length===1?available:126,available/Math.max(1,days.length));
  const card=(item:PublishedScheduleItem,style:object)=> <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.time}, ${item.title}${item.detail?`, ${item.detail}`:''}${item.cancelled?', cancelled':''}`} onPress={item.onPress} style={({pressed})=>[style,{paddingHorizontal:6,paddingVertical:4,borderLeftWidth:3,borderLeftColor:item.cancelled?colors.danger:item.color??colors.link,backgroundColor:colors.surfaceSoft,borderRadius:7,opacity:pressed?.7:1,overflow:'hidden'}]}>
    <Text numberOfLines={1} style={{color:item.cancelled?colors.danger:item.color??colors.link,fontSize:11,fontWeight:'700'}}>{item.time}</Text>
    <Text numberOfLines={2} style={{color:colors.ink,fontSize:13,fontWeight:'600'}}>{item.title}</Text>
    {item.detail?<Text numberOfLines={1} style={{color:colors.muted,fontSize:11}}>{item.detail}</Text>:null}
  </Pressable>;
  return <ScrollView horizontal style={{maxWidth:'100%'}} accessibilityLabel={label} showsHorizontalScrollIndicator={columns.length>1}>
    <View style={{flexDirection:'row'}}>
      <View style={{width:gutter}}><View style={{height:40+allDayHeight}}/>{hours.map(time=><Text key={time} style={{position:'absolute',top:34+allDayHeight+time-start,color:colors.muted,fontSize:11}}>{`${String(Math.floor(time/60)%24).padStart(2,'0')}:00`}</Text>)}</View>
      {columns.map(column=>{
        const cellWidth=Math.max(columnWidth,column.lanes*112),laneWidth=cellWidth/column.lanes;
        return <View key={column.day.key} style={{width:cellWidth,borderLeftWidth:1,borderColor:colors.border}}>
          <Text accessibilityRole="header" style={{height:40,textAlign:'center',paddingTop:10,color:colors.ink,fontSize:13,fontWeight:'700'}}>{column.day.label}</Text>
          {allDayHeight>0?<View style={{height:allDayHeight,gap:3,paddingHorizontal:3}}>{(allDayExpanded?column.allDay:column.allDay.slice(0,3)).map(item=>card(item,{height:39}))}{column.allDay.length>3?<Pressable accessibilityRole="button" accessibilityLabel={allDayExpanded?'Show fewer all-day entries':`Show ${column.allDay.length-3} more all-day entries`} onPress={()=>setAllDayExpanded(value=>!value)} style={{minHeight:26,justifyContent:'center',paddingHorizontal:6}}><Text style={{color:colors.link,fontSize:12,fontWeight:'600'}}>{allDayExpanded?'Show fewer':`+${column.allDay.length-3} more`}</Text></Pressable>:null}</View>:null}
          <View style={{height,position:'relative',borderBottomWidth:1,borderColor:colors.border}}>
            {hours.map(time=><View key={time} pointerEvents="none" style={{position:'absolute',top:time-start,left:0,right:0,borderTopWidth:1,borderColor:colors.border}}/>)}
            {column.placed.map(({item,start:at,end:until,lane})=>card(item,{position:'absolute',top:at-start,height:Math.max(28,until-at-2),left:lane*laneWidth+2,width:laneWidth-4}))}
          </View>
        </View>;
      })}
    </View>
  </ScrollView>;
}
