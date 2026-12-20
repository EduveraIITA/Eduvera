import * as Crypto from 'expo-crypto';
import {useState} from 'react';
import {useSession} from '../auth/SessionProvider';
import {useApi} from '../lib/query';
import {SetupCommandStatus,useSetupCommand} from './SetupCommand';
import {Button,Empty,Field,Loading,Notice,Row,SearchField,Section} from '../ui/components';
import {ChoiceMenu,ControlButton,Disclosure} from '../ui/DomainControls';
import {TemporalField} from '../ui/TemporalField';
import type {FacilitiesOptions} from '../../../packages/contracts/src/wire/features/facilities/facilitiesApi';
export const maintenanceTrades=['electrical','plumbing','hvac','it','carpentry','grounds','safety','other'];
export const tradeLabel=(value:string)=>value==='hvac'?'HVAC':value==='it'?'IT':value.charAt(0).toUpperCase()+value.slice(1);
type Plan={id:string;title:string;instructions:string;location:string;holding_id:string|null;space_id:string|null;trade:string|null;interval_days:number;next_due_on:string;active:boolean;revision:number;last_repair_id:string|null;last_state:string|null};
type TradeRoute={id:string;trade:string;handler:string;handler_person_id:string;revision:number};
export function FacilitiesMaintenance({root,disabled,onRepair}:{root:string;disabled:boolean;onRepair(id:string):void}){
  const school=useSession().schoolId!,writer=useSetupCommand(school,'facilities-maintenance'),query=useApi<{today:string;plans:Plan[];routes:TradeRoute[]}>(root+'/maintenance');
  const [mode,setMode]=useState<'plan'|'route'|null>(null),[editing,setEditing]=useState<Plan|null>(null),[title,setTitle]=useState(''),[instructions,setInstructions]=useState(''),[locationKind,setLocationKind]=useState('holding'),[selected,setSelected]=useState(''),[search,setSearch]=useState(''),[trade,setTrade]=useState(''),[handler,setHandler]=useState(''),[cadence,setCadence]=useState('30'),[date,setDate]=useState('');
  const choices=useApi<FacilitiesOptions>(mode?root+'/options?'+new URLSearchParams({search,...(selected?{[locationKind==='holding'?'holding_id':'space_id']:selected}:{})}):null),locked=disabled||writer.locked;
  const data=query.data;
  function edit(plan?:Plan){setEditing(plan??null);setTitle(plan?.title??'');setInstructions(plan?.instructions??'');setLocationKind(plan?.space_id?'space':'holding');setSelected(plan?.space_id??plan?.holding_id??'');setTrade(plan?.trade??'');setCadence(String(plan?.interval_days??30));setDate(plan?String(plan.next_due_on).slice(0,10):data?.today??'');setSearch('');setMode('plan');}
  function send(action:string,id:string,revision:number,extra:Record<string,unknown>={}){
    void writer.run({operation:'facilitiesMaintenance',resource:'setup',method:'POST',body:{action,id,command_id:Crypto.randomUUID(),expected_revision:revision,...extra}}).then(saved=>{if(saved){setMode(null);void query.refetch();if(action==='generate'&&typeof extra.repair_id==='string')onRepair(extra.repair_id);}});
  }
  return <Disclosure title="Preventive maintenance and routing"><SetupCommandStatus writer={writer}/>
    {query.isPending?<Loading/>:query.isError||!data?<Empty title="Maintenance setup unavailable" onRetry={()=>void query.refetch()}/>:<>
      <Section title="Maintenance schedules">{data.plans.map(plan=><Row key={plan.id} title={plan.title} detail={plan.location+' · Every '+plan.interval_days+' days'} status={!plan.active?'Ended':String(plan.next_due_on).slice(0,10)<=data.today?'Due':'Scheduled'}>
        <ControlButton title="Edit schedule" disabled={locked} onPress={()=>edit(plan)}/>
        {plan.active&&String(plan.next_due_on).slice(0,10)<=data.today?<ControlButton title="Create maintenance repair" disabled={locked||!!plan.last_repair_id&&plan.last_state!=='closed'} onPress={()=>send('generate',plan.id,plan.revision,{repair_id:Crypto.randomUUID()})}/>:null}
        {plan.last_repair_id?<ControlButton title="View last repair" onPress={()=>onRepair(plan.last_repair_id!)}/>:null}
        {plan.active?<ControlButton title="End schedule" disabled={locked} onPress={()=>send('retire_plan',plan.id,plan.revision)}/>:null}
      </Row>)}<ControlButton title="Add maintenance schedule" disabled={locked} onPress={()=>edit()}/></Section>
      <Section title="Trade routing">{data.routes.map(route=><Row key={route.id} title={tradeLabel(route.trade)} detail={route.handler} onPress={()=>{setTrade(route.trade);setHandler(route.handler_person_id);setSearch('');setMode('route');}}/>)}
        <ControlButton title="Set trade handler" disabled={locked} onPress={()=>{setTrade('');setHandler('');setSearch('');setMode('route');}}/>
      </Section>
    </>}
    {mode==='plan'?<Section title={editing?'Edit schedule':'New maintenance schedule'}>
      <Field label="Maintenance name" placeholder="e.g. Monthly extinguisher inspection" value={title} onChangeText={setTitle} editable={!locked} maxLength={120}/>
      <Field label="Inspection instructions" placeholder="e.g. Check pressure and inspection date" value={instructions} onChangeText={setInstructions} editable={!locked} maxLength={1000}/>
      <ChoiceMenu label="Location type" value={locationKind} options={[{value:'holding',label:'Equipment'},{value:'space',label:'Place'}]} disabled={locked} onChange={value=>{setLocationKind(value);setSelected('');}}/>
      <SearchField label="Find location or equipment" value={search} onChangeText={setSearch} placeholder="Name or code"/>
      <ChoiceMenu label="Target" value={selected} options={[{value:'',label:'Choose target'},...(locationKind==='holding'?choices.data?.holdings??[]:choices.data?.places??[]).map(value=>({value:value.id,label:value.label}))]} disabled={locked} onChange={setSelected}/>
      <ChoiceMenu label="Trade" value={trade} options={[{value:'',label:'General maintenance'},...maintenanceTrades.map(value=>({value,label:tradeLabel(value)}))]} disabled={locked} onChange={setTrade}/>
      <Field label="Repeat every (days)" placeholder="e.g. 30" value={cadence} onChangeText={setCadence} keyboardType="number-pad" editable={!locked}/>
      <TemporalField label="Next due date" mode="date" value={date} onChange={setDate} disabled={locked}/>
      <Button title="Save maintenance schedule" disabled={locked||title.trim().length<3||instructions.trim().length<3||!selected||!date||!Number.isInteger(Number(cadence))||Number(cadence)<1||Number(cadence)>730} onPress={()=>send('plan',editing?.id??Crypto.randomUUID(),editing?.revision??0,{title:title.trim(),instructions:instructions.trim(),holding_id:locationKind==='holding'?selected:null,space_id:locationKind==='space'?selected:null,trade:trade||null,interval_days:Number(cadence),next_due_on:date})}/>
    </Section>:mode==='route'?<Section title="Trade handler">
      <ChoiceMenu label="Trade" value={trade} options={[{value:'',label:'Choose trade'},...maintenanceTrades.map(value=>({value,label:tradeLabel(value)}))]} onChange={value=>{setTrade(value);setHandler(data?.routes.find(route=>route.trade===value)?.handler_person_id??'');}} disabled={locked}/>
      <SearchField label="Find handler" value={search} onChangeText={setSearch} placeholder="Name"/>
      <ChoiceMenu label="Handler" value={handler} options={[{value:'',label:'Choose handler'},...(choices.data?.people??[]).filter(value=>value.has_app_access).map(value=>({value:value.id,label:value.label}))]} onChange={setHandler} disabled={locked}/>
      <Button title="Save trade routing" disabled={locked||!trade||!handler} onPress={()=>{const existing=data?.routes.find(route=>route.trade===trade);send('route',existing?.id??Crypto.randomUUID(),existing?.revision??0,{trade,handler_person_id:handler});}}/>
    </Section>:null}
    {mode?<ControlButton title="Close form" disabled={writer.busy} onPress={()=>setMode(null)}/>:null}
  </Disclosure>;
}
export function RepairCosts({root,id,disabled}:{root:string;id:string;disabled:boolean}){
 const school=useSession().schoolId!,writer=useSetupCommand(school,'repair-cost:'+id),query=useApi<{can_record:boolean;costs:Array<{id:string;description:string;quantity:number;amount_minor:number;currency:string;reference:string}>}>(root+'/repairs/'+id+'/costs');
 const [description,setDescription]=useState(''),[quantity,setQuantity]=useState('1'),[amount,setAmount]=useState(''),[currency,setCurrency]=useState(''),[reference,setReference]=useState(''),[error,setError]=useState('');
 const locked=disabled||writer.locked;
 function money(value:number,code:string){try{const format=new Intl.NumberFormat(undefined,{style:'currency',currency:code});return format.format(value/10**(format.resolvedOptions().maximumFractionDigits??2));}catch{return code+' '+value;}}
 function save(){try{setError('');if(!/^[A-Z]{3}$/.test(currency.trim().toUpperCase())||!/^[0-9]+(?:\.[0-9]+)?$/.test(amount))throw new Error('Enter a currency code and amount.');const code=currency.trim().toUpperCase(),digits=new Intl.NumberFormat(undefined,{style:'currency',currency:code}).resolvedOptions().maximumFractionDigits??2;const paise=Number(amount)*10**digits;
  if(!Number.isSafeInteger(Math.round(paise))||Math.abs(paise-Math.round(paise))>0.000001||paise<0)throw new Error('Enter an amount using the currency’s supported decimals.');
  void writer.run({operation:'facilitiesMaintenance',resource:id,method:'POST',body:{action:'cost',id:Crypto.randomUUID(),command_id:Crypto.randomUUID(),expected_revision:0,description:description.trim(),quantity:Number(quantity),amount_minor:Math.round(paise),currency:code,reference:reference.trim()}}).then(saved=>{if(saved){setDescription('');setAmount('');setReference('');void query.refetch();}});
 }catch(cause){setError(cause instanceof Error?cause.message:'Review the cost record.');}}
 if(query.isPending)return null;if(query.isError||!query.data)return null;
 return <Disclosure title="Parts and recorded costs"><SetupCommandStatus writer={writer}/>{query.data.costs.map(row=><Row key={row.id} title={row.description} detail={row.quantity+' · '+row.reference} status={money(row.amount_minor,row.currency)}/>)}
  {query.data.can_record?<><Field label="Part or work description" placeholder="e.g. Replacement valve" value={description} onChangeText={setDescription} editable={!locked}/>
  <Field label="Quantity" placeholder="e.g. 1" value={quantity} onChangeText={setQuantity} keyboardType="number-pad" editable={!locked}/>
  <Field label="Total cost" placeholder="e.g. 450" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" editable={!locked}/>
  <Field label="Currency code" placeholder="e.g. INR" value={currency} onChangeText={setCurrency} autoCapitalize="characters" maxLength={3} editable={!locked}/>
  <Field label="Reference" placeholder="e.g. Invoice or stock issue" value={reference} onChangeText={setReference} editable={!locked}/>
  {error?<Notice tone="danger" message={error}/>:null}<Button title="Record cost" disabled={locked||description.trim().length<2||reference.trim().length<2||!amount||!currency||!Number.isInteger(Number(quantity))||Number(quantity)<1} onPress={save}/></>:null}</Disclosure>;
}
