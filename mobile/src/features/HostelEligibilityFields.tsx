import type { HostelEligibilityDraft } from '../lib/hostel-eligibility';
import { InfoDisclosure } from '../ui/DomainControls';
import { Field } from '../ui/components';
import { Text } from 'react-native';
import { useTheme } from '../ui/theme';

export function HostelEligibilityFields({ value, onChange, disabled }: {
  value: HostelEligibilityDraft; onChange(value: HostelEligibilityDraft): void; disabled: boolean;
}) {
  const { colors } = useTheme();
  return <InfoDisclosure title="Hostel eligibility">
    <Text style={{ color: colors.muted }}>Optional rules reviewed when assigning a room. Enter criteria only.</Text>
    <Field label="Minimum age" value={value.minAge} maxLength={3} keyboardType="number-pad" editable={!disabled} onChangeText={minAge => onChange({ ...value, minAge })} />
    <Field label="Maximum age" value={value.maxAge} maxLength={3} keyboardType="number-pad" editable={!disabled} onChangeText={maxAge => onChange({ ...value, maxAge })} />
    <Field label="Gender eligibility" value={value.gender} maxLength={160} editable={!disabled} onChangeText={gender => onChange({ ...value, gender })} />
    <Field label="House eligibility" value={value.house} maxLength={160} editable={!disabled} onChangeText={house => onChange({ ...value, house })} />
  </InfoDisclosure>;
}
