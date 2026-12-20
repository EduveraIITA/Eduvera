import { useState } from 'react';
import { View,Text } from 'react-native';
import { ControlButton } from '../../ui/DomainControls';
import { useTheme } from '../../ui/theme';
import Svg, { Path, Rect } from 'react-native-svg';
import { gatePassQr, type GateIssuedPass } from '../../lib/gate-management';

export function PrivateGateQr({ pass }: { pass: GateIssuedPass }) {
  const qr = gatePassQr(pass.qr),{colors}=useTheme();
  const [showCode,setShowCode]=useState(false);
  return <><View style={{ width: '100%', maxWidth: 320, alignSelf: 'center', aspectRatio: 1 }}
    accessibilityLabel={`${pass.kind} QR pass for ${pass.name}`} accessible>
    <Svg width="100%" height="100%" viewBox={`0 0 ${qr.size} ${qr.size}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Rect width="100%" height="100%" fill="#fff" />
      <Path d={qr.path} fill="#000" />
    </Svg>
  </View><ControlButton title={showCode?'Hide pass code':'Show pass code'} onPress={()=>setShowCode(value=>!value)}/>{showCode?<Text selectable style={{color:colors.ink,fontSize:15,lineHeight:24,textAlign:'center'}}>{pass.qr}</Text>:null}</>;
}
