import { apiFetch } from '../../lib/api';
import { campusPlaceLabel } from '../../lib/campus-place-label';
import { useEffect, useRef, useState } from 'react';
import { Image, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { CampusSceneDocument, CampusSceneImportCapabilities, CampusSceneSpace } from '../../../../packages/contracts/src/campus-scenes/types';
import type { NativePendingFile } from '../../lib/native-pending-action';
import { campusImageFileMetadata, campusImageFormats, campusImageMaxBytes, campusImagePickerTypes, campusImageUploadMime } from '../../lib/campus-scene-image';
import { campusSceneDefinitiveImportFailure, campusSceneFloorBelongsToBuilding, campusSceneFloorIntake, type NativeFloorPlanIntakeRequest } from '../../lib/campus-scene-inspector';
import { cachePrivatePng, pickPrivateFile, privateFilePreview, readPrivateFile, removePrivateFile } from '../../lib/private-file';
import { useOperationContext } from '../../lib/use-operation-context';
import { ScreenBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { Button, Empty, Field, Notice, Section } from '../../ui/components';
import { ChoiceMenu, ControlButton, Disclosure } from '../../ui/DomainControls';

export type { NativeFloorPlanIntakeRequest } from '../../lib/campus-scene-inspector';
export interface CampusSceneFloorPlanIntakeProps {href:string;root:string;document:CampusSceneDocument;spaces:readonly CampusSceneSpace[];initialBuildingId?:string|null;capabilities?:CampusSceneImportCapabilities;disabled?:boolean;onPrepare:(request:NativeFloorPlanIntakeRequest)=>Promise<void>;onClose:()=>void}

/** The form owns picked originals; the command journal retains a separate immutable copy. */
export function CampusSceneFloorPlanIntake({href,root,document,spaces,initialBuildingId,capabilities,disabled=false,onPrepare,onClose}:CampusSceneFloorPlanIntakeProps){
 const buildings=spaces.filter(space=>space.status!=='inactive'&&document.elements.some(element=>element.kind==='building'&&element.space_id===space.id));
 const [buildingId,setBuildingId]=useState(()=>buildings.some(space=>space.id===initialBuildingId)?initialBuildingId!:buildings[0]?.id??'');
 const floors=spaces.filter(space=>space.status!=='inactive'&&campusSceneFloorBelongsToBuilding(space,buildingId,spaces));
 const [floorId,setFloorId]=useState(()=>floors[0]?.id??''),[floorName,setFloorName]=useState('Ground floor'),[floorCode,setFloorCode]=useState(''),[file,setFile]=useState<NativePendingFile|null>(null),[preview,setPreview]=useState<string|null>(null),[rights,setRights]=useState(false),[instructions,setInstructions]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[terminalFailure,setTerminalFailure]=useState(false);
 const [source,setSource]=useState<{ uri:string; name:string; format:'pdf'|'dxf' }|null>(null);
 const [page,setPage]=useState('1'),[previewPage,setPreviewPage]=useState(''),[omitted,setOmitted]=useState<string[]>([]);
 const inFlight=useRef(false),alive=useRef(true),selectedFile=useRef<NativePendingFile|null>(null),selectedSource=useRef<typeof source>(null);
 const documentLimit=campusImageMaxBytes, documentPreview=capabilities?.document_plan_preview===true;
 const remove=(uri?:string)=>uri?removePrivateFile(uri).catch(()=>{}):Promise.resolve();
 const replaceFiles=async (next:NativePendingFile|null,nextSource:typeof source)=>{
  const previous=[selectedFile.current?.uri,selectedSource.current?.uri];
  selectedFile.current=next;selectedSource.current=nextSource;setFile(next);setSource(nextSource);
  await Promise.all(previous.filter(uri=>uri&&uri!==next?.uri&&uri!==nextSource?.uri).map(remove));
 };
 const rasterFile=async(uri:string,name:string,bytes:Uint8Array):Promise<NativePendingFile>=>{
  const metadata=campusImageFileMetadata(name,bytes),digest=await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,new Uint8Array(bytes));
  return {uri,...metadata,hash:Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('')};
 };
 const capture=useOperationContext(JSON.stringify([href,buildingId,floorId,'floor-plan-intake']));
 const maxImageBytes=capabilities?.max_image_bytes??campusImageMaxBytes,analysisAvailable=(capabilities?.floor_plan_analysis?.available??capabilities?.image_analysis.available)===true,locked=disabled||busy;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;void remove(selectedFile.current?.uri);void remove(selectedSource.current?.uri);};},[]);
 useEffect(()=>{let current=true,release:(()=>void)|undefined;setPreview(null);if(file&&file.type!=='image/tiff')void privateFilePreview(file.uri,file.type).then(value=>{if(!current){value.release();return;}release=value.release;setPreview(value.uri);}).catch(cause=>{if(current)setError(cause instanceof Error?cause.message:'The private plan preview could not load.');});return()=>{current=false;release?.();};},[file?.uri,file?.type]);
 useScreenExitGuard({dirty:!!file||!!source,blocked:busy,title:'Leave floor-plan intake?',message:'The unprepared image selection and notes will be discarded.'});
 let request:NativeFloorPlanIntakeRequest|null=null;try{if(!source||previewPage===page)request=campusSceneFloorIntake(document,spaces,{file,buildingId,floorId,floorName,floorCode,instructions,rights,traceOnly:!analysisAvailable},maxImageBytes);}catch{/* The fielded choices remain editable until complete. */}
 const choose=async()=>{
  if(locked||inFlight.current)return;
  inFlight.current=true;setBusy(true);setError('');
  let picked:Awaited<ReturnType<typeof pickPrivateFile>>=null;
  try{
   const assertCurrent=capture(), images=campusImagePickerTypes(Platform.OS==='web');
   const planTypes=Platform.OS==='web'?['application/pdf','.pdf','.dxf']:['application/pdf','application/dxf','image/vnd.dxf'];
   picked=await pickPrivateFile(documentPreview?[...images,...planTypes]:images,Math.max(maxImageBytes,documentLimit));
   assertCurrent();if(!picked)return;
   const extension=picked.name.split('.').pop()?.toLowerCase();
   if(documentPreview&&(extension==='pdf'||extension==='dxf')){
    await readPrivateFile(picked.uri,documentLimit);assertCurrent();
    await replaceFiles(null,{uri:picked.uri,name:picked.name,format:extension});
   }else{
    const content=await readPrivateFile(picked.uri,maxImageBytes);
    const next=await rasterFile(picked.uri,picked.name,content.bytes);assertCurrent();
    await replaceFiles(next,null);
   }
   setRights(false);setPage('1');setPreviewPage('');setOmitted([]);setTerminalFailure(false);picked=null;
  }catch(cause){
   if(picked)await remove(picked.uri);
   if(alive.current)setError(cause instanceof Error?cause.message:'The private floor plan could not be opened.');
  }finally{inFlight.current=false;if(alive.current)setBusy(false);}
 };
 const renderPlan=async()=>{
  if(locked||inFlight.current||!rights||!source)return;
  const number=Number(page);
  if(!/^\d+$/.test(page)||!Number.isInteger(number)||number<1||number>100){setError('Choose a page from 1 to 100.');return;}
  inFlight.current=true;setBusy(true);setError('');
  let staged:Awaited<ReturnType<typeof cachePrivatePng>>|undefined;
  try{
   const assertCurrent=capture(),original=await readPrivateFile(source.uri,documentLimit);assertCurrent();
   let binary='';
   for(let offset=0;offset<original.bytes.length;offset+=0x8000)binary+=String.fromCharCode(...original.bytes.subarray(offset,offset+0x8000));
   const result=await apiFetch<{image_base64:string;unsupported_entities:string[]}>(root+'imports/floor-plan-preview/',{
    method:'POST',body:JSON.stringify({format:source.format,page:number,rights_confirmed:true,data_base64:btoa(binary)}),
   });
   assertCurrent();
   if(typeof result?.image_base64!=='string'||result.image_base64.length>Math.ceil(maxImageBytes/3)*4
      ||!Array.isArray(result.unsupported_entities)||result.unsupported_entities.length>10
      ||!result.unsupported_entities.every(value=>typeof value==='string'&&value.length<=32))throw new Error('The plan preview could not be verified.');
   const bytes=Uint8Array.from(atob(result.image_base64),value=>value.charCodeAt(0));
   staged=await cachePrivatePng(bytes,`floor-plan-${number}.png`,maxImageBytes);
   const next=await rasterFile(staged.uri,staged.name,bytes);assertCurrent();
   await replaceFiles(next,source);staged=undefined;setPreviewPage(page);setOmitted(result.unsupported_entities);
  }catch(cause){
   if(staged)await remove(staged.uri);
   if(alive.current)setError(cause instanceof Error?cause.message:'The private floor plan could not be rendered.');
  }finally{inFlight.current=false;if(alive.current)setBusy(false);}
 };
 const prepare=async(traceOnly=false)=>{if(locked||!file||inFlight.current)return;inFlight.current=true;setBusy(true);setError('');setTerminalFailure(false);try{
  const assertCurrent=capture(),original=file,body=campusSceneFloorIntake(document,spaces,{file:original,buildingId,floorId,floorName,floorCode,instructions,rights,traceOnly:traceOnly||!analysisAvailable},maxImageBytes),content=await readPrivateFile(original.uri,maxImageBytes);assertCurrent();
  if(campusImageUploadMime(content.bytes)!==original.type)throw new Error('The selected private floor plan changed. Choose it again before preparing.');
  const hash=Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,content.bytes)),value=>value.toString(16).padStart(2,'0')).join('');assertCurrent();if(content.size!==original.size||hash!==original.hash)throw new Error('The selected private floor plan changed. Choose it again before preparing.');
  // The controller stages its own copy before dispatch; keep this original for
  // an explicit tracing fallback until the form closes or the file is replaced.
  await onPrepare(body);
 }catch(cause){if(alive.current){setTerminalFailure(campusSceneDefinitiveImportFailure(cause));setError(cause instanceof Error?cause.message:'This floor plan could not be prepared. The campus layout is unchanged.');}}finally{inFlight.current=false;if(alive.current)setBusy(false);}};
 return <Section title="Add a floor plan"><ScreenBack title="Back to campus drawing" priority={30} disabled={busy} onPress={onClose}/>{!buildings.length?<Empty title="Connect a building in the campus drawing first" message="A floor plan fits inside one existing mapped building."/>:<>
  <Notice message="Choose a floor and upload its plan. Review the proposed rooms together before creating campus places."/><ChoiceMenu showLabel label="Building" value={buildingId} options={buildings.map(space=>({value:space.id,label:campusPlaceLabel(space,spaces)}))} disabled={locked} onChange={value=>{setBuildingId(value);setFloorId(spaces.find(space=>space.status!=='inactive'&&campusSceneFloorBelongsToBuilding(space,value,spaces))?.id??'');setError('');}}/><ChoiceMenu showLabel label="Floor" value={floorId} options={[...floors.map(space=>({value:space.id,label:campusPlaceLabel(space,spaces)})),{value:'',label:'Create a floor with these rooms'}]} disabled={locked} onChange={value=>{setFloorId(value);setError('');}}/>{!floorId?<Field label="New floor name" placeholder="e.g. First floor" value={floorName} maxLength={160} editable={!locked} onChangeText={setFloorName}/>:null}
  <Button title={file||source?'Choose another floor-plan file':'Choose floor-plan file'} disabled={locked} onPress={()=>void choose()}/>
  <Notice message={source?.name??file?.name??(documentPreview?'PNG, JPEG, WebP, single-page TIFF, PDF or ASCII DXF · Up to 4 MiB':campusImageFormats)}/>
  {file?.type==='image/tiff'?<Notice message="The TIFF preview appears after the image is prepared."/>:null}
  {source?.format==='pdf'?<Field label="PDF page" placeholder="e.g. 1" value={page} maxLength={3} keyboardType="number-pad" editable={!locked} onChangeText={setPage}/>:null}
  <Button title={rights?'Permission to use and adapt this plan: confirmed':'I have permission to use and adapt this floor plan'} kind={rights?'primary':'secondary'} disabled={locked||!file&&!source} onPress={()=>setRights(!rights)}/>
  {source?<ControlButton title={source.format==='pdf'?'Preview PDF page':'Preview DXF drawing'} disabled={locked||!rights} onPress={()=>void renderPlan()}/>:null}
  {preview&&(!source||previewPage===page)?<Image accessibilityLabel="Selected private floor plan for review" source={{uri:preview}} resizeMode="contain" style={{width:'100%',height:220}}/>:null}
  {omitted.length&&previewPage===page?<Notice tone="warning" message={`The DXF preview omits ${omitted.join(', ')}. Use an exported PDF if those details are needed.`}/>:null}
  <Disclosure title="Details that help · optional"><Field label="Notes about this plan" value={instructions} maxLength={1000} multiline editable={!locked} placeholder="Reception at the bottom; the central area is a corridor." onChangeText={setInstructions}/>{!floorId?<Field label="Floor code · optional" value={floorCode} maxLength={40} editable={!locked} autoCapitalize="characters" placeholder="Auto if left blank" onChangeText={setFloorCode}/>:null}</Disclosure>
  {!analysisAvailable?<Notice message={`${capabilities?.floor_plan_analysis?'Floor-plan analysis is unavailable.':capabilities?.image_analysis.reason??'Image analysis is unavailable.'} Use the same editor to trace this plan.`}/>:null}{error?<Notice tone="warning" message={error}/>:null}{terminalFailure?<Notice message="The previous analysis may have used an allowance. Start a new attempt when ready, or trace the plan instead."/>:null}<Disclosure title="What happens next"><Notice message="The plan fits inside the selected building as an editable proposal. Check its position, names and openings. Furniture remains illustrative until linked to recorded resources. Publication is a separate decision."/></Disclosure>
  {analysisAvailable&&file&&rights?<ControlButton title="Trace plan instead" disabled={locked||!request} onPress={()=>void prepare(true)}/>:null}<Button title={terminalFailure?'Start a new attempt':analysisAvailable?'Find rooms in this plan':'Use plan as tracing guide'} disabled={locked||!request} busy={busy} onPress={()=>void prepare()}/>
 </>}</Section>;
}
