import { Pressable, Text, View } from 'react-native';
import { BarbellIcon } from 'phosphor-react-native/src/icons/Barbell';
import { BookOpenIcon } from 'phosphor-react-native/src/icons/BookOpen';
import { CalculatorIcon } from 'phosphor-react-native/src/icons/Calculator';
import { FlaskIcon } from 'phosphor-react-native/src/icons/Flask';
import { GlobeIcon } from 'phosphor-react-native/src/icons/Globe';
import { LaptopIcon } from 'phosphor-react-native/src/icons/Laptop';
import { PaletteIcon } from 'phosphor-react-native/src/icons/Palette';
import { TranslateIcon } from 'phosphor-react-native/src/icons/Translate';
import type { academicSubjectIcons } from '../lib/people-academic-catalogue';
import { ChoiceMenu, Disclosure } from '../ui/DomainControls';
import { Field } from '../ui/components';
import { useTheme } from '../ui/theme';

const icons = {
  'book-open': { label: 'Book', Glyph: BookOpenIcon },
  calculator: { label: 'Mathematics', Glyph: CalculatorIcon },
  'flask-conical': { label: 'Science', Glyph: FlaskIcon },
  languages: { label: 'Languages', Glyph: TranslateIcon },
  palette: { label: 'Art', Glyph: PaletteIcon },
  dumbbell: { label: 'Physical education', Glyph: BarbellIcon },
  laptop: { label: 'Computing', Glyph: LaptopIcon },
  'globe-2': { label: 'Geography', Glyph: GlobeIcon },
} satisfies Record<(typeof academicSubjectIcons)[number], { label: string; Glyph: typeof BookOpenIcon }>;

const palette = [
  { color: '#1D4ED8', label: 'Blue' },
  { color: '#0F766E', label: 'Teal' },
  { color: '#15803D', label: 'Green' },
  { color: '#B45309', label: 'Amber' },
  { color: '#BE185D', label: 'Rose' },
  { color: '#7E22CE', label: 'Purple' },
];

export function academicSubjectAppearanceLabel(field: string, value: string) {
  if (field === 'icon') return icons[value as keyof typeof icons]?.label ?? 'Book';
  return palette.find(option => option.color === value.toUpperCase())?.label ?? 'Custom color';
}

export function AcademicSubjectAppearance({ icon, color, disabled, onIcon, onColor }: {
  icon: string; color: string; disabled: boolean; onIcon: (value: string) => void; onColor: (value: string) => void;
}) {
  const { colors } = useTheme();
  const { Glyph } = icons[icon as keyof typeof icons] ?? icons['book-open'];
  const previewColor = /^#[a-f0-9]{6}$/iu.test(color) ? color : colors.muted;
  const colorOptions = palette.some(option => option.color === color.toUpperCase())
    ? palette : [...palette, { color: previewColor, label: 'Custom color' }];
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
      <View style={{ flex: 1 }}><ChoiceMenu showLabel label="Timetable icon" value={icon}
        options={Object.entries(icons).map(([value, option]) => ({ value, label: option.label }))} disabled={disabled} onChange={onIcon} /></View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: colors.row }}>
        <Glyph size={24} color={previewColor} />
      </View>
    </View>
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.ink, fontSize: 14, fontWeight: '600' }}>Timetable color</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {colorOptions.map(option => {
          const selected = option.color.toUpperCase() === color.toUpperCase();
          return <Pressable key={option.label} accessibilityRole="button" accessibilityLabel={option.label}
            accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => onColor(option.color)}
            style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 2, borderColor: selected ? colors.ink : 'transparent' }}>
            <View style={{ width: 25, height: 25, borderRadius: 13, backgroundColor: option.color }} />
          </Pressable>;
        })}
      </View>
      <Disclosure title="Custom color"><Field label="Hex color code" placeholder="e.g. #3B82F6" value={color} maxLength={7} editable={!disabled} autoCapitalize="characters" onChangeText={onColor} /></Disclosure>
    </View>
  </>;
}
