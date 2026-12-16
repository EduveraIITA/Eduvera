import { createElement, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { academicStatusLabels, type AcademicAttendanceStatus, type AcademicAttendanceStudent } from '../lib/academic-attendance';
import { personInitials } from '../lib/workspace-labels';
import { AttendanceParticipantRow, type AttendanceStatusOption } from '../ui/AttendanceParticipantRow';
import { useDisclosureMotion, useReducedMotion } from '../ui/Motion';
import { DisclosureBody } from '../ui/DisclosureBody';
import { useTheme } from '../ui/theme';

type ExitingRow = { id: string; height: number; before: string[]; index: number };

// Leave only geometry behind: a disappearing learner's controls and private
// contents never remain in the animated placeholder.
function ExitSpacer({ height, onFinished }: { height: number; onFinished(): void }) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setCollapsed(true)); });
    const timeout = setTimeout(onFinished, 300);
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); clearTimeout(timeout); };
  }, []);
  return createElement('div', { 'aria-hidden': true, 'data-attendance-exit': true,
    style: { height: collapsed ? 0 : height, overflow: 'hidden', pointerEvents: 'none', transition: 'height 180ms ease-out' } });
}

function SyntheticPortrait({ uri, fallback, tint }: { uri: string; fallback: ReactNode; tint?: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? <>{fallback}</> : <View accessible={false} style={styles.portrait}>
    <Image source={{ uri }} accessible={false} style={styles.portrait} onError={() => setFailed(true)} />
    {tint ? <View pointerEvents="none" style={[styles.portraitTint, { backgroundColor: `${tint}18` }]} /> : null}
  </View>;
}

/** Presentation of one already filtered and paged academic roster. Marks stay with the register owner. */
export function AcademicAttendanceRoster({ rows, options, editable, readOnly, focusedStudentId, paged, syntheticPortraits, onChange }: {
  rows: readonly AcademicAttendanceStudent[];
  options: readonly AttendanceStatusOption<AcademicAttendanceStatus>[];
  editable: boolean;
  readOnly: boolean;
  focusedStudentId?: string;
  paged: boolean;
  syntheticPortraits?: Readonly<Record<string, string>> | null;
  onChange(id: string, change: { status?: AcademicAttendanceStatus | null; remarks?: string }): void;
}) {
  const { colors } = useTheme();
  const animate = useDisclosureMotion();
  const reducedMotion = useReducedMotion();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string; name: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const avatars = useRef(new Map<string, ComponentRef<typeof View>>());
  const rowElements = useRef(new Map<string, HTMLDivElement>());
  const transitionActive = useRef(false);
  const [exits, setExits] = useState<ExitingRow[]>([]);
  const marked = rows.filter(row => row.status !== null);
  const unmarked = rows.filter(row => row.status === null);
  const expanded = marked.find(row => row.id === expandedId);
  useEffect(() => {
    if (!exits.length) return;
    // Also release the interaction fence if the owner rejects the mark and no
    // spacer mounts, or if the row changes while the transition is pending.
    const timer = setTimeout(() => { transitionActive.current = false; setExits([]); }, 320);
    return () => clearTimeout(timer);
  }, [exits]);
  const nameCounts = new Map<string, number>();
  const identityCounts = new Map<string, number>();
  const identities = new Map<string, { position: number; roll: string; admission: string; primary: string; nameKey: string }>();
  rows.forEach((row, index) => {
    const nameKey = row.name.trim().toLocaleLowerCase();
    const roll = row.rollNumber?.trim() || '', admission = row.admissionNumber?.trim() || '';
    const primary = roll ? `Roll ${roll}` : admission || `No. ${index + 1}`;
    identities.set(row.id, { position: index + 1, roll, admission, primary, nameKey });
    nameCounts.set(nameKey, (nameCounts.get(nameKey) || 0) + 1);
    const key = JSON.stringify([nameKey, primary]);
    identityCounts.set(key, (identityCounts.get(key) || 0) + 1);
  });

  const beginExit = (id: string) => {
    if (Platform.OS !== 'web' || reducedMotion) return;
    const height = rowElements.current.get(id)?.getBoundingClientRect().height || 0;
    if (!Number.isFinite(height) || height <= 0) return;
    const index = unmarked.findIndex(row => row.id === id);
    if (index < 0) return;
    transitionActive.current = true;
    setExits([{ id, height, index, before: unmarked.slice(index + 1).map(row => row.id) }]);
  };
  const finishExit = (id: string) => {
    transitionActive.current = false;
    setExits(current => current.filter(exit => exit.id !== id));
  };

  useEffect(() => {
    if (expandedId && !marked.some(row => row.id === expandedId)) setExpandedId(null);
  }, [rows, expandedId]);
  useEffect(() => {
    if (!focusTarget) return;
    const target = avatars.current.get(focusTarget.id);
    if (target) {
      if (Platform.OS === 'web') (target as unknown as { focus?: () => void }).focus?.();
      else {
        const node = findNodeHandle(target);
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
      }
      setAnnouncement('');
    } else {
      const message = rows.some(row => row.id === focusTarget.id)
        ? `Review ${focusTarget.name}'s current attendance.`
        : `${focusTarget.name} is not shown in the current list. Check the current filter.`;
      setAnnouncement(message);
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(message);
    }
    setFocusTarget(null);
  }, [rows, focusTarget]);

  const renderRow = (row: AcademicAttendanceStudent) => <AttendanceParticipantRow key={row.id}
    participant={{ id: row.id, name: row.name, identifier: row.admissionNumber, rollNumber: row.rollNumber || null }}
    avatar={syntheticPortraits?.[row.id] ? <SyntheticPortrait key={syntheticPortraits[row.id]} uri={syntheticPortraits[row.id]!} fallback={<Text>{personInitials(row.name)}</Text>} /> : undefined}
    status={row.status} remarks={row.remarks} disabled={!editable} readOnly={readOnly}
    context={focusedStudentId?.toLowerCase() === row.id.toLowerCase() ? 'Selected learner' : undefined}
    statusOptions={options} noteMaxLength={500} onChange={change => {
      if (!editable || readOnly || (row.status === null && transitionActive.current)) return;
      if (row.status === null && change.status != null) { beginExit(row.id); animate(); }
      onChange(row.id, change);
      // Keep the newest marked learner open for an optional note. Marking a
      // different learner changes the expanded row without changing its notes.
      if (row.status === null && change.status != null) {
        setExpandedId(row.id);
        setFocusTarget({ id: row.id, name: row.name });
      }
    }} />;

  return <View style={styles.roster}>
    {Platform.OS === 'web' ? <Text accessibilityLiveRegion="polite" style={styles.announcement}>{announcement}</Text> : null}
    {marked.length ? <View style={styles.group}>
      <View accessibilityLabel={paged ? 'Marked learners on this page' : 'Marked learners'} style={styles.grid}>{marked.map(row => {
        const status = row.status!, label = academicStatusLabels[status];
        const { position, roll, admission, primary: primaryIdentity, nameKey } = identities.get(row.id)!;
        const duplicateName = (nameCounts.get(nameKey) || 0) > 1;
        const sameVisibleIdentity = (identityCounts.get(JSON.stringify([nameKey, primaryIdentity])) || 0) > 1;
        const visibleIdentity = sameVisibleIdentity ? `${primaryIdentity}${admission && admission !== primaryIdentity ? ` · ${admission}` : ''} · No. ${position}` : primaryIdentity;
        const identity = [roll ? `Roll ${roll}` : '', admission, duplicateName ? `No. ${position} on this page` : ''].filter(Boolean).join(' · ');
        const focused = focusedStudentId?.toLowerCase() === row.id.toLowerCase();
        const tone = status === 'present' || status === 'excused'
          ? { ink: colors.positive, fill: colors.positiveSoft }
          : status === 'absent' ? { ink: colors.danger, fill: colors.dangerSoft }
            : { ink: colors.warning, fill: colors.warningSoft };
        return <View key={row.id} style={styles.tile}>
        <Pressable ref={node => { if (node) avatars.current.set(row.id, node); else avatars.current.delete(row.id); }}
          accessibilityRole="button" accessibilityLabel={[row.name, identity, label, focused ? 'Selected learner' : '', row.remarks ? 'Has a note' : ''].filter(Boolean).join(', ')}
          accessibilityHint={expandedId === row.id ? 'Close attendance details' : readOnly || !editable ? 'View attendance details' : 'Open attendance details'}
          accessibilityState={{ expanded: expandedId === row.id }} onPress={() => { animate(); setExpandedId(current => current === row.id ? null : row.id); }}
          style={({ pressed }) => [styles.tileContent, { opacity: pressed ? .7 : 1 }]}>
          <View accessible={false} style={[styles.avatarFrame, { borderColor: expandedId === row.id ? colors.link : 'transparent' }]}>
            <View style={[styles.avatar, { backgroundColor: tone.fill, borderColor: tone.ink }]}>
              {syntheticPortraits?.[row.id] ? <SyntheticPortrait key={syntheticPortraits[row.id]} uri={syntheticPortraits[row.id]!} tint={tone.ink} fallback={<Text style={[styles.initials, { color: tone.ink }]}>{personInitials(row.name)}</Text>} /> : <Text style={[styles.initials, { color: tone.ink }]}>{personInitials(row.name)}</Text>}
            </View>
          </View>
          <Text numberOfLines={3} style={[styles.name, { color: colors.ink }]}>{row.name}</Text>
          <Text numberOfLines={2} style={[styles.status, { color: colors.muted }]}>{visibleIdentity}</Text>
          {focused ? <Text style={[styles.status, { color: colors.link }]}>Selected</Text> : null}
        </Pressable></View>;
      })}</View>
      <DisclosureBody open={!!expanded}>{expanded ? renderRow(expanded) : null}</DisclosureBody>
    </View> : null}
    {unmarked.length || exits.length ? <View style={styles.group} pointerEvents={exits.length ? 'none' : 'auto'}>
      {(() => {
        const entries: Array<{ row?: AcademicAttendanceStudent; exit?: ExitingRow }> = unmarked.map(row => ({ row }));
        for (const exit of exits) {
          // If the owner rejected the mark, keep the real control visible.
          if (unmarked.some(row => row.id === exit.id)) continue;
          const next = entries.findIndex(entry => entry.row && exit.before.includes(entry.row.id));
          entries.splice(next >= 0 ? next : Math.min(exit.index, entries.length), 0, { exit });
        }
        return entries.map(entry => entry.exit
          ? <ExitSpacer key={`exit-${entry.exit.id}`} height={entry.exit.height} onFinished={() => finishExit(entry.exit!.id)} />
          : Platform.OS === 'web'
            ? createElement('div', { key: entry.row!.id, ref: (node: HTMLDivElement | null) => { if (node) rowElements.current.set(entry.row!.id, node); else rowElements.current.delete(entry.row!.id); } }, renderRow(entry.row!))
            : renderRow(entry.row!));
      })()}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  roster: { gap: 12 }, group: { gap: 8 },
  announcement: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '23%', minWidth: 64 },
  tileContent: { width: '100%', minHeight: 96, alignItems: 'center', gap: 4, paddingVertical: 4 },
  avatarFrame: { width: 56, height: 56, borderRadius: 28, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  portrait: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden' },
  portraitTint: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 22 },
  initials: { fontSize: 15, fontWeight: '700' },
  name: { fontSize: 13, lineHeight: 18, fontWeight: '600', textAlign: 'center' },
  status: { fontSize: 12, lineHeight: 17, textAlign: 'center' },
});
