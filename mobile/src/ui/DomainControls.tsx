import { createElement, useEffect, useId, useRef, useState, type ComponentRef, type PropsWithChildren, type ReactNode } from 'react';
import { ActionSheetIOS, findNodeHandle, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { InfoIcon } from 'phosphor-react-native/src/icons/Info';
import { CheckIcon } from 'phosphor-react-native/src/icons/Check';
import { CaretDownIcon } from 'phosphor-react-native/src/icons/CaretDown';
import { useTheme } from './theme';
import { Icon } from './Icon';
import { BrandLoadingIcon } from './AssistantMark';
import { SearchField } from './components';
import { DisclosureBody } from './DisclosureBody';
import { MotionModal, useDisclosureMotion } from './Motion';

/** Compact controls keep the same 44-point touch area as the native chrome. */
export function ControlButton({ title, onPress, kind = 'secondary', disabled, busy, alignStart }: { title: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; busy?: boolean; alignStart?: boolean }) {
  const { colors } = useTheme();
  const foreground = kind === 'primary' ? colors.onAction : kind === 'danger' ? colors.danger : colors.link;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) => [styles.control, alignStart ? styles.startControl : null, { backgroundColor: kind === 'primary' ? colors.action : kind === 'danger' ? colors.dangerSoft : 'transparent', opacity: disabled || busy ? .45 : pressed ? .65 : 1 }]}>{busy ? <BrandLoadingIcon size={18} onFilledAction={kind === 'primary'} /> : null}<Text style={[styles.controlText, { color: foreground }]}>{title}</Text></Pressable>;
}

export function LabeledSwitch({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} aria-checked={value} accessibilityState={{ checked: value, disabled }}
    disabled={disabled} onPress={() => onChange(!value)}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', minWidth: 0, gap: 12, minHeight: 44, paddingVertical: 8, opacity: disabled ? .5 : pressed ? .7 : 1 })}>
    <Text style={{ flex: 1, minWidth: 0, flexShrink: 1, color: colors.ink, fontSize: 16, lineHeight: 23 }}>{label}</Text>
    <View pointerEvents="none" style={{ width: 48, flexShrink: 0, height: 28, borderRadius: 14, justifyContent: 'center', padding: 3, alignItems: value ? 'flex-end' : 'flex-start', borderWidth: 1, borderColor: value ? colors.action : colors.border, backgroundColor: value ? colors.action : colors.surfaceSoft }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: value ? colors.onAction : colors.muted }} />
    </View>
  </Pressable>;
}

export interface ControlOption { value: string; label: string; count?: number; accessibilityLabel?: string; searchTerms?: readonly string[] }
export function SegmentedControl({ label, value, options, onChange, disabled, currentLabel, minimumOptionWidth, selectedBackground, selectedTextColor }: { label: string; value: string; options: readonly ControlOption[]; onChange: (value: string) => void; disabled?: boolean; currentLabel?: string; minimumOptionWidth?: number | `${number}%`; selectedBackground?: string; selectedTextColor?: string }) {
  const { colors, dark } = useTheme();
  return <View accessibilityLabel={label} style={[styles.segments, { backgroundColor: colors.row }]}>{options.map(option => {
    const name = option.accessibilityLabel ?? option.label;
    return <Pressable key={option.value} accessibilityRole="button" accessibilityLabel={currentLabel && option.value === value ? `${name}, ${currentLabel}` : name} accessibilityState={{ selected: option.value === value, disabled }} disabled={disabled} onPress={() => onChange(option.value)} style={({ pressed }) => [styles.segment, minimumOptionWidth === undefined ? null : { minWidth: minimumOptionWidth }, { backgroundColor: value === option.value ? selectedBackground ?? (dark ? colors.border : colors.surface) : 'transparent', opacity: disabled ? .45 : pressed ? .65 : 1 }]}><Text style={[styles.controlText, { color: value === option.value ? selectedTextColor ?? colors.link : colors.muted, textAlign: 'center' }]}>{option.label}</Text>{option.count !== undefined ? <Text style={[styles.count, { backgroundColor: colors.surfaceSoft, color: colors.muted }]}>{option.count}</Text> : null}</Pressable>;
  })}</View>;
}

/** Short iOS choices use UIKit's sheet/popover. Long choices stay searchable. */
export function ChoiceMenu({ label, placeholder = label, value, options, onChange, disabled, showLabel = false, variant = 'outlined', wrapSelectedLabel = false }: { label: string; placeholder?: string; value: string; options: readonly ControlOption[]; onChange: (value: string) => void; disabled?: boolean; showLabel?: boolean; variant?: 'outlined' | 'surface'; wrapSelectedLabel?: boolean }) {
  const { colors, dark } = useTheme();
  const inputId = useId();
  const [open, setOpen] = useState(false), [search, setSearch] = useState(''), [page, setPage] = useState(1), [focused, setFocused] = useState(false);
  const anchor = useRef<ComponentRef<typeof View>>(null), mounted = useRef(true), currentOptions = useRef(options), currentChoice = useRef({ disabled, onChange });
  currentOptions.current = options; currentChoice.current = { disabled, onChange };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const selected = options.find(option => option.value === value);
  const choose = (next: string) => { if (mounted.current && !currentChoice.current.disabled && currentOptions.current.some(option => option.value === next)) { setOpen(false); currentChoice.current.onChange(next); } };
  const show = () => {
    setSearch(''); setPage(1);
    if (Platform.OS === 'ios' && options.length <= 8) {
      const node = findNodeHandle(anchor.current);
      ActionSheetIOS.showActionSheetWithOptions({ title: label, options: [...options.map(option => (option.value === value ? '✓ ' : '') + option.label), 'Cancel'], cancelButtonIndex: options.length, tintColor: colors.link, userInterfaceStyle: dark ? 'dark' : 'light', ...(node ? { anchor: node } : {}) }, index => { const option = options[index]; if (option) choose(option.value); });
    } else setOpen(true);
  };
  if (Platform.OS === 'web') {
    // The browser chooser keeps keyboard and screen-reader behavior. Its closed value can wrap in a separate visual label.
    const optionLabel = (option: ControlOption) => option.label + (option.count === undefined ? '' : ` · ${option.count}`);
    const select = createElement('select', { id: inputId, 'aria-label': showLabel ? undefined : label, title: label, disabled, value: selected?.value ?? '',
    onChange: (event: { target: { value: string } }) => choose(event.target.value),
    onFocus: variant === 'surface' ? () => setFocused(true) : undefined,
    onBlur: variant === 'surface' ? () => setFocused(false) : undefined,
    style: { width: showLabel ? '100%' : undefined, maxWidth: '100%', minWidth: 72, minHeight: 42, padding: '8px 20px 8px 15px', appearance: 'auto', boxSizing: 'border-box', border: 'none', borderRadius: 15, backgroundColor: 'transparent', color: colors.ink, fontSize: 16, fontFamily: 'inherit', colorScheme: dark ? 'dark' : 'light', outline: variant === 'surface' && focused ? `2px solid ${colors.link}` : undefined, outlineOffset: variant === 'surface' && focused ? 2 : undefined,
      ...(wrapSelectedLabel ? { position: 'absolute', top: 0, bottom: 0, left: 0, width: 'calc(100% - 12px)', height: '100%', color: 'transparent', appearance: 'none', WebkitAppearance: 'none', MozAppearance: 'none' } : {}),
    } }, [!selected ? createElement('option', { key: 'placeholder', value: '', disabled: true, style: wrapSelectedLabel ? { color: colors.ink } : undefined }, placeholder) : null, ...options.map(option => createElement('option', { key: option.value, value: option.value, style: wrapSelectedLabel ? { color: colors.ink } : undefined }, optionLabel(option)))]);
    const field = <View style={{ position: 'relative', alignSelf: showLabel || wrapSelectedLabel ? 'stretch' : 'flex-start', maxWidth: '100%', paddingRight: 12, backgroundColor: colors.row, borderRadius: 16, borderWidth: 1, borderColor: variant === 'surface' ? 'transparent' : colors.border }}>
      {select}
      {wrapSelectedLabel ? <>{createElement('span', { 'aria-hidden': true, style: { pointerEvents: 'none', position: 'relative', color: colors.ink, opacity: disabled ? .6 : 1, padding: '11px 44px 11px 16px', lineHeight: '22px', fontSize: 16, overflowWrap: 'anywhere' } }, selected ? optionLabel(selected) : placeholder)}<View pointerEvents="none" style={{ position: 'absolute', right: 16, top: 0, bottom: 0, justifyContent: 'center' }}><CaretDownIcon color={colors.muted} size={16}/></View></> : null}
    </View>;
    return showLabel ? <View style={{ gap: 6 }}>{createElement('label', { htmlFor: inputId, style: { color: colors.ink, fontSize: 14, fontWeight: 600 } }, label)}{field}</View> : field;
  }
  const searchText = search.trim().toLocaleLowerCase();
  const filtered = options.filter(option => [option.label, ...(option.searchTerms ?? [])]
    .some(term => term.toLocaleLowerCase().includes(searchText)));
  return <>
    {showLabel ? <Text style={[styles.controlText, { color: colors.ink }]}>{label}</Text> : null}
    <Pressable ref={anchor} accessibilityRole="button" accessibilityLabel={label + ': ' + (selected?.label ?? 'Choose')} accessibilityState={{ disabled, expanded: open }} disabled={disabled} onPress={show} style={({ pressed }) => [styles.control, styles.menu, wrapSelectedLabel && styles.wrappingMenu, { backgroundColor: colors.row, opacity: disabled ? .45 : pressed ? .65 : 1 }]}><Text style={[styles.controlText, wrapSelectedLabel && styles.wrappingMenuLabel, { color: colors.ink }]}>{selected?.label ?? placeholder}</Text><CaretDownIcon color={colors.muted} size={16} /></Pressable>
    <MotionModal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}><SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}><View style={styles.sheetHeader}><Text accessibilityRole="header" aria-level={2} style={[styles.sheetTitle, { color: colors.ink }]}>{label}</Text><ControlButton title="Done" onPress={() => setOpen(false)} /></View><ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={styles.sheetContent}>
      {options.length > 8 ? <SearchField label={'Search ' + label.toLowerCase()} placeholder="Find an option" value={search} onChangeText={text => { setSearch(text); setPage(1); }} /> : null}
      {filtered.slice((page - 1) * 12, page * 12).map(option => <Pressable key={option.value} accessibilityRole="button" accessibilityState={{ selected: value === option.value }} onPress={() => choose(option.value)} style={[styles.option, { backgroundColor: colors.row }]}><Text style={[styles.optionText, { color: colors.ink }]}>{option.label}</Text>{value === option.value ? <CheckIcon size={20} color={colors.link} /> : null}</Pressable>)}
      {!filtered.length ? <Text style={{ color: colors.muted }}>No matching options.</Text> : null}
      {page > 1 || page * 12 < filtered.length ? <View style={styles.pagination}><ControlButton title="Previous" disabled={page === 1} onPress={() => setPage(page - 1)} /><Text style={{ color: colors.muted }}>Page {page}</Text><ControlButton title="Next" disabled={page * 12 >= filtered.length} onPress={() => setPage(page + 1)} /></View> : null}
    </ScrollView></SafeAreaView></SafeAreaProvider></MotionModal>
  </>;
}

export function InfoDisclosure({ title, children }: PropsWithChildren<{ title: string }>) { return <Disclosure title={title} informative>{children}</Disclosure>; }
export function Disclosure({ title, children, defaultOpen = false, informative = false, expanded, onExpandedChange, attentionCount = 0 }: PropsWithChildren<{
  title: string; defaultOpen?: boolean; informative?: boolean; expanded?: boolean; onExpandedChange?(open: boolean): void; attentionCount?: number;
}>) {
  const { colors } = useTheme(), [ownOpen, setOpen] = useState(defaultOpen), animate = useDisclosureMotion();
  const open = expanded ?? ownOpen;
  return <View style={{ gap: open ? 8 : 0 }}><Pressable accessibilityRole="button" accessibilityHint={attentionCount > 0 ? attentionCount + " unread updates" : undefined} aria-expanded={open} accessibilityState={{ expanded: open }} onPress={() => { animate(); if (expanded === undefined) setOpen(!open); onExpandedChange?.(!open); }} style={styles.disclosure}><Text style={[styles.controlText, { color: colors.muted, flexShrink: 1 }]}>{title}</Text>{attentionCount > 0 ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ backgroundColor: colors.danger, width: 9, height: 9, borderRadius: 5 }} /> : null}{informative ? <InfoIcon size={18} color={colors.muted} /> : <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={16} muted /></View>}</Pressable><DisclosureBody open={open}>{children}</DisclosureBody></View>;
}

export function Facts({ items, variant = 'filled' }: { items: readonly { label: string; value: ReactNode }[]; variant?: 'filled' | 'plain' }) {
  const { colors } = useTheme();
  return <View style={[styles.facts, variant === 'plain' ? { paddingHorizontal: 0, borderRadius: 0, backgroundColor: 'transparent' } : { backgroundColor: colors.row }]}>{items.map((item, index) => <View key={item.label + ':' + index} style={[styles.fact, { borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border }]}><Text style={[styles.factLabel, { color: colors.muted }]}>{item.label}</Text>{typeof item.value === 'string' || typeof item.value === 'number' ? <Text style={[styles.factValue, { color: colors.ink }]}>{item.value}</Text> : <View style={{ flex: 1 }}>{item.value}</View>}</View>)}</View>;
}

const styles = StyleSheet.create({
  control: { minHeight: 44, minWidth: 44, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 6, borderRadius: 16 },
  startControl: { justifyContent: 'flex-start', paddingHorizontal: 0 },
  controlText: { fontSize: 14, lineHeight: 20, fontWeight: '600', flexShrink: 1 }, menu: { alignSelf: 'flex-start', paddingHorizontal: 16, gap: 12 },
  wrappingMenu: { alignSelf: 'stretch', justifyContent: 'space-between' }, wrappingMenuLabel: { flex: 1, minWidth: 0 },
  segments: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 4, borderRadius: 16 }, segment: { flexDirection: 'row', flexGrow: 1, flexBasis: 'auto', minWidth: 72, minHeight: 44, alignItems: 'center', justifyContent: 'center', padding: 8, gap: 6, borderRadius: 12 }, count: { minWidth: 24, textAlign: 'center', fontSize: 12, lineHeight: 18, borderRadius: 12, paddingHorizontal: 6 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 20, paddingVertical: 12 }, sheetTitle: { flex: 1, fontSize: 20, lineHeight: 26, fontWeight: '600' }, sheetContent: { padding: 20, paddingBottom: 40, gap: 8 },
  option: { minHeight: 52, borderRadius: 16, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }, optionText: { flex: 1, fontSize: 16, lineHeight: 22 }, pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  disclosure: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8 }, facts: { borderRadius: 20, paddingHorizontal: 16 }, fact: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 16, rowGap: 4, paddingVertical: 12 }, factLabel: { minWidth: 100, flexBasis: '36%', fontSize: 14, lineHeight: 21 }, factValue: { flex: 1, minWidth: 120, fontSize: 15, lineHeight: 22, fontWeight: '500' },
});
