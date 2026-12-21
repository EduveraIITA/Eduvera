import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { campusReadPolicy } from '../src/lib/campus-read-policy';

const schemaRoot=fileURLToPath(new URL('../../backend/src/',import.meta.url));
const sampleSchool='fixture-school';
function files(path:string):string[]{return readdirSync(path,{withFileTypes:true}).flatMap(item=>item.isDirectory()?files(join(path,item.name)):item.name.endsWith('.ts')?[join(path,item.name)]:[]);}
function decorator(node:ts.Node,name:string):ts.CallExpression|undefined{
  if(!ts.canHaveDecorators(node))return undefined;
  for(const item of ts.getDecorators(node)??[]){const expression=item.expression;if(ts.isCallExpression(expression)&&ts.isIdentifier(expression.expression)&&expression.expression.text===name)return expression;}
  return undefined;
}
function literals(expression:ts.CallExpression):string[]|null {const value=expression.arguments[0];if(!value)return [''];if(ts.isStringLiteral(value))return [value.text];if(ts.isArrayLiteralExpression(value)&&value.elements.every(ts.isStringLiteral))return value.elements.filter(ts.isStringLiteral).map(item=>item.text);return null;}
const excludedControl=['auth','agent','ai','company','calendar-connections','development/campus-simulator','events/stream'];
function controlRoute(path:string){const route=path.slice('/api/v1/'.length);return excludedControl.some(prefix=>route===prefix||route.startsWith(`${prefix}/`))||route.startsWith(`schools/${sampleSchool}/simulation`);}

test('each native campus GET controller route has the shared event read policy or an explicit distinct control protocol',()=>{
  const paths=new Set<string>();
  for(const file of files(schemaRoot)){
    const source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
    for(const node of source.statements){
      if(!ts.isClassDeclaration(node))continue;
      const controller=decorator(node,'Controller');if(!controller)continue;
      const prefixes=literals(controller);if(!prefixes||prefixes.every(prefix=>!prefix.startsWith('api/v1')))continue;
      for(const member of node.members){
        const get=decorator(member,'Get');if(!get)continue;
        const suffixes=literals(get);assert.ok(suffixes,`${file} has a dynamic GET decorator`);
        for(const prefix of prefixes)for(const suffix of suffixes){
          const route=`/${prefix}/${suffix}`.replace(/\/{2,}/g,'/').replace(/\/$/,'');
          if(!route.startsWith('/api/v1/'))continue;
          paths.add(route.replace(/:schoolId\b/g,sampleSchool).replace(/:[A-Za-z_]+/g,'fixture-id'));
        }
      }
    }
  }
  const uncovered=[...paths].filter(path=>!campusReadPolicy(path,sampleSchool)&&!controlRoute(path)).sort();
  assert.deepEqual(uncovered,[],`Routes without a read policy: ${uncovered.join(', ')}`);
  assert.ok(paths.size>100,`Expected the complete controller inventory, found ${paths.size}`);
  process.stdout.write(`Campus controller GET paths: ${paths.size}; event policies: ${[...paths].filter(path=>campusReadPolicy(path,sampleSchool)).length}; distinct control protocols: ${[...paths].filter(path=>!campusReadPolicy(path,sampleSchool)&&controlRoute(path)).length}\n`);
});

test('every retained owning event type and semantic refresh hint has a live target',async()=>{
  const {campusEventTargets}=await import('../src/lib/campus-event-invalidation');
  const root=new URL('../../artifacts/implementation-completeness/event-maintained-workspace/',import.meta.url);
  const namespace=`live:${sampleSchool}`;
  const event=(type:string,refresh:string[])=>({event:type,cursor:'v2-1',data:{id:'fixture',type,school_id:sampleSchool,namespace_id:namespace,payload:{refresh}}});
  const rows=readFileSync(new URL('module-owner-event-inventory.jsonl',root),'utf8').trim().split('\n').map(line=>JSON.parse(line) as {event_type:string;without_refresh:number});
  const hints=readFileSync(new URL('module-owner-refresh-inventory.txt',root),'utf8').trim().split('\n');
  const missedTypes=rows.filter(row=>row.without_refresh>0&&!campusEventTargets(event(row.event_type,[]),sampleSchool,namespace)?.length).map(row=>row.event_type);
  const missedHints=hints.filter(hint=>!campusEventTargets(event('fixture.updated',[hint]),sampleSchool,namespace)?.length);
  assert.deepEqual(missedTypes,[]);assert.deepEqual(missedHints,[]);
});
