import type { InstitutionTerminology } from '../../../../packages/contracts/src/institution-first-setup';
import { terminologyFields } from '../../lib/institution-first-setup';
import { Text } from 'react-native';
import { Field } from '../../ui/components';
import { Disclosure } from '../../ui/DomainControls';
import { useTheme } from '../../ui/theme';

export function AcademicTerminologyFields({ values, inherited, onChange, disabled }: {
  values: InstitutionTerminology;
  inherited?: InstitutionTerminology | undefined;
  onChange: (value: InstitutionTerminology) => void;
  disabled: boolean;
}) {
  const { colors } = useTheme();
  return <Disclosure title="Academic terms" defaultOpen={Object.values(values).some(Boolean)}>
    <Text style={{ color: colors.muted }}>Leave a field blank to use the institution’s wording.</Text>
    {terminologyFields.map(({ key, label }) => <Field key={key} label={label} value={values[key] ?? ''}
      placeholder={inherited?.[key] ?? label} maxLength={48} editable={!disabled}
      onChangeText={value => onChange({ ...values, [key]: value })} />)}
  </Disclosure>;
}
