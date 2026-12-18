/** Retain compatibility with room catalogues sent by older servers. */
export function validReviewedExamClock(value:unknown):boolean {
  if(value===undefined)return true;
  if(typeof value!=='string'||!value||value.length>80)return false;
  try {new Intl.DateTimeFormat('en',{timeZone:value});return true;}catch{return false;}
}
