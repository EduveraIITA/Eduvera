import { useEffect, useRef, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { CampusSceneImportCapabilities, CampusSceneLocation } from '../../../../packages/contracts/src/campus-scenes/types';
import type { NativePendingFile } from '../../lib/native-pending-action';
import { pickPrivateFile, privateFilePreview, readPrivateFile, removePrivateFile } from '../../lib/private-file';
import { campusImageFileMetadata, campusImageFormats, campusImageMaxBytes, campusImagePickerTypes } from '../../lib/campus-scene-image';
import { useOperationContext } from '../../lib/use-operation-context';
import { Button, Field, Notice, Row, Section } from '../../ui/components';
import { LabeledSwitch, ChoiceMenu, SegmentedControl } from '../../ui/DomainControls';
import { ScreenBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { DomainText } from '../DomainScreenSupport';
import { Alert } from '../../ui/Alert';
export type NativeCampusSourceRequest = {kind:'location';location:CampusSceneLocation;radiusMetres:number}|{kind:'markup';text:string;label:string}|{kind:'geojson';text:string;label:string;attribution:string;rightsConfirmed:true}|{kind:'image';file:NativePendingFile;label:string;sourceKind:'aerial_image'|'site_plan';rightsConfirmed:true;instructions:string;traceOnly:boolean};
export function CampusSceneSourceIntake({href,hasElements,disabled,aerialPrompt=false,capabilities,onLookup,onImport,onClose}:{href:string;hasElements:boolean;disabled:boolean;aerialPrompt?:boolean;capabilities?:CampusSceneImportCapabilities;onLookup(query:string):Promise<CampusSceneLocation[]>;onImport(request:NativeCampusSourceRequest):Promise<void>;onClose():void}) {
 const capture=useOperationContext(href),[method,setMethod]=useState(aerialPrompt?'image':'name'),[query,setQuery]=useState(''),[locations,setLocations]=useState<CampusSceneLocation[]>([]),[selected,setSelected]=useState(''),[file,setFile]=useState<NativePendingFile|null>(null),[imageUrl,setImageUrl]=useState(''),[sourceKind,setSourceKind]=useState<'aerial_image'|'site_plan'>('aerial_image'),[instructions,setInstructions]=useState(''),[text,setText]=useState(''),[markup,setMarkup]=useState(''),[fileName,setFileName]=useState(''),[attribution,setAttribution]=useState(''),[rights,setRights]=useState(false),[replace,setReplace]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[searched,setSearched]=useState(false);
 const current=useRef(file),alive=useRef(true),performing=useRef(false);current.current=file;
 const hasUnappliedSource = !!file || !!text || !!markup || !!instructions;
 useScreenExitGuard({blocked:busy,dirty:hasUnappliedSource,title:'Leave layout source?',message:'The selected source and notes have not been applied to this draft.'});
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(current.current)void removePrivateFile(current.current.uri).catch(()=>{});};},[]);
 useEffect(()=>{let active=true,release:(()=>void)|undefined;setImageUrl('');if(file&&file.type!=='image/tiff')void privateFilePreview(file.uri,file.type).then(value=>{release=value.release;if(active)setImageUrl(value.uri);else value.release();}).catch(()=>{});return()=>{active=false;release?.();};},[file?.uri,file?.type]);
 const task=async(run:(assertCurrent:()=>void)=>Promise<void>)=>{if(performing.current||disabled)return;performing.current=true;setBusy(true);setError('');try{const check=capture();await run(check);check();}catch(cause){if(alive.current)setError(cause instanceof Error?cause.message:'The source could not be prepared.');}finally{performing.current=false;if(alive.current)setBusy(false);}};
 const locked=disabled||busy,canReplace=!hasElements||replace;
 const leaveSource = () => {
   if (locked) return;
   if (!hasUnappliedSource) { onClose(); return; }
   const check = capture();
   Alert.alert('Leave this layout source?', 'Your campus drawing will stay open. The unapplied file or instructions will be cleared.', [
     { text: 'Keep source', style: 'cancel' },
     { text: 'Continue drawing', onPress: () => { try { check(); onClose(); } catch {} } },
   ]);
 };
 const pick=()=>task(async check=>{
  let uri='';
  try{
   const maximum=capabilities?.max_image_bytes??campusImageMaxBytes;
   const picked=await pickPrivateFile(campusImagePickerTypes(Platform.OS==='web'),maximum);
   uri=picked?.uri??'';
   check();
   if(!picked)return;
   const read=await readPrivateFile(uri,maximum);
   check();
   const metadata=campusImageFileMetadata(picked.name,read.bytes);
   const digest=await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,read.bytes);
   check();
   const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
   const next={uri,...metadata,hash};
   const old=current.current;
   setFile(next);current.current=next;setRights(false);uri='';
   if(old)await removePrivateFile(old.uri).catch(()=>{});
  }finally{if(uri)await removePrivateFile(uri).catch(()=>{});}
 });
 const mapFile=()=>task(async check=>{let uri='';try{const p=await pickPrivateFile(['application/json','application/geo+json','text/plain'],2*1024*1024);uri=p?.uri??'';check();if(!p)return;const data=await readPrivateFile(uri,2*1024*1024);const content=new TextDecoder('utf-8',{fatal:true}).decode(data.bytes);JSON.parse(content);check();setText(content);setFileName(p.name);setRights(false);}finally{if(uri)await removePrivateFile(uri).catch(()=>{});}});
 const importImage=(traceOnly:boolean)=>task(async check=>{if(!file||!rights||!canReplace)throw new Error('Choose an authorized image and confirm replacement first.');const original=file;check();await onImport({kind:'image',file:original,label:original.name,sourceKind,rightsConfirmed:true,instructions:instructions.trim(),traceOnly});if(current.current?.uri===original.uri){current.current=null;if(alive.current)setFile(null);}await removePrivateFile(original.uri).catch(()=>{});});
 return <Section title="Start with a real layout"><ScreenBack title="Back to layout editor" priority={10} disabled={locked} preservesDraft onPress={leaveSource}/><Button title={hasElements ? "Continue drawing manually" : "Start from blank canvas"} kind="secondary" disabled={locked} onPress={leaveSource}/>{aerialPrompt?<DomainText>Attach an overhead image you have permission to use. The editable trace opens separately from map data. Your saved layout changes only when you save.</DomainText>:<DomainText>Find your campus, bring an authorized plan, or draw with the shared building and landscape assets.</DomainText>}<SegmentedControl label="Layout source" value={method} options={[{value:'name',label:'Campus name'},{value:'image',label:'Aerial / plan'},{value:'geojson',label:'Map data'},{value:'markup',label:'HTML shapes'}]} disabled={locked} onChange={value=>{setMethod(value);setRights(false);setError('');}}/>{hasElements?<LabeledSwitch label="Replace this draft with the imported layout (undo before saving)" value={replace} onChange={setReplace} disabled={locked}/>:null}
 {error?<Notice tone="warning" message={error}/>:null}
 {method==='name'?<><Field label="Full campus name" placeholder="e.g. Northfield Institute" value={query} onChangeText={setQuery} maxLength={120} editable={!locked}/><Button title="Find campus" kind="secondary" disabled={locked||query.trim().length<4||capabilities?.map_search.available!==true} onPress={()=>void task(async check=>{const found=await onLookup(query.trim());check();setLocations(found);setSearched(true);setSelected('');})}/>{capabilities?.map_search.available!==true?<Notice message={capabilities?.map_search.reason??'Campus search is unavailable. Upload a plan or draw manually.'}/>:null}{searched&&!locations.length?<DomainText>No exact campus names found. Check its mapped name or bring a plan.</DomainText>:null}{locations.map(item=><Row key={item.id} title={item.name} detail={item.description} status={selected===item.id?'Selected':undefined} onPress={locked?undefined:()=>setSelected(item.id)}/>)}{locations.length?<Button title="Create editable layout" disabled={locked||!canReplace||!locations.some(item=>item.id===selected)} onPress={()=>void task(async()=>{await onImport({kind:'location',location:locations.find(item=>item.id===selected)!,radiusMetres:300});})}/>:null}</>:null}
 {method==='image'?<><ChoiceMenu label="Image type" value={sourceKind} options={[{value:'aerial_image',label:'Aerial image'},{value:'site_plan',label:'Campus site plan'}]} disabled={locked} onChange={value=>setSourceKind(value as typeof sourceKind)}/><Button title={file?.name??'Choose campus image'} kind="secondary" disabled={locked} onPress={()=>void pick()}/><DomainText>Use a sharp overhead satellite image, aerial photo or campus plan. Review the traced outlines before saving. {campusImageFormats} · up to 4 MiB</DomainText>{file?.type==='image/tiff'?<DomainText>The TIFF preview appears after the image is prepared.</DomainText>:null}{imageUrl?<Image source={{uri:imageUrl}} accessibilityLabel="Selected campus image" style={{width:'100%',height:220,resizeMode:'contain'}}/>:null}<LabeledSwitch label="I have permission to use and adapt this image" value={rights} onChange={setRights} disabled={locked}/><Field label="Helpful details (optional)" value={instructions} onChangeText={setInstructions} maxLength={1000} multiline editable={!locked}/>{capabilities?.image_analysis.available!==true?<Notice message={capabilities?.image_analysis.reason??'Image analysis is unavailable. Use this image as a tracing guide.'}/>:null}<View style={{gap:8}}>{capabilities?.image_analysis.available===true?<Button title={aerialPrompt?'Trace this image with AI':'Generate campus draft'} disabled={locked||!file||!rights||!canReplace} onPress={()=>void importImage(false)}/>:null}<Button title="Use image as tracing guide" kind="secondary" disabled={locked||!file||!rights||!canReplace} onPress={()=>void importImage(true)}/></View></>:null}
 {method==='geojson'?<><Button title={fileName||'Choose GeoJSON file'} kind="secondary" disabled={locked} onPress={()=>void mapFile()}/><DomainText>Geographic building outlines, paths and landscape features · up to 2 MB</DomainText><Field label="Source and required attribution" value={attribution} onChangeText={setAttribution} maxLength={500} editable={!locked}/><LabeledSwitch label="I have permission to adapt this map data and supplied its attribution" value={rights} onChange={setRights} disabled={locked}/><Button title="Import editable map" disabled={locked||!text||!rights||!attribution.trim()||!canReplace} onPress={()=>void task(async()=>onImport({kind:'geojson',text,label:fileName,attribution:attribution.trim(),rightsConfirmed:true}))}/></>:null}
 {method==='markup'?<><Field label="HTML shapes" value={markup} onChangeText={setMarkup} maxLength={48000} editable={!locked} multiline/><DomainText>{'Use empty divs with data-kind="building" or "surface", data-name, and inline left, top, width and height in pixels. Optional clip-path: polygon() uses percentage points. Example: <div data-kind="building" data-name="Library" style="left:20px;top:30px;width:60px;height:40px;"></div>'}</DomainText><Button title="Translate editable shapes" disabled={locked||!markup.trim()||!canReplace} onPress={()=>void task(async()=>onImport({kind:'markup',text:markup,label:'HTML campus layout'}))}/></>:null}
 </Section>;
}
