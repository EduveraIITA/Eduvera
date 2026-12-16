import { createElement, useId } from 'react';
import type { AccessMode } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import { ListGroup } from '../ui/components';
import { useTheme } from '../ui/theme';
import { accommodationAccessChoices } from './accommodation-access-choices';

export function AccommodationAccessChoice({ value, disabled, onChange }: {
  value: AccessMode | null; disabled: boolean; onChange: (value: AccessMode) => void;
}) {
  const name = useId(), { colors } = useTheme();
  return <ListGroup inset borderless>{createElement('div', { role: 'radiogroup', 'aria-label': 'Access arrangement' },
    accommodationAccessChoices.map((choice, index) => createElement('label', {
      key: choice.value,
      style: { minHeight: 52, display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0',
        boxSizing: 'border-box', borderTop: index ? `1px solid ${colors.border}` : undefined,
        color: colors.ink, opacity: disabled ? 0.5 : 1, cursor: disabled ? 'default' : 'pointer' },
    }, createElement('span', { style: { flex: 1, fontSize: 15, lineHeight: '21px' } }, choice.label),
    createElement('input', { type: 'radio', name, value: choice.value, checked: value === choice.value, disabled,
      onChange: () => onChange(choice.value), style: { width: 22, height: 22, margin: 0, flexShrink: 0, accentColor: colors.action } }))))}</ListGroup>;
}
