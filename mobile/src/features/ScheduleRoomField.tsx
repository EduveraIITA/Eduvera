import type { SchedulePlaceChoice } from '../../../packages/contracts/src/schedule-period';
import { Text } from 'react-native';
import { ChoiceMenu } from '../ui/DomainControls';
import { Field } from '../ui/components';
import { useTheme } from '../ui/theme';

export function ScheduleRoomField({ places, spaceId, room, disabled, onPlace, onRoom }: {
  places?: readonly SchedulePlaceChoice[] | undefined;
  spaceId: string | null | undefined;
  room: string;
  disabled: boolean;
  onPlace(id: string | null, label: string): void;
  onRoom(label: string): void;
}) {
  const { colors } = useTheme();
  const selected = places?.find(place => place.id === spaceId);
  const unavailable = !!spaceId && !!places && !selected;
  return <>
    {places ? <ChoiceMenu label="Campus room" showLabel value={spaceId ?? ''} disabled={disabled}
      options={[
        { value: '', label: 'No linked room' },
        ...(unavailable ? [{ value: spaceId, label: 'Saved room unavailable' }] : []),
        ...places.map(place => ({ value: place.id, label: place.label })),
      ]}
      onChange={id => onPlace(id || null, places.find(place => place.id === id)?.name.slice(0, 80) ?? room)} /> : null}
    {selected ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>{selected.label}</Text> : null}
    <Field placeholder="e.g. Room 101" label="Room label · optional" value={room} onChangeText={onRoom} maxLength={80} editable={!disabled} />
  </>;
}
