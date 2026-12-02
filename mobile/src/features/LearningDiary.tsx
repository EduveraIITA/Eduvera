import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as DeviceStorage from '../lib/device-storage';
import type { ApiDiaryItem, ParentDiaryResponse } from '../../../packages/contracts/src/wire/features/school/api';
import { useSession } from '../auth/SessionProvider';
import { captureApiContext, getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { learningDiaryCommand, learningDiaryCompletionBasis, learningDiaryRefreshPath, learningDiaryWorkspaceCompletionMatches } from '../lib/learning-diary-policy';
import { learningAuthoringObsolete } from '../lib/learning-authoring-policy';
import { workspaceUiEffectPress, workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import { workspaceUiId } from '../../../packages/contracts/src/workspace-ui-protocol';
import type { WorkspaceUiEffectAction, WorkspaceUiReviewAction } from '../lib/workspace-ui-runtime';
import { Button, Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { ControlButton, Disclosure, SegmentedControl } from '../ui/DomainControls';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { TemporalField } from '../ui/TemporalField';
import { useWorkspaceUiSurface } from '../ui/WorkspaceUiProvider';
import { useTheme } from '../ui/theme';

const qOf = (href: string) => new URLSearchParams(href.split('?')[1] ?? '');
const changeHref = (href: string, changes: Record<string,string>) => { const q = qOf(href); for (const [key,value] of Object.entries(changes)) value ? q.set(key,value) : q.delete(key); return `${href.split('?')[0]}?${q}`; };
const shift = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86_400_000).toISOString().slice(0,10);
const needsAction = (item: ApiDiaryItem) => item.item_type === 'homework' && item.completed === false || item.requires_acknowledgement && !item.acknowledged;

/** The same student-qualified owners serve the learner and the currently linked
 * guardian. Packing checks are private device state, never completion evidence. */
export function LearningPersonalDiary({ href, studentId, self, date, workspaceFeature }: { href: string; studentId: string; self: boolean; date: string; workspaceFeature?: string | undefined }) {
  const { user, schoolId, environment, scopeKey } = useSession(), navigation = useCampusNavigation(href), { colors } = useTheme();
  const q = qOf(href), itemId = q.get('diary_item') ?? q.get('item') ?? q.get('diary_id'), filter = q.get('filter') ?? 'all', page = Math.max(1,Number.parseInt(q.get('page') ?? '1',10) || 1);
  const listPath = self ? `/api/v1/diary/?${new URLSearchParams({ student_id: studentId, date_from: shift(date,-7), date_to: shift(date,7) })}` : `/api/v1/screens/parent/diary/?${new URLSearchParams({ date, student_id: studentId })}`;
  const detailPath = itemId ? `/api/v1/diary/${encodeURIComponent(itemId)}/?student_id=${encodeURIComponent(studentId)}` : null;
  const list = useApi<ParentDiaryResponse | { results: ApiDiaryItem[] }>(listPath), detail = useApi<ApiDiaryItem>(detailPath), selfIdentity = useApi<{ student: { id: string } }>(self ? '/api/v1/screens/student/home/' : null);
  const [note,setNote] = useState(''), [packing,setPacking] = useState<Record<string,boolean>>({}), [packingKey,setPackingKey] = useState<string | null>(null), [localError,setLocalError] = useState(''), [packingBusy,setPackingBusy] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const workspaceWrite = useRef(false), noteDraft = useRef('');
  const changeNote = (value: string) => { noteDraft.current = value; setNote(value); };
  const packingBusyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; },[]);
  const captureOperation = useOperationContext(JSON.stringify([href, studentId, date, itemId]));
  const writer = useNativePendingAction<ApiDiaryItem>({ scope: { actorId: user!.id, schoolId: schoolId!, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'learning', ownerHref: href, refreshPath: detailPath ?? listPath,
    resolveRefreshPath: learningDiaryRefreshPath, obsolete: learningAuthoringObsolete, captureOperation,
    accepted: async (value,assertCurrent) => { if (!itemId || value.id !== itemId) throw new Error('The saved diary item did not match this source.'); assertCurrent(); await list.refetch({ throwOnError: true }); assertCurrent(); const fresh = await detail.refetch({ throwOnError: true }); assertCurrent(); if (fresh.data?.id !== itemId) throw new Error('The current diary item did not match this source.'); changeNote(''); },
  });
  useScreenExitGuard({ blocked: writer.busy, dirty: !!note.trim() && !writer.action, title: 'Leave private diary note?', message: 'Your unsent note will be discarded. Accepted notes stay in the private conversation.' });
  const validList = !list.isError && !!list.data && (self ? !selfIdentity.isError && selfIdentity.data?.student.id === studentId && 'results' in list.data : 'student' in list.data && list.data.student.id === studentId && list.data.date === date);
  const items = validList && list.data ? 'results' in list.data ? list.data.results : list.data.items : [];
  const selected = !detail.isError && detail.data?.id === itemId ? detail.data : null;
  const basis = learningDiaryCompletionBasis(selected);
  const liveWorkspace = environment.mode === 'live' && !environment.unavailable;
  const interactiveCompletion = !!basis && liveWorkspace;
  const acknowledgementRevision = selected?.requires_acknowledgement && selected.acknowledged === false &&
    typeof selected.acknowledgement_source_revision === 'string' && /^[a-f0-9]{64}$/u.test(selected.acknowledgement_source_revision)
      ? selected.acknowledgement_source_revision : undefined;
  const acknowledgementReady = liveWorkspace && !!acknowledgementRevision && !writer.locked && !workspaceBusy && !note.trim();
  const pack = useMemo(() => items.filter(item => /\b(?:bring|pack|notebook|sheet|kit|uniform|material)\b/i.test(item.body)),[list.data]);
  useEffect(() => {
    let active = true; setPackingKey(null); setPacking({});
    void (async () => { const transport = captureApiContext(); const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify([getApiOrigin(),scopeKey,studentId,date]));
      const key = `thatcampus.learning-packing.${digest}`, raw = await DeviceStorage.getItemAsync(key); transport.assertCurrent();
      const stored: unknown = raw ? JSON.parse(raw) : {};
      if (!active) return;
      setPacking(stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.fromEntries(Object.entries(stored).filter((value): value is [string,boolean] => typeof value[1] === 'boolean')) : {}); setPackingKey(key);
    })().catch(cause => { if (active) setLocalError(cause instanceof Error ? cause.message : 'Device preparation checks could not load.'); });
    return () => { active = false; };
  },[scopeKey,studentId,date]);
  const togglePacked = async (id: string, value: boolean) => { if (!packingKey || packingBusyRef.current) return; packingBusyRef.current = true; setPackingBusy(true); try { const transport = captureApiContext(), next = { ...packing,[id]:value }; await DeviceStorage.setItemAsync(packingKey,JSON.stringify(next),{ keychainAccessible: DeviceStorage.WHEN_UNLOCKED_THIS_DEVICE_ONLY }); transport.assertCurrent(); if (alive.current) setPacking(next); } catch (cause) { if (alive.current) setLocalError(cause instanceof Error ? cause.message : 'This device check could not be saved.'); } finally { packingBusyRef.current = false; if (alive.current) setPackingBusy(false); } };
  const action = (item: ApiDiaryItem, kind: 'complete'|'acknowledge'|'note') => {
    if (workspaceWrite.current || writer.locked || item.id !== itemId || kind === 'complete' && typeof item.completed !== 'boolean') return;
    try { void writer.run(learningDiaryCommand(item,studentId,kind,note,Crypto.randomUUID())); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : 'This diary action could not be prepared.'); }
  };
  async function reportCompletion(item: ApiDiaryItem, invocation?: WorkspaceUiEffectAction) {
    if (!invocation) { action(item, 'complete'); return false; }
    const { admission, claim, assertCurrent, recordOwningReceipt, send } = invocation;
    if (admission.kind !== 'homework_completion' || !interactiveCompletion || workspaceWrite.current || writer.isLocked() || noteDraft.current.trim() || item.id !== itemId ||
        !basis || basis.completed !== admission.expectedCompleted || basis.revision !== admission.completionRevision) return false;
    const assertOperation = captureOperation();
    const command = learningDiaryCommand(item, studentId, 'complete', '', '');
    workspaceWrite.current = true;
    try {
      assertOperation(); assertCurrent();
      // The Assistant's server journal owns this admitted command. The manual
      // recovery flow must never gain a second send path for it.
      const pending = send(command.endpoint, { method: command.method, body: JSON.stringify({ ...command.body,
        command: { command_id: admission.commandId }, workspace_admission: claim }) });
      setWorkspaceBusy(true);
      const receipt = await pending;
      if (!learningDiaryWorkspaceCompletionMatches(receipt, item.id, studentId, !basis.completed, admission.commandId)) return false;
      recordOwningReceipt();
      assertOperation(); assertCurrent();
      void list.refetch().catch(() => {});
      const fresh = await detail.refetch({ throwOnError: true });
      assertOperation(); assertCurrent();
      const updated = learningDiaryCompletionBasis(fresh.data);
      return fresh.data?.id === item.id && !!updated && updated.completed !== basis.completed && updated.revision !== basis.revision;
    } finally {
      workspaceWrite.current = false;
      if (alive.current) setWorkspaceBusy(false);
    }
  }
  function acknowledgeUpdate(item: ApiDiaryItem, invocation?: WorkspaceUiReviewAction) {
    if (!invocation) { action(item, 'acknowledge'); return; }
    const { review, claim, signal } = invocation;
    if (review.kind !== 'diary_acknowledgement' || review.itemId !== item.id || review.studentId !== studentId ||
        review.sourceRevision !== acknowledgementRevision || !acknowledgementReady || signal.aborted) return;
    const expiresAt = Date.parse(review.expiresAt);
    const assertOperation = captureOperation();
    const command = learningDiaryCommand(item, studentId, 'acknowledge', '', '');
    const assertReady = () => {
      assertOperation();
      invocation.assertCurrent();
      if (signal.aborted || !alive.current || workspaceWrite.current || writer.isLocked() || noteDraft.current.trim() ||
          !Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new Error('This Diary review is no longer current.');
    };
    return () => new Promise<undefined>((resolve, reject) => {
      assertReady();
      let settled = false;
      const clean = () => { clearTimeout(timer); signal.removeEventListener('abort', stop); };
      const stop = () => { if (!settled) { settled = true; clean(); resolve(undefined); } };
      const dismiss = () => {
        if (settled) return;
        settled = true;
        clean();
        if (signal.aborted) resolve(undefined);
        else void invocation.dismiss().then(() => resolve(undefined), reject);
      };
      const confirm = async () => {
        if (settled) return;
        settled = true;
        clean();
        try {
          assertReady();
          workspaceWrite.current = true;
          const pending = invocation.send(command.endpoint, { method: 'POST', body: JSON.stringify({
            ...command.body, request_id:review.actionId, workspace_review:claim,
          }) });
          setWorkspaceBusy(true);
          const value = await pending;
          if (!value || typeof value !== 'object' || !('id' in value) || !workspaceUiId(value.id)) {
            throw new Error('The acknowledgement could not be confirmed. Check the saved Assistant result.');
          }
          if (!signal.aborted && alive.current) {
            assertOperation();
            void list.refetch().catch(() => {});
            try {
              const fresh = await detail.refetch({ throwOnError: true });
              if (fresh.data?.id !== item.id || !fresh.data.acknowledged) throw new Error();
            } catch {
              if (!signal.aborted && alive.current) setLocalError('Acknowledgement recorded. Refresh Diary to see the current status.');
            }
          }
          resolve(undefined);
        } catch (cause) {
          if (!signal.aborted && alive.current) setLocalError(cause instanceof Error ? cause.message : 'Check the saved Assistant result.');
          reject(cause);
        } finally {
          workspaceWrite.current = false;
          if (alive.current) setWorkspaceBusy(false);
        }
      };
      const timer = setTimeout(dismiss, Math.max(0, expiresAt - Date.now()));
      signal.addEventListener('abort', stop, { once:true });
      Alert.alert('Acknowledge this Diary update?', `Record acknowledgement of “${item.title}” for the selected learner.`, [
        { text:'Cancel', style:'cancel', onPress:dismiss },
        { text:'Acknowledge', onPress:() => void confirm() },
      ], { cancelable:true, onDismiss:dismiss });
    });
  }
  const visible = items.filter(item => filter === 'attention' ? needsAction(item) : filter === 'homework' ? item.item_type === 'homework' : filter === 'updates' ? item.item_type !== 'homework' : true).sort((a,b) => Number(needsAction(b))-Number(needsAction(a)) || b.date.localeCompare(a.date) || b.published_at.localeCompare(a.published_at));
  const pageItems = visible.slice((page - 1) * 15, page * 15);
  const filters = [{ value: 'all', label: 'All' }, { value: 'attention', label: 'Needs attention', count: items.filter(needsAction).length }, { value: 'homework', label: 'Practice' }, { value: 'updates', label: 'Updates' }];
  const dateDestination = (value: string) => changeHref(href, { date: value, page: '' });
  const filterDestination = (value: string) => changeHref(href, { filter: value, page: '' });
  const itemDestination = (value: string) => changeHref(href, { diary_item: value });
  const pageDestination = (value: number) => changeHref(href, { page: String(value) });
  const backDestination = changeHref(href, { diary_item: '', item: '', diary_id: '' });
  const paged = page > 1 || page * 15 < visible.length;
  const diaryItemStatus = (item: ApiDiaryItem) => item.item_type === 'homework' ? item.completed ? 'Reported complete' : 'To do' : item.requires_acknowledgement && !item.acknowledged ? 'Acknowledge' : undefined;
  const detailState = workspaceBusy || detail.isPending || detail.isFetching ? 'loading' : selected ? 'ready' : 'blocked';
  const listState = list.isPending || list.isFetching || self && (selfIdentity.isPending || selfIdentity.isFetching) ? 'loading' : validList ? 'ready' : 'blocked';
  useWorkspaceUiSurface(workspaceFeature ? {
    feature: workspaceFeature, href, title: selected?.title ?? 'Diary & practice', state: itemId ? detailState : listState,
    controls: itemId ? selected ? [
      workspaceUiPress({ id: 'back-to-diary', label: 'Diary & practice', enabled: !writer.busy && !note.trim(),
        onPress: ({ navigate }) => navigate(backDestination), verify: next => next.href === backDestination }),
      workspaceUiSummary({ id: 'diary-detail', kind: 'dialog', label: selected.title, summary: diaryItemStatus(selected) }),
      ...(acknowledgementRevision && liveWorkspace ? [{
        id: 'review-acknowledge-diary', label: 'Review acknowledgement', kind: 'button' as const,
        enabled: acknowledgementReady, sourceKey: JSON.stringify([selected.id,studentId,acknowledgementRevision]),
        stageReview: (invocation: WorkspaceUiReviewAction) => acknowledgeUpdate(selected, invocation) || undefined,
      }] : []),
      ...(interactiveCompletion && basis ? [workspaceUiEffectPress({ id: basis.completed ? 'reopen-homework' : 'complete-homework',
        label: basis.completed ? 'Undo reported completion' : 'Report completed', enabled: !writer.locked && !workspaceBusy && !note.trim(),
        sourceKey: JSON.stringify([selected.id, studentId, basis.completed, basis.revision]),
        onPress: invocation => reportCompletion(selected, invocation),
        verify: next => next.href === href && next.controls.some(control => control.id === 'diary-detail' &&
          control.value === (basis.completed ? 'To do' : 'Reported complete')),
      })] : []),
    ] : [] : [
      workspaceUiInput({ id: 'date', label: 'Learning date', kind: 'date', value: date,
        onChange: (value, { navigate }) => navigate(dateDestination(value)) }),
      workspaceUiInput({ id: 'diary-filter', label: 'Diary filter', kind: 'select', value: filter, choices: filters,
        onChange: (value, { navigate }) => navigate(filterDestination(value)) }),
      ...pageItems.map((item, index) => {
        const destination = itemDestination(item.id);
        return workspaceUiPress({ id: `diary-item-${index + 1}`, kind: 'row', label: item.title,
          summary: [item.date, item.item_type_label, diaryItemStatus(item)].filter(Boolean).join(' · '),
          sourceKey: JSON.stringify([item.id, item.published_at, item.completed]),
          onPress: ({ navigate }) => navigate(destination), verify: next => next.href === destination && next.controls.some(control => control.id === 'diary-detail') });
      }),
      ...(paged ? [
        workspaceUiPress({ id: 'previous-diary-page', label: 'Previous diary page', enabled: page > 1,
          onPress: ({ navigate }) => navigate(pageDestination(page - 1)), verify: next => next.href === pageDestination(page - 1) }),
        workspaceUiPress({ id: 'next-diary-page', label: 'Next diary page', enabled: page * 15 < visible.length,
          onPress: ({ navigate }) => navigate(pageDestination(page + 1)), verify: next => next.href === pageDestination(page + 1) }),
      ] : []),
    ],
  } : undefined);
  return <Page title={selected?.title ?? 'Diary & practice'} subtitle={self ? `${shift(date,-7)} – ${shift(date,7)}` : date} onRefresh={() => { void list.refetch(); if (self) void selfIdentity.refetch(); if (itemId) void detail.refetch(); }} refreshing={list.isRefetching || detail.isRefetching}>
    {writer.error || localError ? <Notice tone="danger" message={writer.error || localError} /> : null}{writer.resumeHref ? <Button title="Open retained learning action" onPress={() => navigation.onNavigate(writer.resumeHref!)} /> : null}{writer.action && !writer.resumeHref ? <><Notice message={writer.action.replayPolicy === 'inspect_only' ? 'This legacy diary action has no exact command receipt. An uncertain result stays retained and can only be inspected.' : 'The original action and command identity are securely retained.'} /><Button title={writer.action.phase === 'accepted' ? 'Refresh saved diary' : writer.action.replayPolicy === 'inspect_only' ? 'Inspect saved state' : 'Retry identical action'} busy={writer.busy} onPress={() => void writer.recover()} /></> : null}
    {itemId ? <><ScreenBack title="Diary & practice" fallbackHref={backDestination} />{detail.isPending ? <Loading /> : !selected ? <Empty title="Diary item unavailable" message={detail.error?.message} onRetry={() => void detail.refetch()} /> : <><Row title={selected.subject?.name ?? selected.item_type_label} detail={`${selected.author_name} · ${new Date(selected.published_at).toLocaleString()}${selected.due_at ? `\nDue ${new Date(selected.due_at).toLocaleString()}` : ''}`} /><Text selectable style={{ color: colors.ink,fontSize:16,lineHeight:24 }}>{selected.body}</Text>{selected.item_type === 'homework' ? <><Notice message={selected.completed === true ? 'Reported complete' : selected.completed === false ? 'Not reported complete' : 'Completion status unavailable. Refresh this record.'} /><Button title={selected.completed ? 'Undo reported completion' : 'Report completed'} kind="secondary" disabled={writer.locked || workspaceBusy || typeof selected.completed !== 'boolean'} onPress={() => void reportCompletion(selected)} /><Notice message="Reported practice is separate from a submitted assignment or a verified learning outcome." /></> : null}{selected.requires_acknowledgement ? <Button title={selected.acknowledged ? 'Acknowledged' : 'Acknowledge this update'} disabled={writer.locked || workspaceBusy || selected.acknowledged} onPress={() => acknowledgeUpdate(selected)} /> : null}<Section title="Private notes"><Notice message="Private to this learner, current guardians and the authorized source author. Latest 100 notes are shown." />{selected.notes.map(entry => <Row key={entry.id} title={entry.author_name} detail={`${entry.body}\n${new Date(entry.created_at).toLocaleString()}`} />)}<Field label="Private note or question" value={note} onChangeText={changeNote} multiline maxLength={2000} editable={!writer.locked} /><Button title="Send note" disabled={writer.locked || workspaceBusy || note.trim().length < 2} busy={writer.busy} onPress={() => action(selected,'note')} /></Section></>}</> : <>
      <TemporalField label="Learning date" mode="date" value={date} onChange={value => navigation.onNavigate(dateDestination(value))} />
      {!self && list.data && 'schedule' in list.data && (list.data.schedule.length || pack.length) ? <Disclosure title="Day plan and preparation">{list.data.schedule.map(slot => <Row key={slot.id} title={slot.display_title} detail={`${slot.starts_at} – ${slot.ends_at}${slot.teacher?.name ? ` · ${slot.teacher.name}` : ''}${slot.room ? ` · ${slot.room}` : ''}`} />)}{pack.length ? <Section title="Preparation checklist"><Notice message="Saved privately on this device. These checks do not report homework completion." />{pack.map(item => <View key={item.id} style={{ flexDirection:'row',alignItems:'center',gap:12 }}><Switch value={packing[item.id] === true} disabled={!packingKey || packingBusy} accessibilityLabel={`Packed: ${item.title}`} onValueChange={value => void togglePacked(item.id,value)} /><Text style={{ flex:1,color:colors.ink,fontSize:16 }}>{item.title}</Text></View>)}</Section> : null}</Disclosure> : null}
      <SegmentedControl label="Diary filter" value={filter} options={filters} onChange={value => navigation.onNavigate(filterDestination(value))} />
      {list.isPending || self && selfIdentity.isPending ? <Loading /> : !validList ? <Empty title="Diary could not load" message={list.error?.message} onRetry={() => void list.refetch()} /> : <Section title="Published diary">{pageItems.map(item => <Row key={item.id} title={item.title} detail={`${item.item_type_label} · ${item.date} · ${item.author_name}`} status={diaryItemStatus(item)} onPress={() => navigation.onNavigate(itemDestination(item.id))} />)}{!visible.length ? <Empty title="No diary updates in this filter" /> : null}</Section>}
      {paged ? <><ControlButton title="Previous diary page" disabled={page <= 1} onPress={() => navigation.onNavigate(pageDestination(page - 1))} /><ControlButton title="Next diary page" disabled={page*15 >= visible.length} onPress={() => navigation.onNavigate(pageDestination(page + 1))} /></> : null}
    </>}
  </Page>;
}
