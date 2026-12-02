import { describe, expect, it } from 'vitest';
import { projectDiningBrowse,projectResourceBrowse } from '../src/agent/operational-browse-sources.js';
import { CAPABILITIES,findCapabilities,type AgentScope } from '../src/agent/catalogue.js';
import { assistantOperationAllowed,capabilityOperation } from '../src/agent/assistant-mode-operations.js';

const id='f7169af8-adb8-4342-8d64-7f2131c32348';
const other='a7169af8-adb8-4342-8d64-7f2131c32348';
const date='2026-12-02';
const starts_at=date+'T06:00:00.000Z';
const ends_at=date+'T07:00:00.000Z';
const scope:AgentScope={ userId:other,schoolId:id,portal:'principal',studentId:null,permissions:['ai.use'],timezone:'Asia/Kolkata' };
const loan={ id,title:'Library kit',state:'outstanding',revision:2,outstanding_count:1,question_count:0,due_at:ends_at,
  borrower:{ id:other,label:'Private learner' },questions:[{note:'Private question'}] };
const session={ id:other,revision:2,state:'published',published_at:starts_at,route_unavailable:false,weekly_series_id:id,weekly_date:date,
  menu_text:'Private draft',coordinator:{id:other},issues:[{note:'private'}] };

describe('operational browse evidence',()=>{
  it('routes bounded API reads to the owning queries in Chat and Read-only',()=>{
    for (const [query,name] of [['What is on the dining menu?','dining_menus'],['What have I borrowed?','my_resource_borrowing']] as const) {
      const capability=findCapabilities(query,CAPABILITIES.filter(c=>c.portals.includes(scope.portal))).find(c=>c.name===name)!;
      expect(capability).toBeDefined();
      const operation=capabilityOperation(capability);
      expect(assistantOperationAllowed('chat',operation)).toBe(true);
      expect(assistantOperationAllowed('read_only',operation)).toBe(true);
      expect(capability.request!({},scope).method).toBe('GET');
    }
    const resource=CAPABILITIES.find(c=>c.name==='workspace_resources')!;
    expect(resource.request!({id,view:'mine'},scope)).toMatchObject({path:`/schools/${scope.schoolId}/resources/loans/${id}`,query:{view:'mine'}});
    expect(resource.schema.safeParse({id,view:'items'}).success).toBe(false);
    expect(resource.schema.safeParse({id,holding_id:other}).success).toBe(false);
  });

  it('uses exact Resources results and excludes identities, questions and campus counts',()=>{
    expect(projectResourceBrowse(loan,{id},false)).toEqual({
      id,state:loan.state,revision:2,outstanding_count:1,question_count:0,due_at:ends_at,
    });
    expect(()=>projectResourceBrowse(loan,{id:other},false)).toThrow(/rechecked/i);
    const raw={ view:'mine',can_manage:true,loans:[loan],items:[],totals:{questions:10},pagination:{page:1,page_size:10,total:1} };
    expect(projectResourceBrowse(raw,{},true)).toEqual({loans:[{
      id,title:loan.title,state:loan.state,revision:2,outstanding_count:1,question_count:0,due_at:ends_at,
    }],pagination:raw.pagination});
    expect(()=>projectResourceBrowse({...raw,view:'loans',can_manage:false},{view:'loans'},false)).toThrow(/unavailable/i);
    expect(()=>projectResourceBrowse({can_manage:true,holdings:[{id,revision:1,state:'available',available:true,
      tracking_mode:'individual',active_loan_id:null}]},{holding_id:other},false)).toThrow(/rechecked/i);
  });

  it('accepts only the exact public Dining detail and keeps owning record content out of visible receipts',()=>{
    expect(projectDiningBrowse({origin:'session',session},{surface:'plan_date',id,date},false)).toEqual({
      id:other,revision:2,state:'published',date,
    });
    expect(()=>projectDiningBrowse({origin:'session',session},{surface:'plan_date',id,date:'2026-12-03'},false)).toThrow(/rechecked/i);
    expect(()=>projectDiningBrowse({...session,published_at:null},{surface:'session',id:other},false)).toThrow(/unavailable/i);
    expect(()=>projectDiningBrowse({...session,route_unavailable:true},{surface:'session',id:other},false)).toThrow(/unavailable/i);
    const raw={ from:date,until:date,page:1,total:1,total_pages:1,timezone:'Asia/Kolkata',
      items:[{local_date:date,service_name:'Lunch',label:'Public lunch',menu_text:'Vegetarian menu',state:'planned',
        starts_at,ends_at,availability_only:true,operator:{id:other},href:'https://private.invalid'}] };
    expect(projectDiningBrowse(raw,{surface:'availability',date},false)).not.toHaveProperty('items');
    expect(projectDiningBrowse(raw,{date},true)).toMatchObject({items:[{menu_text:'Vegetarian menu'}]});
    expect(JSON.stringify(projectDiningBrowse(raw,{date},true))).not.toMatch(/operator|private.invalid/);
  });
});
