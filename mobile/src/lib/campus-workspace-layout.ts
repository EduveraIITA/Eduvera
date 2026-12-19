/** Frame intersection handles iOS overlay keyboards and Android resize equally. */
export function campusKeyboardOverlap(frame:{y:number;height:number},keyboardTop:number|null):number{
  if(keyboardTop===null||![frame.y,frame.height,keyboardTop].every(Number.isFinite)||frame.height<=0)return 0;
  return Math.max(0,Math.min(frame.height,frame.y+frame.height-keyboardTop));
}
export function campusPanelHeight(height:number,expanded:boolean,keyboardVisible:boolean,interior=false,bottomOverlap=0):number{
  const frame=Math.max(0,Number.isFinite(height)?height:0);
  // The bottom inset is outside the usable sheet, including on short hosts.
  const bottom=keyboardVisible?0:Math.min(frame,Math.max(0,Number.isFinite(bottomOverlap)?bottomOverlap:0));
  const available=frame-bottom;
  if(keyboardVisible)return Math.max(0,available-Math.min(64,available*.24));
  // Keep the exterior map visible at the medium detent. A floor needs a little
  // more room for its second control row and fine-grained drawing. In very
  // short windows the sheet owns almost all of the remaining space.
  const mapStrip=available<190?Math.min(12,available*.08):Math.min(interior?156:128,available*.24);
  const maximum=available-mapStrip;
  const resting=Math.min(maximum,Math.max(interior?222:244,available*(interior?.35:.50)));
  return bottom+(expanded?Math.min(maximum,Math.max(resting,available*.76)):resting);
}

/** Reserve only the controls actually present in the current map viewport. */
export function campusMapControlLayout(height:number,interior:boolean,keyboardVisible:boolean,bottomOverlap=0){
  const frame=Math.max(0,Number.isFinite(height)?height:0);
  const bottom=keyboardVisible?0:Math.min(frame,Math.max(0,Number.isFinite(bottomOverlap)?bottomOverlap:0));
  const available=frame-bottom;
  const floor=interior&&!keyboardVisible&&available>=68;
  const toolbar=!keyboardVisible&&available>=(interior?192:68);
  const zoom=toolbar&&available>=(interior?218:184);
  return {toolbar,floor,zoom,viewportInsets:{top:toolbar&&floor?112:toolbar||floor?62:Math.min(8,available*.2),bottom:zoom?62:Math.min(8,available*.2)}};
}
