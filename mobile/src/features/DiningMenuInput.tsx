import { View } from 'react-native';
import { Field } from '../ui/components';
import { ControlButton } from '../ui/DomainControls';
import { DomainText } from './DomainScreenSupport';

/** One item per row keeps a new menu easy to scan and remains compatible with
 * existing free-text descriptions, including pasted menus. */
export function DiningMenuInput({ label = 'Menu', value, onChange, disabled }: { label?: string; value: string; onChange(value:string):void; disabled?:boolean }) {
  const items=value.split('\n');
  function edit(index:number, text:string) {
    const next=items.map((item,i)=>i===index?text:item).join('\n');
    if(next.length<=4000)onChange(next);
  }
  return <View style={{gap:8}}>
    <DomainText>{label}</DomainText>
    {items.map((item,index)=><View key={index} style={{gap:4}}><Field label={`Menu item ${index+1}`} placeholder={index===0?'e.g. Vegetable pulao':'e.g. Fruit or yoghurt'} value={item} onChangeText={text=>edit(index,text)} editable={!disabled} maxLength={Math.max(1,4000-value.length+item.length)}/>{items.length>1?<ControlButton title="Remove item" disabled={disabled} onPress={()=>onChange(items.filter((_,i)=>i!==index).join('\n'))}/>:null}</View>)}
    <ControlButton title="Add menu item" disabled={disabled||value.length>=4000||!items[items.length-1]?.trim()} onPress={()=>onChange(value+'\n')}/>
  </View>;
}
