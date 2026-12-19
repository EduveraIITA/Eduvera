import { resourceTagLabel } from '../../lib/workspace-labels';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeftIcon } from 'phosphor-react-native/src/icons/ArrowLeft';
import { CaretRightIcon } from 'phosphor-react-native/src/icons/CaretRight';
import { CubeIcon } from 'phosphor-react-native/src/icons/Cube';
import { DoorOpenIcon } from 'phosphor-react-native/src/icons/DoorOpen';
import { MagnifyingGlassIcon } from 'phosphor-react-native/src/icons/MagnifyingGlass';
import { StackIcon } from 'phosphor-react-native/src/icons/Stack';
import type { CampusScenePublished } from '../../../../packages/contracts/src/campus-scenes/contracts';
import type { CampusSceneDocument, CampusSceneElement } from '../../../../packages/contracts/src/campus-scenes/types';
import { buildingExplorerResourceStatus, sceneBuildingExplorer, type BuildingExplorerNode } from '../../../../packages/contracts/src/campus-scenes/sceneBuildingExplorer';
import { sceneBuildingFloorIds } from '../../../../packages/contracts/src/campus-scenes/sceneInterior';
import type { CampusMapAsset } from '../../../../packages/contracts/src/campus-operation';
import { nativeCampusPage } from '../../lib/native-campus';
import { SearchField } from '../../ui/components';
import { useTheme } from '../../ui/theme';
import type { CampusLayerReadState } from './CampusPublishedDetails';

export interface CampusBuildingPanelProps {
  building: CampusSceneElement;
  scene: CampusSceneDocument;
  places: CampusScenePublished['places'];
  assets: CampusMapAsset[];
  resourceState?: CampusLayerReadState;
  selectedSpaceId: string | null;
  selectedElementId: string | null;
  onSelectPlace: (spaceId: string) => void;
  onSelectElement: (elementId: string) => void;
}

/** A directory of the selected, published building. The screen's canonical
 * selection owns its title, location and actions; the list only browses it. */
export function CampusBuildingPanel(props: CampusBuildingPanelProps) {
  return <BuildingContents key={props.building.id} {...props} />;
}

function BuildingContents({ building, scene, places, assets, resourceState, selectedSpaceId, selectedElementId, onSelectPlace, onSelectElement }: CampusBuildingPanelProps) {
  const { colors } = useTheme();
  const [finding, setFinding] = useState(false), [search, setSearch] = useState('');
  const [pages, setPages] = useState<Record<string, number>>({});
  const model = useMemo(() => sceneBuildingExplorer({building,scene,places,assets}), [building,scene,places,assets]);
  const selected = (selectedElementId?model.nodes.get(`resource:${selectedElementId}`):undefined)
    ?? (selectedSpaceId?model.nodes.get(`place:${selectedSpaceId}`):undefined);
  const parent = selected?.kind==='resource' ? (selected.parentId?model.nodes.get(selected.parentId):undefined) : selected;
  const parentOfSelection = selected?.parentId ? model.nodes.get(selected.parentId) : undefined;
  const mappedFloors = useMemo(() => new Set(sceneBuildingFloorIds(scene, building)), [scene, building]);
  const name = (node: BuildingExplorerNode) => {
    if (node.kind === 'place') return node.place.name;
    const place = places.find(item => item.id === node.asset.space_id);
    const prefix = place ? `${place.name} · ` : '';
    const label = prefix && node.asset.name.startsWith(prefix) && node.asset.name.slice(prefix.length).trim() ? node.asset.name.slice(prefix.length) : node.asset.name;
    return label.charAt(0).toLocaleUpperCase() + label.slice(1);
  };
  const mapped = (node: BuildingExplorerNode) => node.kind === 'resource' || (node.place.kind === 'floor' ? mappedFloors.has(node.place.id) : Boolean(node.elementId));
  const note = (node: BuildingExplorerNode) => node.kind === 'resource'
    ? [resourceTagLabel(node.asset.asset_tag), buildingExplorerResourceStatus(node.asset)].filter(Boolean).join(' · ')
    : !mapped(node) ? 'No published plan' : node.place.kind === 'floor' ? 'Floor plan' : node.place.kind.replaceAll('_', ' ');
  const path = (node: BuildingExplorerNode) => {
    const names: string[] = [];
    const seen = new Set<string>();
    let cursor = node.parentId ? model.nodes.get(node.parentId) : undefined;
    while(cursor&&!seen.has(cursor.id)){
      seen.add(cursor.id); names.unshift(name(cursor)); cursor=cursor.parentId?model.nodes.get(cursor.parentId):undefined;
    }
    return names.join(' › ');
  };
  const query = search.trim().slice(0,200).toLocaleLowerCase();
  const searching=finding&&!!query;
  // A building-wide search jumps directly to the matched published place or
  // resource; its parent path makes identical labels distinguishable.
  const items=searching ? [...model.nodes.values()].filter(node=>[name(node), node.kind==='resource'?node.asset.name:'',node.kind==='resource'?node.asset.asset_tag??'':node.place.code].join(' ').toLocaleLowerCase().includes(query))
    : parent?.children??model.children;
  const pageKey=`${searching?'search':parent?.id??'root'}:${query}`;
  const page=nativeCampusPage(items,pages[pageKey]??1);
  const choose=(node:BuildingExplorerNode)=>{
    setFinding(false);setSearch('');
    if(node.kind==='resource')onSelectElement(node.elementId);else onSelectPlace(node.place.id);
  };
  const back=()=>{
    setFinding(false);setSearch('');
    if(parentOfSelection?.kind==='place')onSelectPlace(parentOfSelection.place.id);else onSelectElement(building.id);
  };
  const heading=searching?'Search results':parent?.kind==='place'?(parent.place.kind==='floor'?'Rooms & equipment':`Inside ${parent.place.name}`):'Places & equipment';
  const summary=[model.floors?`${model.floors} ${model.floors===1?'floor':'floors'}`:'',resourceState==='current'?`${model.resources} mapped ${model.resources===1?'resource':'resources'}`:resourceState==='loading'?'Equipment loading…':resourceState==='unavailable'?'Equipment status unavailable':''].filter(Boolean).join(' · ');
  const emptyDescription=searching?(resourceState==='current'?'No matching places or equipment.':'No matching published places.')
    :resourceState==='current'?'No further published places or mapped equipment here.':'No further published places here.';
  return <View style={styles.content}>
    <View style={styles.tools}>
      {selected?<Pressable accessibilityRole="button" accessibilityLabel={parentOfSelection?'Back to parent place':'Back to building overview'} onPress={back} style={({pressed})=>[styles.back,{opacity:pressed ? .65 : 1}]}><ArrowLeftIcon size={18} color={colors.link}/><Text style={[styles.actionText,{color:colors.link}]}>{parentOfSelection?name(parentOfSelection):building.label}</Text></Pressable>
        :summary?<Text style={[styles.meta,styles.flex,{color:colors.muted}]}>{summary}</Text>:<View style={styles.flex}/>}
      <Pressable accessibilityRole="button" accessibilityLabel={finding?'Close building search':'Search inside this building'} accessibilityState={{expanded:finding}} onPress={()=>{setFinding(!finding);setSearch('');}} style={({pressed})=>[styles.searchButton,{opacity:pressed ? .65 : 1}]}><MagnifyingGlassIcon size={20} color={colors.link}/></Pressable>
    </View>
    {finding?<SearchField label="Find inside this building" value={search} onChangeText={setSearch} placeholder="Place or equipment name"/>:null}
    {selected?.kind==='place'&&!mapped(selected)?<Text style={[styles.meta,{color:colors.muted}]}>This place has no published interior plan yet.</Text>:null}
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.ink}]}>{heading}</Text>
    {page.rows.length?<View>{page.rows.map(node=>{
      const Glyph=node.kind==='resource'?CubeIcon:node.place.kind==='floor'?StackIcon:DoorOpenIcon;
      const active=selected?.id===node.id;
      const tone=node.kind==='resource'?(node.asset.native_state==='unavailable'||node.asset.signal.impact==='not_working'&&node.asset.signal.state==='reported_fault'?colors.danger:['reported_fault','awaiting_verification'].includes(node.asset.signal.state)?colors.warning:node.asset.native_state==='available'?colors.positive:colors.muted):colors.muted;
      return <Pressable key={node.id} accessibilityRole="button" accessibilityLabel={`${name(node)}, ${note(node)}${node.children.length?', open contents':''}`} accessibilityState={{selected:active}} onPress={()=>choose(node)} style={({pressed})=>[styles.row,{backgroundColor:active?colors.row:'transparent',borderBottomColor:colors.border,opacity:pressed ? .65 : 1}]}>
        <Glyph size={20} color={active?colors.link:colors.muted}/><View style={styles.flex}><Text style={[styles.rowTitle,{color:colors.ink}]}>{name(node)}</Text>{searching&&path(node)?<Text style={[styles.meta,{color:colors.muted}]}>{path(node)}</Text>:null}<Text style={[styles.meta,{color:tone}]}>{note(node)}</Text></View><CaretRightIcon size={16} color={colors.muted}/>
      </Pressable>;
    })}</View>:<View style={{gap:4}}><Text style={[styles.meta,{color:colors.muted}]}>{emptyDescription}</Text>{resourceState==='loading'||resourceState==='unavailable'?<Text style={[styles.meta,{color:colors.muted}]}>{resourceState==='loading'?'Equipment status is loading…':'Equipment status is unavailable.'}</Text>:null}</View>}
    {page.pages>1?<Pagination page={page.page} pages={page.pages} label="places" onChange={value=>setPages(current=>({...current,[pageKey]:value}))}/>:null}
  </View>;
}

function Pagination({ page, pages, onChange, label }: { page: number; pages: number; onChange: (page: number) => void; label: string }) {
  const { colors } = useTheme();
  return <View style={styles.pagination}><Pressable accessibilityRole="button" accessibilityLabel={`Previous ${label}`} accessibilityState={{ disabled: page <= 1 }} disabled={page <= 1} onPress={() => onChange(page - 1)} style={({ pressed }) => [styles.pageAction, { opacity: page <= 1 ? .4 : pressed ? .65 : 1 }]}><Text style={[styles.actionText, { color: colors.link }]}>Previous</Text></Pressable><Text style={[styles.meta, { color: colors.muted }]}>{page} of {pages}</Text><Pressable accessibilityRole="button" accessibilityLabel={`Next ${label}`} accessibilityState={{ disabled: page >= pages }} disabled={page >= pages} onPress={() => onChange(page + 1)} style={({ pressed }) => [styles.pageAction, { opacity: page >= pages ? .4 : pressed ? .65 : 1 }]}><Text style={[styles.actionText, { color: colors.link }]}>Next</Text></Pressable></View>;
}

const styles = StyleSheet.create({
  content:{gap:8}, flex:{flex:1,minWidth:0}, tools:{flexDirection:'row',gap:8,alignItems:'center',justifyContent:'space-between'},
  back:{flex:1,minHeight:44,flexDirection:'row',gap:8,alignItems:'center',paddingRight:8}, searchButton:{width:44,height:44,alignItems:'center',justifyContent:'center'},
  meta:{fontSize:13,lineHeight:19}, actionText:{fontSize:14,lineHeight:20,fontWeight:'600',flexShrink:1}, heading:{fontSize:16,lineHeight:22,fontWeight:'600'},
  row:{minHeight:56,flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:4,paddingVertical:9,borderBottomWidth:StyleSheet.hairlineWidth}, rowTitle:{fontSize:15,lineHeight:21,fontWeight:'600'},
  pagination:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8}, pageAction:{minHeight:44,justifyContent:'center',paddingHorizontal:4},
});
