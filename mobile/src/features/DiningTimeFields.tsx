import { useMemo, useState } from 'react';
import { View, Text } from 'react-native';
import { useTheme } from '../ui/theme';
import { themeRadii } from '../ui/theme-tokens';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { useOperationClock } from '../lib/use-operation-clock';
import { diningFold, diningInput, diningInstant, diningTimeOptions } from '../../../packages/contracts/src/dining-time';
import { TemporalField } from '../ui/TemporalField';
import { ChoiceMenu } from '../ui/DomainControls';
import { DomainText } from './ResourcesScreen';
import { ClockField } from '../ui/ClockField';
export function useDiningTimezone() {
  const session = useSession(), query = useApi<unknown>('/api/v1/workspace');
  const timezone = useMemo(() => {
    if (!query.data || query.error || !session.user || !session.schoolId) return '';
    try {
      const manifest = assertWorkspaceManifestContext(normalizeWorkspaceManifest(query.data), {
        actorUserId: session.user.id, institutionId: session.schoolId, environment: session.environment,
      });
      const value = manifest.context.time_zone;
      if (!value) return '';
      new Intl.DateTimeFormat('en', { timeZone: value });
      return value;
    } catch {
      return '';
    }
  }, [query.data, query.error, session.user?.id, session.schoolId, session.environment]);
  const error = query.error?.message || (!query.isPending && !timezone ? 'The current campus time zone could not be confirmed.' : '');
  return { timezone, pending: query.isPending, error, refetch: query.refetch };
}

export function useDiningTime(source: string) {
  const zone = useDiningTimezone(), clock = useOperationClock(source);
  const error = zone.error || clock.error;
  return {
    ...clock, timezone: zone.timezone, error,
    pending: !error && (zone.pending || !clock.now),
    retry: () => Promise.allSettled([zone.refetch(), clock.read()]),
  };
}

export function diningTimezoneLabel(timezone: string) {
  return timezone === 'UTC' ? 'Time zone · UTC' : `Campus time · ${timezone}`;
}
/** Keep the stored instant, including seconds and the selected repeated hour,
 * until the operator changes the local date or time. */
export function DiningRecordedTimeField({ label, initial, timezone, onChange, disabled }: {
  label: string; initial: string; timezone: string; onChange(value: string): void; disabled?: boolean;
}) {
  const original = diningInput(initial, timezone), originalFold = diningFold(initial, timezone);
  const [wall, setWall] = useState(original), [fold, setFold] = useState(originalFold);
  const update = (value: string, occurrence: string) => {
    setWall(value);
    setFold(occurrence);
    if (value === original && occurrence === originalFold) { onChange(initial); return; }
    try { onChange(diningInstant(value, timezone, occurrence)); } catch { onChange(''); }
  };
  return <DiningCampusTimeField label={label} value={wall} timezone={timezone} fold={fold} disabled={disabled}
    onChange={value => update(value, '')} onFold={occurrence => update(wall, occurrence)} />;
}
export function DiningCampusTimeField({label,value,onChange,timezone,fold,onFold,disabled,grouped}:{label:string;value:string;onChange(value:string):void;timezone:string;fold:string;onFold(value:string):void;disabled?:boolean;grouped?:boolean}){const {colors}=useTheme();let repeated=false;try{repeated=diningTimeOptions(value,timezone).length>1;}catch{}return <View style={grouped?{backgroundColor:colors.row,borderRadius:themeRadii.radiusCard,padding:16,gap:4}:undefined}>{grouped?<Text style={{color:colors.ink,fontSize:16,lineHeight:24,fontWeight:'600'}}>{label}</Text>:null}<TemporalField label={`${label} · date`} rowLabel={grouped?'Date':undefined} mode="date" value={value.slice(0,10)} onChange={date=>onChange(`${date}T${value.slice(11,16)||'12:00'}`)} disabled={disabled||!timezone}/><ClockField rowLabel={grouped?'Time':undefined} label={`${label} · campus time`} value={value.slice(11,16)} onChange={time=>onChange(`${value.slice(0,10)}T${time}`)} disabled={disabled||!timezone}/>{repeated?<ChoiceMenu label="This clock hour occurs twice" value={fold} options={[{value:'',label:'Choose which occurrence'},{value:'earlier',label:'Earlier occurrence'},{value:'later',label:'Later occurrence'}]} onChange={onFold} disabled={disabled}/>:null}{timezone ? <DomainText>{diningTimezoneLabel(timezone)}</DomainText> : null}</View>;}
