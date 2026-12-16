import type { AcademicCalendarDefaultChange } from '../../../../packages/contracts/src/academic-calendar';
import { ChoiceMenu, ControlButton, Disclosure } from '../../ui/DomainControls';
import { Notice } from '../../ui/components';
import { TemporalField } from '../../ui/TemporalField';

type Props = {
  calendars: Array<{ id: string; name: string }>;
  change: AcademicCalendarDefaultChange | null;
  disabled: boolean;
  onChange: (change: AcademicCalendarDefaultChange | null) => void;
};

export function AcademicCalendarDefaultFields({ calendars, change, disabled, onChange }: Props) {
  return <Disclosure title="Schedule a calendar change" defaultOpen={!!change}>
    {change ? <>
      <ChoiceMenu showLabel wrapSelectedLabel label="Calendar from this date" value={change.calendar_id ?? ''}
        disabled={disabled} options={[{ value:'',label:'Institution calendar' }, ...calendars.map(item => ({ value:item.id,label:item.name }))]}
        onChange={value => onChange({ ...change, calendar_id:value || null })} />
      <TemporalField label="Effective date" mode="date" value={change.effective_on} disabled={disabled}
        onChange={effective_on => onChange({ ...change, effective_on })} />
      <Notice variant="plain" message="Choose a future date. The change applies to new records prepared from that date." />
      <ControlButton title="Remove scheduled change" disabled={disabled} onPress={() => onChange(null)} />
    </> : <ControlButton title="Choose a future calendar" disabled={disabled}
      onPress={() => onChange({ calendar_id:null, effective_on:'' })} />}
  </Disclosure>;
}
