import * as Crypto from 'expo-crypto';
import type { FeeChargeSeries } from '../../../packages/contracts/src/wire/features/office/feeBatchApi';
import { useApi } from '../lib/query';
import { ControlButton, Facts } from '../ui/DomainControls';
import { Button, Empty, Loading, Notice, Row, Section } from '../ui/components';
import { eventMoney } from './EventFields';
import { SetupCommandStatus,useSetupCommand } from './SetupCommand';

export function FeesSeries({ schoolId,href,id,onNavigate,disabled }:{
  schoolId:string;href:string;id?:string|null;onNavigate(href:string):void;disabled:boolean;
}) {
  const root=`/api/v1/schools/${encodeURIComponent(schoolId)}/fees/charge-series/`;
  const list=useApi<{today:string;items:FeeChargeSeries[]}>(id?null:root);
  const detail=useApi<FeeChargeSeries&{today:string}>(id?root+id+'/':null);
  const write=useSetupCommand(schoolId,href);
  const row=detail.data?.id===id?detail.data:undefined;
  const destination=(values:Record<string,string>)=>{
    const target=new URL(href,'https://thatcampus.invalid');
    for(const [key,value] of Object.entries(values)){if(value)target.searchParams.set(key,value);else target.searchParams.delete(key);}
    onNavigate(target.pathname+target.search);
  };
  const locked=disabled||write.locked;
  if(id)return <Section title={row?.name??'Fee structure'}>
    <SetupCommandStatus writer={write}/>
    {detail.isPending?<Loading/>:detail.isError||!row?<Empty title="Fee structure unavailable" onRetry={()=>void detail.refetch()}/>:
    <>
      <Facts items={[{label:'Charge per person',value:eventMoney(row.amount_paise)},{label:'Frequency',value:row.cadence},{label:'Next due date',value:row.next_due_on},{label:'Status',value:row.status}]}/>
      {row.status==='active'?<Button title="Review next charge collection" disabled={locked} onPress={()=>destination({view:'series-run',series:row.id})}/>:null}
      {row.status!=='complete'?<>
        <ControlButton title="Edit structure" disabled={locked} onPress={()=>destination({view:'series-edit',series:row.id})}/>
        <ControlButton title={row.status==='paused'?'Resume structure':'Pause structure'} disabled={locked} onPress={()=>{
          void write.run({operation:'feeSeries',resource:row.id,method:'PATCH',body:{action:row.status==='paused'?'resume':'pause',command_id:Crypto.randomUUID(),expected_revision:row.revision}}).then(saved=>{if(saved)void detail.refetch();});
        }}/>
      </>:null}
      {row.runs?.length?<Section title="Recorded collections">{row.runs.map(run=><Row key={run.batch_id} title={run.due_on} status="Recorded" onPress={()=>destination({view:'charges',series:'',batch_id:run.batch_id})}/>)}</Section>:<Empty title="No collections recorded yet"/>}
      <ControlButton title="All fee structures" disabled={write.busy} onPress={()=>destination({view:'structures',series:''})}/>
    </>}
  </Section>;
  return <Section title="Fee structures">
    <Notice message="Set a recurring charge for a current group or people. Review its audience before each collection is recorded."/>
    <Button title="Create fee structure" disabled={locked} onPress={()=>destination({view:'series-create',series:''})}/>
    {list.isPending?<Loading/>:list.isError?<Empty title="Could not load fee structures" onRetry={()=>void list.refetch()}/>:list.data?.items.length?list.data.items.map(item=>
      <Row key={item.id} title={item.name} detail={`${eventMoney(item.amount_paise)} per person · ${item.cadence} · Next ${item.next_due_on}`}
        status={item.status==='active'&&item.next_due_on<=list.data!.today?'Ready to issue':item.status==='active'?'Scheduled':item.status}
        onPress={()=>destination({view:'structures',series:item.id})}/>):<Empty title="No recurring fee structures"/>}
  </Section>;
}
