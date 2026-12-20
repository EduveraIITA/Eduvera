import * as Crypto from 'expo-crypto';
import {useEffect,useState} from 'react';
import {useSession} from '../auth/SessionProvider';
import {useApi} from '../lib/query';
import {useOperationClock} from '../lib/use-operation-clock';
import {SetupCommandStatus,useSetupCommand} from './SetupCommand';
import {Button,Empty,Field,Loading,Notice,Row,SearchField,Section} from '../ui/components';
import {ChoiceMenu,ControlButton,Disclosure} from '../ui/DomainControls';
import {TemporalField} from '../ui/TemporalField';
import {Alert} from '../ui/Alert';
type MenuItem={name:string;course:string;dietary:string;allergens:string};
type MealPlan={id:string;name:string;group_id:string|null;group_name:string|null;meal_label:string;valid_from:string;valid_until:string|null;active:boolean;revision:number};
type Serving={id:string;person_id:string;label:string;active:boolean;revision:number;served_at:string};
type Data={menu:{revision:number;items:MenuItem[]}|null;plans:MealPlan[];groups:Array<{id:string;label:string}>;people:Array<{id:string;label:string}>;dietary:{person_id:string;revision:number;dietary:string;allergens:string}|null;attendance:Serving[];selected_attendance?:Serving|null;served_count:number;can_manage:boolean;can_menu:boolean;can_serve:boolean};
const blankItem:MenuItem={name:'',course:'',dietary:'',allergens:''};
export function DiningParticipation({root,kind,id,disabled}:{root:string;kind:'service'|'session';id:string;disabled:boolean}){
  const school=useSession().schoolId!,source=kind+'/'+id,writer=useSetupCommand(school,'dining-participation:'+source),clock=useOperationClock(source);
  const [mode,setMode]=useState<'menu'|'plan'|'dietary'|'serve'|null>(null),[search,setSearch]=useState(''),[person,setPerson]=useState('');
  const [items,setItems]=useState<MenuItem[]>([]),[editingPlan,setEditingPlan]=useState<MealPlan|null>(null),[name,setName]=useState(''),[group,setGroup]=useState(''),[meal,setMeal]=useState(''),[from,setFrom]=useState(''),[until,setUntil]=useState(''),[dietary,setDietary]=useState(''),[allergens,setAllergens]=useState('');
  const query=useApi<Data>(root+'/participation/'+source+'?'+new URLSearchParams({search,...(person?{person_id:person}:{})}));
  const data=query.data,locked=disabled||writer.locked;
  useEffect(()=>{if(mode==='dietary'&&data?.dietary?.person_id===person){setDietary(data.dietary.dietary);setAllergens(data.dietary.allergens);}},[mode,person,data?.dietary?.revision]);
  function send(action:string,recordId:string,revision:number,fields:Record<string,unknown>={}){
    void writer.run({operation:'diningParticipation',resource:source,method:'POST',body:{action,id:recordId,command_id:Crypto.randomUUID(),expected_revision:revision,...fields}}).then(result=>{if(result){setMode(null);setPerson('');void query.refetch();}});
  }
  function editPlan(plan?:MealPlan){setEditingPlan(plan??null);setName(plan?.name??'');setGroup(plan?.group_id??'');setMeal(plan?.meal_label??'');setFrom(plan?String(plan.valid_from).slice(0,10):clock.now.slice(0,10));setUntil(plan?.valid_until?String(plan.valid_until).slice(0,10):'');setMode('plan');}
  function editItem(index:number,key:keyof MenuItem,value:string){setItems(rows=>rows.map((row,at)=>at===index?{...row,[key]:value}:row));}
  if(query.isPending)return <Loading/>;
  if(query.isError||!data)return <Empty title="Dining plans unavailable" onRetry={()=>void query.refetch()}/>;
  const currentAttendance=data.selected_attendance??data.attendance.find(item=>item.person_id===person);
  return <>{writer.pending||writer.error?<SetupCommandStatus writer={writer}/>:null}
    {kind==='session'?<>
      {data.menu?.items.length?<Section title="Menu items">{data.menu.items.map((item,index)=><Row key={index} title={item.name} detail={[item.course,item.dietary,item.allergens?'Allergens: '+item.allergens:''].filter(Boolean).join(' · ')}/>)}</Section>:null}
      {data.can_menu?<ControlButton title="Edit structured menu" disabled={locked} onPress={()=>{setItems(data.menu?.items.length?data.menu.items:[blankItem]);setMode('menu');}}/>:null}
      {data.can_serve||data.attendance.length?<Section title="Named meal attendance"><Row title={String(data.served_count)} detail="People recorded as served"/>{data.can_serve?<Button title="Record a served meal" disabled={locked} onPress={()=>{setPerson('');setSearch('');setMode('serve');}}/>:null}
        {data.attendance.map(value=><Row key={value.id} title={value.label} status={value.active?'Served':'Retracted'}>{data.can_serve&&value.active?<ControlButton title="Correct entry" disabled={locked} onPress={()=>Alert.alert('Retract this meal record?','The original observation remains in history.',[{text:'Keep',style:'cancel'},{text:'Retract',onPress:()=>send('retract',value.id,value.revision,{person_id:value.person_id})}])}/>:null}</Row>)}
      </Section>:null}
    </>:data.can_manage?<Section title="Meal plans and eligibility">
      <Notice message="A meal plan grants service eligibility to a current group, or to all people. Without plans the service is open to everyone."/>
      {data.plans.map(plan=><Row key={plan.id} title={plan.name} detail={(plan.group_name??'Everyone')+' · '+(plan.meal_label||'All meals')} status={plan.active?'Active':'Ended'}><ControlButton title="Edit plan" disabled={locked} onPress={()=>editPlan(plan)}/>{plan.active?<ControlButton title="End plan" disabled={locked} onPress={()=>send('retire_plan',plan.id,plan.revision)}/>:null}</Row>)}
      <ControlButton title="Add meal plan" disabled={locked} onPress={()=>editPlan()}/>
      <ControlButton title="Record dietary requirements" disabled={locked} onPress={()=>{setPerson('');setSearch('');setDietary('');setAllergens('');setMode('dietary');}}/>
    </Section>:null}
    {mode==='menu'?<Section title="Structured menu">
      {items.map((item,index)=><Section key={index} title={item.name||'Menu item'}>
        <Field label="Dish" placeholder="e.g. Rice and dal" value={item.name} onChangeText={value=>editItem(index,'name',value)} editable={!locked} maxLength={120}/>
        <Field label="Course" placeholder="e.g. Main" value={item.course} onChangeText={value=>editItem(index,'course',value)} editable={!locked} maxLength={80}/>
        <Field label="Dietary tags" placeholder="e.g. Vegetarian" value={item.dietary} onChangeText={value=>editItem(index,'dietary',value)} editable={!locked} maxLength={160}/>
        <Field label="Declared allergens" placeholder="e.g. Milk, wheat" value={item.allergens} onChangeText={value=>editItem(index,'allergens',value)} editable={!locked} maxLength={240}/>
        <ControlButton title="Remove dish" disabled={locked} onPress={()=>setItems(rows=>rows.filter((_,at)=>at!==index))}/>
      </Section>)}
      <ControlButton title="Add another dish" disabled={locked||items.length>=50} onPress={()=>setItems(rows=>[...rows,{...blankItem}])}/>
      <Button title="Save menu" disabled={locked||items.some(item=>!item.name.trim())} onPress={()=>send('menu',Crypto.randomUUID(),data.menu?.revision??0,{items:items.map(item=>({...item,name:item.name.trim()}))})}/>
    </Section>:null}
    {mode==='plan'?<Section title={editingPlan?'Edit meal plan':'New meal plan'}>
      <Field label="Plan name" placeholder="e.g. Residential meal plan" value={name} onChangeText={setName} editable={!locked} maxLength={120}/>
      <ChoiceMenu label="Eligible group" value={group} options={[{value:'',label:'Everyone'},...data.groups.map(value=>({value:value.id,label:value.label}))]} onChange={setGroup} disabled={locked}/>
      <Field label="Meal · optional" placeholder="e.g. Lunch (exact session name)" value={meal} onChangeText={setMeal} editable={!locked} maxLength={100}/>
      <TemporalField label="Valid from" mode="date" value={from} onChange={setFrom} disabled={locked}/>
      <TemporalField label="Valid until · optional" mode="date" value={until} onChange={setUntil} disabled={locked}/>
      <Button title="Save meal plan" disabled={locked||name.trim().length<2||!from} onPress={()=>send('plan',editingPlan?.id??Crypto.randomUUID(),editingPlan?.revision??0,{name:name.trim(),group_id:group||null,meal_label:meal.trim(),valid_from:from,valid_until:until||null})}/>
    </Section>:null}
    {mode==='serve'||mode==='dietary'?<Section title={mode==='serve'?'Record meal served':'Dietary requirements'}>
      <SearchField label="Find person" placeholder="Name" value={search} onChangeText={setSearch}/>
      <ChoiceMenu label="Person" value={person} options={[{value:'',label:'Choose person'},...data.people.map(value=>({value:value.id,label:value.label}))]} disabled={locked} onChange={value=>{setPerson(value);setDietary('');setAllergens('');}}/>
      {mode==='dietary'?<>
        <Field label="Dietary requirements" placeholder="e.g. Vegetarian meals" value={dietary} onChangeText={setDietary} editable={!locked} maxLength={500}/>
        <Field label="Declared allergies" placeholder="e.g. Peanut allergy" value={allergens} onChangeText={setAllergens} editable={!locked} maxLength={500}/>
        <Button title="Save dietary record" disabled={locked||!person} onPress={()=>send('dietary',Crypto.randomUUID(),data.dietary?.revision??0,{person_id:person,dietary:dietary.trim(),allergens:allergens.trim()})}/>
      </>:<>
        {data.dietary?<Notice tone={data.dietary.allergens?'warning':'info'} message={[data.dietary.dietary,data.dietary.allergens?'Declared allergies: '+data.dietary.allergens:''].filter(Boolean).join('\n')||'No dietary requirements recorded.'}/>:null}
        <Button title={currentAttendance?.active?'Already served':'Record served meal'} disabled={locked||!person||currentAttendance?.active===true} onPress={()=>send('serve',currentAttendance?.id??Crypto.randomUUID(),currentAttendance?.revision??0,{person_id:person})}/>
      </>}
    </Section>:null}
    {mode?<ControlButton title="Close form" disabled={writer.busy} onPress={()=>setMode(null)}/>:null}
  </>;
}
