import { ChoiceMenu } from './DomainControls';

export function CampusFilter({ campuses = [], value, onChange, disabled, label = 'Campus', allLabel = 'All campuses', variant }: {
  campuses?: readonly { id: string; name: string }[] | undefined;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  label?: string;
  allLabel?: string | undefined;
  variant?: 'outlined' | 'surface' | undefined;
}) {
  if (!value && campuses.length < 2) return null;

  return <ChoiceMenu label={label} showLabel value={value} variant={variant}
    options={[
      { value: '', label: allLabel },
      ...(value && !campuses.some(campus => campus.id === value) ? [{ value, label: 'Selected campus' }] : []),
      ...campuses.map(campus => ({ value: campus.id, label: campus.name })),
    ]}
    disabled={disabled ?? false} onChange={onChange} />;
}
