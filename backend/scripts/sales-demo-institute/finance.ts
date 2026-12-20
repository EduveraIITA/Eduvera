import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { campusRole, type InstituteContext } from './shared.js';
import { createStages, demoStudent, localDate, stableKey } from './operations.js';

interface Batch { id:string; person_count:number; total_amount_paise:number; invoices:Array<{person_id:string;invoice_id:string;reference:string}> }
interface Invoice { id:string; person_id:string; student_id:null; amount_paise:number; balance_paise:number; paid_paise:number; stream_revision:number; basis_hash:string; basis_revision:number; reviewers:Array<{user_id:string;person_id:string;eligibility_hash:string}> }
interface Ledger { invoices:Invoice[]; payments:Array<{id:string;invoice_id:string}>; totals:{ invoices:number; billed:number; received:number; outstanding:number }; online_payments_enabled:boolean }

/** All money is synthetic INR accounting evidence. The app's present person
 * finance writer requires reviewed group selection and independent receipt
 * verification. No direct fee tables or payment processors are used. */
export async function seedFinance(ctx:InstituteContext){
  const {owner,accounts}=ctx.actors;
  const path=`/api/v1/schools/${ctx.schoolId}/fees`,stage=await createStages(ctx,'finance');
  const chargeResults: Array<{campus:string;amount:number;result:Batch}>=[]; const payments=[];
  let billed=0,received=0;
  async function batch(name:string,people:string[],groups:string[],amount:number,due:string,description:string){
    const selection={person_ids:people,groups:groups.map(id=>({kind:'participation',id}))};
    const preview=await accounts.json<{snapshot_hash:string;person_count:number;people:{person_id:string}[]}>(`${path}/charge-audience/preview/`,'POST',{selection});
    const body={command_id:stableKey(`${ctx.schoolId}:${name}:command`),batch_id:stableKey(`${ctx.schoolId}:${name}:batch`),selection,snapshot_hash:preview.snapshot_hash,reference:name,description,amount_paise:amount,due_on:due};
    const result=await accounts.json<Batch>(`${path}/charge-batches/`,'POST',body);
    assert.equal(result.person_count,preview.person_count);
    assert.equal(Number(result.total_amount_paise),amount*preview.person_count);
    assert.deepEqual(result.invoices.map(item=>item.person_id).sort(),preview.people.map(item=>item.person_id).sort());
    return result;
  }
  for(const campus of ctx.campuses){
    const logon=demoStudent(ctx,campus);
    // Use separately reviewed intake batches to keep each ordinary HTTP
    // command bounded even in a college with 360 learners per campus.
    for(const intake of campus.intakes){
      const future=await stage(`${campus.key}-${intake.programme}-${intake.stage}-upcoming-tuition`,async()=>{
        const amount=4_250_000;
        const result=await batch(`MIET-${campus.key}-JAN27-${intake.programme}-${intake.stage}`,[],[intake.id],amount,localDate(23),'Upcoming January engineering tuition installment · fictional demo');
        assert.equal(result.person_count,intake.learners.length);
        if(intake.learners.some(item=>item.personId===logon.personId))assert.ok(result.invoices.some(item=>item.person_id===logon.personId));
        return {campus:campus.key,amount,result};
      });
      billed+=Number(future.result.total_amount_paise);chargeResults.push(future);
    }
    const recent=await stage(`${campus.key}-reviewed-prior-installment`,async()=>{
      // A selected 18-person cohort ledger illustrates earlier fees, while every
      // active campus intake has the upcoming full-cohort charge collection.
      const cohort=[logon,...campus.intakes.flatMap(item=>item.learners).filter(item=>item.personId!==logon.personId).slice(0,17)];
      const amount=1_500_000;
      const result=await batch(`MIET-${campus.key}-NOV26`,cohort.map(item=>item.personId),[],amount,localDate(-16),'Earlier engineering tuition instalment · fictional review examples');
      assert.equal(result.person_count,cohort.length);
      return {campus:campus.key,amount,result};
    });
    billed+=Number(recent.result.total_amount_paise); chargeResults.push(recent);
    const reviewResult=await stage(`${campus.key}-offline-payment-reviews`,async()=>{
      const sorted=[recent.result.invoices.find(item=>item.person_id===logon.personId)!,...recent.result.invoices.filter(item=>item.person_id!==logon.personId)];
      const rows=[];
      for(const [index,item] of sorted.entries()){
        // 12 paid, three partial, two pending review, one unpaid in each
        // recent cohort. The logon student retains a partially settled account.
        if(index===17) continue;
        const amount=index===0||index>=13?recent.amount/2:recent.amount;
        const view=await accounts.json<{invoices:Invoice[]}>(`${path}/payment-reviews/workspace/?person_id=${item.person_id}&invoice_id=${item.invoice_id}`);
        const invoice=view.invoices.find(value=>value.id===item.invoice_id);
        assert.ok(invoice&&Number(invoice.balance_paise)===recent.amount);
        const candidate=invoice.reviewers.find(value=>value.user_id===ctx.actorUserIds.owner);
        assert.ok(candidate,'Independent verified account holder must be available for the fee review');
        const reviewId=stableKey(`${ctx.schoolId}:${item.reference}:review`);
        const input={command_id:stableKey(`${ctx.schoolId}:${item.reference}:report`),review_id:reviewId,expected_revision:invoice.stream_revision,basis_hash:invoice.basis_hash,basis_revision:invoice.basis_revision,kind:'payment',amount_paise:amount,method:index%3===0?'cash':'bank_transfer',reference:`MIET-DEMO-R-${campus.key}-${String(index+1).padStart(3,'0')}`,note:'Synthetic offline receipt presented to the fictitious accounts office.',payment_made:true,reviewer:{user_id:candidate.user_id,person_id:candidate.person_id,eligibility_hash:candidate.eligibility_hash}};
        const submitted=await accounts.json<{revision:number}>(`${path}/invoices/${item.invoice_id}/payment-reviews/`,'POST',input);
        const pending=index>=15;
        if(pending){rows.push({invoiceId:item.invoice_id,personId:item.person_id,reviewId,state:'pending',amount:0});continue;}
        const decision={command_id:stableKey(`${ctx.schoolId}:${item.reference}:decision`),expected_revision:submitted.revision,outcome:'verified',response:'Fictional receipt independently checked by authorised demo principal.',verified_funds:true};
        if(index===0) assert.equal((await accounts.request(`${path}/payment-reviews/${reviewId}/decision/`,'POST',decision)).status,403);
        const verified=await owner.json<{payment_id:string}>(`${path}/payment-reviews/${reviewId}/decision/`,'POST',decision);
        assert.ok(verified.payment_id);
        const ledger=await accounts.json<Ledger>(`${path}/?person_id=${item.person_id}&invoice_id=${item.invoice_id}`);
        assert.equal(Number(ledger.invoices[0]?.balance_paise),recent.amount-amount);
        assert.ok(ledger.payments.some(payment=>payment.id===verified.payment_id));
        rows.push({invoiceId:item.invoice_id,personId:item.person_id,reviewId,paymentId:verified.payment_id,state:amount===recent.amount?'paid':'partially_paid',amount});
      }
      return {campus:campus.key,rows,received:rows.reduce((sum,item)=>sum+item.amount,0)};
    });
    received+=reviewResult.received; payments.push(reviewResult);
  }
  const privacy=await stage('beneficiary-scopes',async()=>{
    const authorityPath=`/api/v1/schools/${ctx.schoolId}/governance/fee-authority/`;
    type Authority={route:{state:string;reason:string|null;reviewer:{user_id:string}|null};candidates:Array<{mandate_id:string;expected:unknown}>};
    let authority=await owner.json<Authority>(authorityPath);
    const candidate=authority.candidates[0];
    if(authority.route.state!=='ready'&&candidate){
      await owner.json(`${authorityPath}confirm/`,'POST',{command_id:randomUUID(),mandate_id:candidate.mandate_id,expected:candidate.expected,attestation:true});
      authority=await owner.json<Authority>(authorityPath);
    }
    const verified=[];
    for(const campus of ctx.campuses){
      const student=ctx.actors[campusRole(campus.key,'student')],person=demoStudent(ctx,campus);
      const invoices=chargeResults.filter(item=>item.campus===campus.key).flatMap(item=>item.result.invoices.filter(invoice=>invoice.person_id===person.personId));
      assert.equal(invoices.length,2);
      if(authority.route.state==='ready'&&authority.route.reviewer?.user_id===ctx.actorUserIds.owner){
        for(const invoice of invoices){
          const exact=await owner.json<{invoices:Array<{stream_revision:number}>}>(`${path}/arrangements/workspace/?person_id=${person.personId}&invoice_id=${invoice.invoice_id}`);
          await owner.json(`${path}/invoices/${invoice.invoice_id}/self-payer/enable/`,'POST',{command_id:randomUUID(),entitlement_id:randomUUID(),expected_revision:exact.invoices[0]!.stream_revision,valid_from:localDate(),valid_until:localDate(180),attested_adult_self_payer:true});
        }
        const own=await student.json<Ledger>(`${path}/?person_id=${person.personId}`);
        assert.equal(own.invoices.length,2);
        verified.push({campus:campus.key,selfAccess:'explicit_entitlement'});
      }else{
        // Account link alone cannot expose an adult's private account. Leave
        // unavailable self-service intact when its verified mandate is absent.
        assert.equal((await student.request(`${path}/?person_id=${person.personId}&invoice_id=${invoices[0]!.invoice_id}`)).status,403);
        verified.push({campus:campus.key,selfAccess:'unavailable_missing_adopted_authority'});
      }
      const other=chargeResults.find(item=>item.campus!==campus.key)!.result.invoices[0]!;
      assert.equal((await student.request(`${path}/?person_id=${other.person_id}&invoice_id=${other.invoice_id}`)).status,403);
    }
    return {roleChecks:verified,authorityState:authority.route.state,authorityReason:authority.route.reason};
  });
  const ledger=await accounts.json<Ledger>(`${path}/?limit=100`);
  const invoices=chargeResults.reduce((sum,item)=>sum+item.result.person_count,0);
  assert.equal(Number(ledger.totals.invoices),invoices);assert.equal(Number(ledger.totals.billed),billed);assert.equal(Number(ledger.totals.received),received);assert.equal(Number(ledger.totals.outstanding),billed-received);
  assert.equal(ledger.online_payments_enabled,false);
  return {currency:'INR',invoices,billedPaise:billed,receivedPaise:received,outstandingPaise:billed-received,batches:chargeResults.map(item=>({campus:item.campus,batch:item.result.id,people:item.result.person_count,amount:item.amount})),payments,privacy,onlinePaymentsEnabled:false};
}
