import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { DatabaseService } from '../database/database.service.js';
import type { Database } from '../database/types.js';
import type { WorkspaceUiEffectAdmission, WorkspaceUiReviewAdmission } from '../../../packages/contracts/src/workspace-ui-control.js';
import { MAX_WORKSPACE_UI_STEPS, type WorkspaceUiCommand, type WorkspaceUiResult } from './workspace-ui-tools.js';
import { stableHash, type Evidence } from './gateway.js';
import { CAPABILITY_CONTRACT_VERSION } from './capability-contract.js';
import { stopAgentRunBeforeDispatch } from './agent-effect-dispatch.js';
import { WORKSPACE_UI_SESSION_STEP as SESSION, WORKSPACE_UI_SESSION_TTL_MS, workspaceUiSessionKey } from './agent-workspace-ui-revocation.js';
import {
  sameUiCapabilityDefinition, sameUiCapabilityOwner, uiCapabilityCommand, uiCapabilityScope, uiCapabilitySourceOf,
  type UiCapabilityCommand, type UiCapabilityContext, type UiCapabilityDefinition, type UiCapabilitySource, type WorkspaceUiCapabilityReceipt,
} from './workspace-ui-capability-context.js';

export const WORKSPACE_UI_CONTINUATION_STEP = 'assistant_workspace_ui_run';
export const WORKSPACE_UI_CAMPUS_REVIEW_STEP = 'assistant_workspace_campus_review';
export const WORKSPACE_UI_REPORT_RELEASE_REVIEW_STEP = 'assistant_workspace_report_release_review';
export const WORKSPACE_UI_DIARY_REVIEW_STEP = 'assistant_workspace_diary_review';
const CAMPUS_REVIEW_CAPABILITY = 'create_campus_workspace';
const CAMPUS_REVIEW_READ = 'campus_workspace_capacity';
const DIARY_REVIEW_CAPABILITY = 'acknowledge_diary';
const DIARY_REVIEW_READ = 'workspace_family_diary';
const REPORT_REVIEW_CAPABILITY = 'review_report_cards';
const REPORT_REVIEW_READ = 'workspace_report_releases';

type Entry = {
  runId: string;
  command: WorkspaceUiCommand;
  packet?: UiCapabilityCommand;
  destination?: WorkspaceUiProofTarget;
  claimed?: boolean;
  source?: UiCapabilitySource;
  homework?: WorkspaceHomeworkEffect;
  homeworkConsumed?: boolean;
  homeworkReceipt?: WorkspaceHomeworkReceipt;
  campusReview?: WorkspaceCampusReview & { expiresAt: string };
  campusReviewSchoolId?: string;
  diaryReview?: WorkspaceDiaryAcknowledgementReview & { expiresAt: string };
  diaryAcknowledgementId?: string;
  reportReview?: WorkspaceReportReleaseReview & { expiresAt: string };
  reportReviewOutcome?: WorkspaceReportReleaseReviewOutcome;
  receipt?: { hash: string; status: WorkspaceUiResult['status']; capability?: WorkspaceUiCapabilityReceipt['receipt']; domain?: WorkspaceHomeworkReceipt };
  next?: string;
};
export type WorkspaceHomeworkRequest = {
  thread_id: string;
  school_id: string;
  actor_user_id: string;
  student_id: string;
  item_id: string;
  command_id: string;
  completed: boolean;
};
export type WorkspaceHomeworkEffect = {
  request: WorkspaceHomeworkRequest;
  expected: { completed: boolean; completion_revision: string | null };
};
export type WorkspaceHomeworkReceipt = Pick<WorkspaceHomeworkRequest, 'command_id' | 'item_id' | 'student_id' | 'completed'> & { receipt_id: string };
type WorkspaceReviewScope = { thread_id: string; actor_user_id: string; school_id: string; student_id: string | null };
type CampusReviewInput = { request_id: string; name: string };
type CampusReviewCapacity = { count: number; limit: number };
export type WorkspaceCampusReview = {
  scope: WorkspaceReviewScope;
  input: CampusReviewInput;
  basisStepId: string;
  expectedCapacity: CampusReviewCapacity;
};
export type WorkspaceDiaryAcknowledgementScope = WorkspaceReviewScope & { student_id: string };
export type WorkspaceDiaryAcknowledgementInput = { request_id: string; item_id: string };
export type WorkspaceDiaryAcknowledgementBasis = { acknowledgement_source_revision: string };
export type WorkspaceDiaryAcknowledgementProof = { acknowledgement_id: string };
export type WorkspaceDiaryAcknowledgementReview = {
  scope: WorkspaceDiaryAcknowledgementScope;
  input: WorkspaceDiaryAcknowledgementInput;
  basisStepId: string;
  basisHash: string;
  variant: 'self' | 'dependent';
  expected: WorkspaceDiaryAcknowledgementBasis;
};
export type WorkspaceReportReleaseReviewScope = WorkspaceReviewScope & { student_id: null };
export type WorkspaceReportReleaseReviewInput = { request_id:string; batch_id:string; expected_revision:number; note:string };
export type WorkspaceReportReleaseReviewProof = { report_batch_id:string; revision:number; status:'reviewed' };
export type WorkspaceReportReleaseReviewOutcome = WorkspaceReportReleaseReviewProof | { refusal:{status:number;message:string} };
export type WorkspaceReportReleaseReview = {
  scope: WorkspaceReportReleaseReviewScope;
  input: WorkspaceReportReleaseReviewInput;
  basisStepId: string;
  basisHash: string;
};
export type WorkspaceReview = WorkspaceCampusReview | WorkspaceDiaryAcknowledgementReview | WorkspaceReportReleaseReview;
type DiaryReviewEntry = Entry & { diaryReview: NonNullable<Entry['diaryReview']> };
type ReportReviewEntry = Entry & { reportReview: NonNullable<Entry['reportReview']> };
type ReviewEntry = CampusReviewEntry | DiaryReviewEntry | ReportReviewEntry;
function isReportReview(review: WorkspaceReview): review is WorkspaceReportReleaseReview { return 'batch_id' in review.input; }
function isReportReviewEntry(entry: Entry | undefined): entry is ReportReviewEntry { return !!entry?.reportReview; }
function reportReviewInput(review: WorkspaceReportReleaseReview) {
  return { id:review.input.batch_id, body:{expected_revision:review.input.expected_revision,note:review.input.note}, basis_id:review.basisStepId };
}

function isDiaryReview(review: WorkspaceReview): review is WorkspaceDiaryAcknowledgementReview {
  return 'expected' in review;
}
function hasReview(entry: Entry): entry is ReviewEntry { return isCampusReviewEntry(entry) || isDiaryReviewEntry(entry) || isReportReviewEntry(entry); }
function isDiaryReviewEntry(entry: Entry | undefined): entry is DiaryReviewEntry { return !!entry?.diaryReview; }
function publishedDiaryReviewInput(review: WorkspaceDiaryAcknowledgementReview) {
  return { id: review.input.item_id, body: {}, basis_id: review.basisStepId };
}
export type WorkspaceUiProofTarget = { definition: UiCapabilityDefinition; calendarDay: boolean; ownerChange: boolean; compareControl?: string };
export type WorkspaceUiStep = { kind: WorkspaceUiCommand['kind']; feature: string; controlId?: string; status: WorkspaceUiResult['status']; domainEffect?: 'committed' };
type StepReceipts = Pick<UiCapabilityContext, 'policy' | 'active' | 'reviewRequests'>;
type Flow = { head: string; entries: Entry[]; stopped: boolean; stepReceipts?: StepReceipts };
type JournalRow = { id: string; snapshot_hash: string; result: Flow; created_at: Date };
type RunReference = { rootId: string; binding: string };
type WorkspaceUiStop = { head: string; homework?: 'committed' | 'prevented'; review?: 'committed' | 'prevented' };
type HomeworkReconciliation = { rootId: string; runId: string; callId: string; effect: WorkspaceHomeworkEffect };
type CampusReviewEntry = Entry & { campusReview: NonNullable<Entry['campusReview']> };

function isCampusReviewEntry(entry: Entry | undefined): entry is CampusReviewEntry {
  return Boolean(entry?.campusReview);
}

function matchesHomeworkReceipt(entry: Entry, proof: WorkspaceHomeworkReceipt) {
  const request = entry.homework?.request;
  return request && entry.homeworkConsumed && proof.command_id === request.command_id && proof.item_id === request.item_id &&
    proof.student_id === request.student_id && proof.completed === request.completed;
}

function homeworkAnswer(proof: Pick<WorkspaceHomeworkReceipt, 'completed'>) {
  return proof.completed ? 'The app recorded the homework as completed. Open Diary for its current state.'
    : 'The app reopened the homework. Open Diary for its current state.';
}

function expectedCalendarDay(previous: string, controlId: string) {
  const movement = /^(next|previous)-(day|month)$/u.exec(controlId);
  if (!movement) return;
  const date = new Date(previous + 'T00:00:00.000Z');
  const direction = movement[1] === 'next' ? 1 : -1;
  if (movement[2] === 'day') date.setUTCDate(date.getUTCDate() + direction);
  else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + direction);
    const lastDay = new Date(date);
    lastDay.setUTCMonth(date.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  }
  return date.toISOString().split('T')[0];
}

export class WorkspaceUiJournal {
  constructor(private readonly db: DatabaseService) {}

  start(tx: Transaction<Database>, runId: string, binding: string, sessionHash: string, stepReceipts?: StepReceipts) {
    const flow: Flow = { head: runId, entries: [], stopped: false, ...(stepReceipts ? { stepReceipts } : {}) };
    return sql`INSERT INTO agent_tool_steps(id,run_id,capability,kind,input,result,snapshot_hash)
      VALUES(${runId}::uuid,${runId}::uuid,${SESSION},'handoff',${JSON.stringify({session_key:workspaceUiSessionKey(sessionHash)})}::jsonb,
        ${JSON.stringify(flow)}::jsonb,${stableHash(binding)})`.execute(tx);
  }

  async bindingMatches(tx: Transaction<Database>, runId: string, binding?: string) {
    const row = (await sql<{ snapshot_hash: string }>`SELECT snapshot_hash FROM agent_tool_steps WHERE id=${runId}::uuid AND capability=${SESSION}`.execute(tx)).rows[0];
    return row?.snapshot_hash === (binding ? stableHash(binding) : undefined);
  }

  async rootForRun(threadId: string, runId: string) {
    const row = (await sql<{ id: string }>`SELECT root.id FROM agent_tool_steps member
      JOIN agent_runs member_run ON member_run.id=member.run_id
      JOIN agent_tool_steps root
        ON root.id=CASE WHEN member.capability=${SESSION} THEN member.id ELSE (member.input->>'root_id')::uuid END
        AND root.capability=${SESSION}
      JOIN agent_runs root_run ON root_run.id=root.run_id AND root_run.thread_id=member_run.thread_id
      WHERE member_run.id=${runId}::uuid AND member_run.thread_id=${threadId}::uuid
        AND member.capability IN (${SESSION},${WORKSPACE_UI_CONTINUATION_STEP}) LIMIT 1`.execute(this.db)).rows[0];
    return row?.id;
  }

  async pending(runId: string, binding: string) {
    const row = (await sql<JournalRow>`SELECT root.id,root.snapshot_hash,root.result,root.created_at
      FROM agent_tool_steps member JOIN agent_tool_steps root
        ON root.id=CASE WHEN member.capability=${SESSION} THEN member.id ELSE (member.input->>'root_id')::uuid END
      WHERE member.run_id=${runId}::uuid AND member.capability IN (${SESSION},${WORKSPACE_UI_CONTINUATION_STEP}) AND root.capability=${SESSION}`.execute(this.db)).rows[0];
    if (!row || row.snapshot_hash !== stableHash(binding) || this.expired(row) || row.result.stopped || row.result.head !== runId) return;
    const entry = row.result.entries.find(entry => entry.runId === runId && !entry.receipt);
    return entry && { command: entry.command, packet: entry.packet, claimed: entry.claimed === true, review: hasReview(entry), reviewRequests: row.result.stepReceipts?.reviewRequests };
  }

  async entry(reference: RunReference, runId: string, callId: string) {
    const row = await this.read(reference);
    const entry = row.result.entries.find(candidate => candidate.runId === runId && candidate.command.id === callId);
    if (!entry) throw new NotFoundException('That app control could not be found.');
    return { command: entry.command, packet: entry.packet, homework: entry.homework, review: entry.campusReview ?? entry.diaryReview ?? entry.reportReview,
      reviewRequests: row.result.stepReceipts?.reviewRequests,
      settled: Boolean(entry.receipt) || row.result.stopped || this.expired(row), count: row.result.entries.length };
  }

  async issue(reference: RunReference, runId: string, command: WorkspaceUiCommand, evidence: Evidence[], admit: (tx: Transaction<Database>) => Promise<unknown>,
    destination: WorkspaceUiProofTarget, homework?: WorkspaceHomeworkEffect, review?: WorkspaceReview) {
    return this.db.transaction().execute(async tx => {
      await admit(tx);
      const row = await this.lock(tx, reference);
      const flow = row.result;
      if (this.expired(row) || flow.stopped || flow.head !== runId || flow.entries.length >= MAX_WORKSPACE_UI_STEPS || flow.entries.some(entry => entry.runId === runId)) return false;
      if ((homework || review) && (!flow.stepReceipts || homework && review || flow.entries.some(entry => entry.homework || hasReview(entry)))) {
        throw new ConflictException('This Assistant request can perform only one app record change.');
      }
      const diaryReview = review && isDiaryReview(review) ? review : undefined;
      const campusReview = review && !isDiaryReview(review) && !isReportReview(review) ? review : undefined;
      const reportReview = review && isReportReview(review) ? review : undefined;
      if (campusReview && (!flow.stepReceipts?.reviewRequests || command.kind !== 'act' || command.feature !== 'account.campuses' ||
          command.controlId !== 'review-create-campus' || command.value !== undefined ||
          this.exactVerifiedField(flow,'account.campuses','campus-name',command.observationRevision) !== campusReview.input.name)) {
        throw new ConflictException('Prepare the exact campus name in the current app session before asking for approval.');
      }
      if (diaryReview) {
        const previous = flow.entries.at(-1);
        const verified = previous?.receipt?.capability;
        if ((!flow.stepReceipts?.reviewRequests || flow.stepReceipts.reviewRequests === '1') || command.kind !== 'act' || command.controlId !== 'review-acknowledge-diary' ||
            command.value !== undefined || !command.feature.startsWith('messages.diary.') || previous?.command.feature !== command.feature ||
            verified?.status !== 'verified' || verified.after.revision !== command.observationRevision) {
          throw new ConflictException('Open and inspect the exact Diary item before requesting acknowledgement review.');
        }
      }
      if (reportReview && (flow.stepReceipts?.reviewRequests !== '3' || command.kind !== 'act' || command.feature !== 'reports.remarks' ||
          command.controlId !== 'review-report-release' || command.value !== undefined ||
          this.exactVerifiedField(flow,command.feature,'release-review-note',command.observationRevision) !== reportReview.input.note)) {
        throw new ConflictException('Prepare the exact report review note on the current release before requesting approval.');
      }
      const updated = (await sql`UPDATE agent_runs SET status='completed',progress='Waiting for app control',finished_at=now(),evidence=${JSON.stringify(evidence)}::jsonb
        WHERE id=${runId}::uuid AND status='running' RETURNING id`.execute(tx)).rows.length;
      if (!updated) return false;
      const packet = flow.stepReceipts && uiCapabilityCommand(flow.entries.length + 1, command, flow.stepReceipts.policy);
      const expiresAt = new Date(row.created_at.getTime() + WORKSPACE_UI_SESSION_TTL_MS).toISOString();
      flow.entries.push({ runId, command, ...(packet ? { packet, destination } : {}), ...(homework ? { homework } : {}),
        ...(campusReview ? { campusReview: { ...campusReview, expiresAt } } : {}),
        ...(diaryReview ? { diaryReview: { ...diaryReview, expiresAt } } : {}),
        ...(reportReview ? { reportReview: { ...reportReview, expiresAt } } : {}) });
      await this.save(tx, reference.rootId, flow);
      return true;
    });
  }

  async claim(reference: RunReference, runId: string, callId: string, admit: (tx: Transaction<Database>) => Promise<unknown>, source?: UiCapabilitySource) {
    return this.db.transaction().execute(async tx => {
      await admit(tx);
      const row = await this.lock(tx, reference);
      const flow = row.result;
      const entry = flow.entries.find(candidate => candidate.runId === runId && candidate.command.id === callId);
      if (!entry || this.expired(row) || flow.stopped || flow.head !== runId || entry.claimed || entry.receipt) {
        throw new ConflictException('This app step is stopped or already admitted. Check the current screen before retrying.');
      }
      if (Boolean(source) !== Boolean(entry.packet)) throw new ConflictException('This app step must use its original admission protocol.');
      if (source) {
        this.checkSource(flow, entry, source);
        entry.source = source;
        await sql`UPDATE agent_runs SET progress='Checking the app result' WHERE id=${runId}::uuid
          AND status='completed' AND progress='Waiting for app control'`.execute(tx);
      }
      entry.claimed = true;
      await this.save(tx, reference.rootId, flow);
      const homework = entry.homework;
      const campus = entry.campusReview, diary = entry.diaryReview, report = entry.reportReview;
      const review: WorkspaceUiReviewAdmission | undefined = campus ? {
        kind: 'campus_creation', actionId: campus.input.request_id, name: campus.input.name, expiresAt: campus.expiresAt,
      } : diary ? {
        kind: 'diary_acknowledgement', actionId: diary.input.request_id, itemId: diary.input.item_id, studentId: diary.scope.student_id,
        sourceRevision: diary.expected.acknowledgement_source_revision, expiresAt: diary.expiresAt,
      } : report ? {
        kind:'report_release_review',actionId:report.input.request_id,batchId:report.input.batch_id,
        expectedRevision:report.input.expected_revision,note:report.input.note,expiresAt:report.expiresAt,
      } : undefined;
      return { admitted: true as const, ...(homework ? { effect: { kind: 'homework_completion' as const,
        commandId: homework.request.command_id, expectedCompleted: homework.expected.completed, completionRevision: homework.expected.completion_revision,
      } satisfies WorkspaceUiEffectAdmission } : {}), ...(review ? { review } : {}) };
    });
  }

  async campusNameForReview(reference: RunReference, runId: string, observationRevision: string) {
    const row = await this.read(reference);
    const flow = row.result;
    if (this.expired(row) || flow.stopped || flow.head !== runId || !flow.stepReceipts?.reviewRequests) return;
    return this.exactVerifiedField(flow,'account.campuses','campus-name',observationRevision);
  }

  async reportNoteForReview(reference: RunReference, runId: string, observationRevision: string) {
    const row = await this.read(reference);
    const flow = row.result;
    if (this.expired(row) || flow.stopped || flow.head !== runId || flow.stepReceipts?.reviewRequests !== '3') return;
    return this.exactVerifiedField(flow,'reports.remarks','release-review-note',observationRevision);
  }

  private exactVerifiedField(flow: Flow, feature: string, field: string, observationRevision: string) {
    const last = flow.entries.at(-1)?.receipt?.capability;
    if (last?.status !== 'verified' || last.after.revision !== observationRevision) return;
    for (let index = flow.entries.length - 1; index >= 0; index--) {
      const { command, receipt } = flow.entries[index]!;
      const proof = receipt?.capability;
      if (command.feature !== feature || proof?.status !== 'verified' || !sameUiCapabilityOwner(last.after.owner, proof.after.owner)) return;
      if (command.kind === 'inspect') continue;
      if (command.kind !== 'act' || command.controlId !== field || typeof command.value !== 'string') return;
      const value = proof.after.values[field];
      if (value?.kind === 'matches_requested_value' && value.matches) return command.value;
      return;
    }
  }

  async homeworkAdmission(reference: RunReference, runId: string, callId: string, request: WorkspaceHomeworkRequest) {
    const row = await this.read(reference);
    return this.currentHomeworkEntry(row, runId, callId, request).homework.expected;
  }

  async consumeHomeworkAdmission(tx: Transaction<Database>, reference: RunReference, runId: string, callId: string, request: WorkspaceHomeworkRequest) {
    const row = await this.lock(tx, reference);
    const { entry } = this.currentHomeworkEntry(row, runId, callId, request);
    // The thread update at message admission serializes against the owning write.
    const thread = (await sql<{ id: string }>`SELECT id FROM agent_threads WHERE id=${request.thread_id}::uuid
      AND owner_id=${request.actor_user_id}::uuid AND school_id=${request.school_id}::uuid AND student_id=${request.student_id}::uuid
      AND NOT archived FOR UPDATE`.execute(tx)).rows[0];
    const latest = thread && (await sql<{ id: string }>`SELECT id FROM agent_runs WHERE thread_id=${thread.id}::uuid
      ORDER BY created_at DESC,id DESC LIMIT 1`.execute(tx)).rows[0]?.id;
    if (latest !== runId) throw new ConflictException('This homework step belongs to an earlier Assistant request.');
    entry.homeworkConsumed = true;
    await this.save(tx, reference.rootId, row.result);
  }

  private currentHomeworkEntry(row: JournalRow, runId: string, callId: string, request: WorkspaceHomeworkRequest) {
    const entry = row.result.entries.find(candidate => candidate.runId === runId && candidate.command.id === callId);
    if (!entry?.homework || stableHash(entry.homework.request) !== stableHash(request)) throw new NotFoundException('This exact homework action was not admitted.');
    if (!entry.packet || !entry.claimed || !entry.source || entry.homeworkConsumed || entry.receipt || row.result.stopped ||
        row.result.head !== runId || this.expired(row)) {
      throw new ConflictException('This homework step is stopped or has already been sent. Check the saved response before trying again.');
    }
    return { entry, homework: entry.homework };
  }

  async workspaceCampusReviewAdmission(reference: RunReference, runId: string, callId: string, scope: WorkspaceReviewScope, input: CampusReviewInput) {
    const row = await this.read(reference);
    const entry = this.campusReviewEntry(row, runId, callId, scope, input);
    return this.checkCampusApproval(this.db, row, entry);
  }

  async consumeCampusReview(tx: Transaction<Database>, reference: RunReference, runId: string, callId: string,
    scope: WorkspaceReviewScope, input: CampusReviewInput, dispatch: (expectedCapacity: CampusReviewCapacity) => Promise<string>) {
    const row = await this.lock(tx, reference);
    const entry = this.campusReviewEntry(row, runId, callId, scope, input);
    const review = entry.campusReview;
    // Keep the thread, run and exact approval stable through the owning write.
    await this.lockLatestReviewThread(tx, runId, scope);
    const prior = await this.checkCampusApproval(tx, row, entry, true);
    if (prior.schoolId) return prior.schoolId;
    const claimed = (await sql`UPDATE agent_actions SET status='executing',dispatch_claimed_at=clock_timestamp()
      WHERE id=${input.request_id}::uuid AND run_id=${runId}::uuid AND status='pending' AND expires_at>clock_timestamp()
      RETURNING id`.execute(tx)).rows.length;
    if (!claimed) throw new ConflictException('This campus review expired or was dismissed. Review the current draft again.');
    const schoolId = await dispatch(review.expectedCapacity);
    const receipt = { title: 'Create a named campus workspace', message: 'The app confirmed this action.',
      completed_at: new Date().toISOString(), result: { school_id: schoolId }, href: '/more/account/campuses' };
    await sql`UPDATE agent_actions SET status='succeeded',receipt=${JSON.stringify(receipt)}::jsonb,finished_at=now()
      WHERE id=${input.request_id}::uuid AND run_id=${runId}::uuid`.execute(tx);
    await sql`UPDATE agent_runs SET status='completed',progress='Complete',answer='The app created your campus workspace.',finished_at=now()
      WHERE id=${runId}::uuid`.execute(tx);
    entry.campusReviewSchoolId = schoolId;
    await this.save(tx, row.id, row.result);
    return schoolId;
  }

  async workspaceDiaryAcknowledgementReviewAdmission(reference: RunReference, runId: string, callId: string,
    scope: WorkspaceDiaryAcknowledgementScope, input: WorkspaceDiaryAcknowledgementInput): Promise<{ acknowledgement_id?: string }> {
    const row = await this.read(reference);
    const entry = this.diaryReviewEntry(row, runId, callId, scope, input);
    return this.checkDiaryApproval(this.db, row, entry);
  }

  async consumeDiaryAcknowledgementReview(tx: Transaction<Database>, reference: RunReference, runId: string, callId: string,
    scope: WorkspaceDiaryAcknowledgementScope, input: WorkspaceDiaryAcknowledgementInput,
    dispatch: (expected: WorkspaceDiaryAcknowledgementBasis) => Promise<WorkspaceDiaryAcknowledgementProof>): Promise<WorkspaceDiaryAcknowledgementProof> {
    const row = await this.lock(tx, reference);
    const entry = this.diaryReviewEntry(row, runId, callId, scope, input);
    await this.lockLatestReviewThread(tx, runId, scope);
    const prior = await this.checkDiaryApproval(tx, row, entry, true);
    if (prior.acknowledgement_id) return { acknowledgement_id: prior.acknowledgement_id };
    const claimed = (await sql`UPDATE agent_actions SET status='executing',dispatch_claimed_at=clock_timestamp()
      WHERE id=${input.request_id}::uuid AND run_id=${runId}::uuid AND status='pending' AND expires_at>clock_timestamp()
      RETURNING id`.execute(tx)).rows.length;
    if (!claimed) throw new ConflictException('This Diary review expired or was dismissed.');
    const proof = await dispatch(entry.diaryReview.expected);
    const receipt = { title: 'Acknowledge this Diary update', message: 'The app recorded this acknowledgement.',
      completed_at: new Date().toISOString(), result: proof,
      href: `/areas/messages/diary?scope=${entry.diaryReview.variant}&student_id=${scope.student_id}&diary_item=${input.item_id}` };
    await sql`UPDATE agent_actions SET status='succeeded',receipt=${JSON.stringify(receipt)}::jsonb,finished_at=now()
      WHERE id=${input.request_id}::uuid AND run_id=${runId}::uuid`.execute(tx);
    await sql`UPDATE agent_runs SET status='completed',progress='Complete',answer='The app acknowledged the Diary update.',finished_at=now()
      WHERE id=${runId}::uuid`.execute(tx);
    entry.diaryAcknowledgementId = proof.acknowledgement_id;
    await this.save(tx, row.id, row.result);
    return proof;
  }

  private diaryReviewEntry(row: JournalRow, runId: string, callId: string, scope: WorkspaceDiaryAcknowledgementScope, input: WorkspaceDiaryAcknowledgementInput) {
    const entry = row.result.entries.find(candidate => candidate.runId === runId && candidate.command.id === callId);
    if (!isDiaryReviewEntry(entry) || stableHash(entry.diaryReview.scope) !== stableHash(scope) || stableHash(entry.diaryReview.input) !== stableHash(input)) {
      throw new NotFoundException('This exact Diary review was not admitted.');
    }
    return entry;
  }

  private async checkDiaryApproval(db: Kysely<Database>, row: JournalRow, entry: DiaryReviewEntry,
    lock = false): Promise<{ acknowledgement_id?: string }> {
    const review = entry.diaryReview;
    if (!row.result.stepReceipts?.reviewRequests || row.result.stepReceipts.reviewRequests === '1' || !entry.packet || !entry.claimed || !entry.source ||
        entry.receipt?.capability?.status !== 'awaiting_input') throw new ConflictException('This Diary review has not reached confirmation.');
    const action = (await sql<{ status: string; run_status: string; expired: boolean; acknowledgement_id: string | null }>`SELECT
      action.status,run.status AS run_status,action.expires_at<=clock_timestamp() AS expired,
      action.receipt->'result'->>'acknowledgement_id' AS acknowledgement_id
      FROM agent_actions action JOIN agent_runs run ON run.id=action.run_id
      WHERE action.id=${review.input.request_id}::uuid AND action.run_id=${entry.runId}::uuid
      AND run.thread_id=${review.scope.thread_id}::uuid AND action.basis_step_id=${review.basisStepId}::uuid
      AND action.capability=${DIARY_REVIEW_CAPABILITY} AND action.effect_class='consequential' AND action.control_mode='approval'
      AND action.input=${JSON.stringify(publishedDiaryReviewInput(review))}::jsonb
      ${lock ? sql`FOR UPDATE OF action` : sql``}`.execute(db)).rows[0];
    if (entry.diaryAcknowledgementId && action?.status === 'succeeded' && action.acknowledgement_id === entry.diaryAcknowledgementId) {
      return { acknowledgement_id: entry.diaryAcknowledgementId };
    }
    if (!action || action.expired || action.status !== 'pending' || action.run_status !== 'confirmation' ||
        row.result.stopped || row.result.head !== entry.runId || this.expired(row)) {
      throw new ConflictException('This Diary review expired or was dismissed.');
    }
    return {};
  }

  async workspaceReportReleaseReviewAdmission(reference: RunReference, runId: string, callId: string,
    scope: WorkspaceReportReleaseReviewScope, input: WorkspaceReportReleaseReviewInput): Promise<{ outcome?:WorkspaceReportReleaseReviewOutcome }> {
    const row = await this.read(reference);
    return this.checkReportApproval(this.db,row,this.reportReviewEntry(row,runId,callId,scope,input));
  }

  async consumeReportReleaseReview(tx: Transaction<Database>, reference: RunReference, runId: string, callId: string,
    scope: WorkspaceReportReleaseReviewScope, input: WorkspaceReportReleaseReviewInput,
    dispatch: () => Promise<WorkspaceReportReleaseReviewOutcome>): Promise<WorkspaceReportReleaseReviewOutcome> {
    const row = await this.lock(tx,reference), entry = this.reportReviewEntry(row,runId,callId,scope,input);
    await this.lockLatestReviewThread(tx,runId,scope);
    const prior = await this.checkReportApproval(tx,row,entry,true);
    if (prior.outcome) return prior.outcome;
    const claimed = (await sql`UPDATE agent_actions SET status='executing',dispatch_claimed_at=clock_timestamp()
      WHERE id=${input.request_id}::uuid AND run_id=${runId}::uuid AND status='pending' AND expires_at>clock_timestamp()
      RETURNING id`.execute(tx)).rows.length;
    if (!claimed) throw new ConflictException('This report review expired or was dismissed.');
    const outcome = await dispatch();
    if (!('refusal' in outcome) && (outcome.report_batch_id!==input.batch_id || outcome.revision!==input.expected_revision+1 || outcome.status!=='reviewed')) {
      throw new ConflictException('The owning report receipt does not match this review.');
    }
    const committed = !('refusal' in outcome);
    const message = 'refusal' in outcome ? outcome.refusal.message : 'The app reviewed the report release.';
    const receipt = { title:'Review a draft report release',message,completed_at:new Date().toISOString(),
      href:`/areas/reports/remarks?batch=${input.batch_id}`,result:outcome };
    await sql`UPDATE agent_actions SET status=${committed?'succeeded':'failed'},receipt=${JSON.stringify(receipt)}::jsonb,finished_at=now()
      WHERE id=${input.request_id}::uuid AND run_id=${runId}::uuid`.execute(tx);
    await sql`UPDATE agent_runs SET status='completed',progress=${committed?'Complete':'Check result'},answer=${message},finished_at=now()
      WHERE id=${runId}::uuid`.execute(tx);
    entry.reportReviewOutcome = outcome;
    await this.save(tx,row.id,row.result);
    return outcome;
  }

  private reportReviewEntry(row: JournalRow, runId: string, callId: string, scope: WorkspaceReportReleaseReviewScope, input: WorkspaceReportReleaseReviewInput) {
    const entry = row.result.entries.find(candidate=>candidate.runId===runId && candidate.command.id===callId);
    if (!isReportReviewEntry(entry) || stableHash(entry.reportReview.scope)!==stableHash(scope) ||
        stableHash(entry.reportReview.input)!==stableHash(input)) throw new NotFoundException('This exact report review was not admitted.');
    return entry;
  }

  private async checkReportApproval(db: Kysely<Database>, row: JournalRow, entry: ReportReviewEntry, lock = false):
    Promise<{ outcome?:WorkspaceReportReleaseReviewOutcome }> {
    const review=entry.reportReview;
    if (row.result.stepReceipts?.reviewRequests !== '3' || !entry.packet || !entry.claimed || !entry.source ||
        entry.receipt?.capability?.status!=='awaiting_input') throw new ConflictException('This report review has not reached confirmation.');
    const action = (await sql<{status:string;run_status:string;expired:boolean;result:unknown}>`SELECT
      action.status,run.status AS run_status,action.expires_at<=clock_timestamp() AS expired,action.receipt->'result' AS result
      FROM agent_actions action JOIN agent_runs run ON run.id=action.run_id
      WHERE action.id=${review.input.request_id}::uuid AND action.run_id=${entry.runId}::uuid
      AND run.thread_id=${review.scope.thread_id}::uuid AND action.basis_step_id=${review.basisStepId}::uuid
      AND action.capability=${REPORT_REVIEW_CAPABILITY} AND action.effect_class='consequential' AND action.control_mode='approval'
      AND action.input=${JSON.stringify(reportReviewInput(review))}::jsonb
      ${lock?sql`FOR UPDATE OF action`:sql``}`.execute(db)).rows[0];
    const outcome=entry.reportReviewOutcome;
    if (outcome && action?.status===('refusal' in outcome?'failed':'succeeded') && action.result && stableHash(action.result)===stableHash(outcome)) return {outcome};
    if (!action || action.expired || action.status!=='pending' || action.run_status!=='confirmation' || row.result.stopped ||
        row.result.head!==entry.runId || this.expired(row)) throw new ConflictException('This report review expired or was dismissed.');
    return {};
  }

  private campusReviewEntry(row: JournalRow, runId: string, callId: string, scope: WorkspaceReviewScope, input: CampusReviewInput) {
    const entry = row.result.entries.find(candidate => candidate.runId === runId && candidate.command.id === callId);
    if (!isCampusReviewEntry(entry) || stableHash(entry.campusReview.scope) !== stableHash(scope) || stableHash(entry.campusReview.input) !== stableHash(input)) {
      throw new NotFoundException('This exact campus review was not admitted.');
    }
    return entry;
  }

  private async lockLatestReviewThread(tx: Transaction<Database>, runId: string, scope: WorkspaceReviewScope) {
    const thread = (await sql<{ id: string }>`SELECT id FROM agent_threads WHERE id=${scope.thread_id}::uuid
      AND owner_id=${scope.actor_user_id}::uuid AND school_id=${scope.school_id}::uuid
      AND student_id IS NOT DISTINCT FROM ${scope.student_id}::uuid AND NOT archived FOR UPDATE`.execute(tx)).rows[0];
    const latest = thread && (await sql<{ id: string }>`SELECT id FROM agent_runs WHERE thread_id=${thread.id}::uuid
      ORDER BY created_at DESC,id DESC LIMIT 1`.execute(tx)).rows[0]?.id;
    if (latest !== runId) throw new ConflictException('This review belongs to an earlier Assistant request.');
    await sql`SELECT id FROM agent_runs WHERE id=${runId}::uuid FOR UPDATE`.execute(tx);
  }

  private async checkCampusApproval(db: Kysely<Database>, row: JournalRow, entry: CampusReviewEntry,
    lock = false): Promise<{ schoolId?: string }> {
    const review = entry.campusReview;
    if (!entry.packet || !entry.claimed || !entry.source || entry.receipt?.capability?.status !== 'awaiting_input') {
      throw new ConflictException('This campus review has not reached the confirmation step.');
    }
    const action = (await sql<{ status: string; run_status: string; expired: boolean; school_id: string | null }>`SELECT
      action.status,run.status AS run_status,action.expires_at<=clock_timestamp() AS expired,action.receipt->'result'->>'school_id' AS school_id
      FROM agent_actions action JOIN agent_runs run ON run.id=action.run_id
      WHERE action.id=${review.input.request_id}::uuid AND action.run_id=${entry.runId}::uuid
      AND run.thread_id=${review.scope.thread_id}::uuid AND action.basis_step_id=${review.basisStepId}::uuid
      AND action.capability=${CAMPUS_REVIEW_CAPABILITY} AND action.effect_class='consequential' AND action.control_mode='approval'
      AND action.input=${JSON.stringify({ body: { name: review.input.name }, basis_id: review.basisStepId })}::jsonb
      ${lock ? sql`FOR UPDATE OF action` : sql``}`.execute(db)).rows[0];
    if (entry.campusReviewSchoolId && action?.status === 'succeeded' && action.school_id === entry.campusReviewSchoolId) {
      return { schoolId: entry.campusReviewSchoolId };
    }
    if (!action || action.expired || action.status !== 'pending' || action.run_status !== 'confirmation' ||
        row.result.stopped || row.result.head !== entry.runId || this.expired(row)) {
      throw new ConflictException('This campus review expired or was dismissed. Review the current draft again.');
    }
    return {};
  }

  private async stageCampusReview(tx: Transaction<Database>, row: JournalRow, entry: CampusReviewEntry) {
    const review = entry.campusReview;
    await this.lockLatestReviewThread(tx, entry.runId, review.scope);
    const basis = (await sql<{ snapshot_hash: string }>`SELECT snapshot_hash FROM agent_tool_steps
      WHERE id=${review.basisStepId}::uuid AND run_id=${entry.runId}::uuid AND capability=${CAMPUS_REVIEW_READ}
        AND kind='read'`.execute(tx)).rows[0];
    if (basis?.snapshot_hash !== stableHash(review.expectedCapacity)) {
      throw new ConflictException('Campus capacity changed before the review. Start a fresh review.');
    }
    await this.recordReview(tx, row, entry, {
      requestId: review.input.request_id, basisStepId: review.basisStepId, expiresAt: review.expiresAt,
      capability: CAMPUS_REVIEW_CAPABILITY, marker: WORKSPACE_UI_CAMPUS_REVIEW_STEP,
      canonical: { body: { name: review.input.name }, basis_id: review.basisStepId },
      progress: 'Review your campus', answer: 'Review the exact campus name in Your campuses. Nothing has changed yet.',
    });
  }

  private async recordReview(tx: Transaction<Database>, row: JournalRow, entry: Entry, review: {
    requestId: string; basisStepId: string; expiresAt: string; capability: string; marker: string;
    canonical: Record<string, unknown>; progress: string; answer: string;
  }) {
    const staged = (await sql`UPDATE agent_runs SET status='confirmation',progress=${review.progress},answer=${review.answer}
      WHERE id=${entry.runId}::uuid AND status='completed' AND progress='Checking the app result'
      AND ${review.expiresAt}::timestamptz>clock_timestamp() RETURNING id`.execute(tx)).rows.length;
    if (!staged) throw new ConflictException('This app review is no longer available.');
    await sql`INSERT INTO agent_actions(id,run_id,capability,input,basis_step_id,status,contract_version,effect_class,control_mode,expires_at)
      VALUES(${review.requestId}::uuid,${entry.runId}::uuid,${review.capability},${JSON.stringify(review.canonical)}::jsonb,
      ${review.basisStepId}::uuid,'pending',${CAPABILITY_CONTRACT_VERSION},'consequential','approval',${review.expiresAt}::timestamptz)`.execute(tx);
    const marker = { action_id: review.requestId, call_id: entry.command.id, root_id: row.id };
    await sql`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result)
      VALUES(${entry.runId}::uuid,${review.marker},'proposal',${JSON.stringify(marker)}::jsonb,'{}'::jsonb)`.execute(tx);
  }

  private async stageDiaryReview(tx: Transaction<Database>, row: JournalRow, entry: DiaryReviewEntry) {
    const review = entry.diaryReview;
    await this.lockLatestReviewThread(tx, entry.runId, review.scope);
    const basis = (await sql<{ snapshot_hash: string; input: Record<string, unknown> }>`SELECT snapshot_hash,input FROM agent_tool_steps
      WHERE id=${review.basisStepId}::uuid AND run_id=${entry.runId}::uuid AND capability=${DIARY_REVIEW_READ}
        AND kind='read'`.execute(tx)).rows[0];
    if (!basis || basis.snapshot_hash !== review.basisHash || basis.input.diary_item !== review.input.item_id) {
      throw new ConflictException('The exact Diary source must be rechecked before review.');
    }
    await this.recordReview(tx, row, entry, {
      requestId: review.input.request_id, basisStepId: review.basisStepId, expiresAt: review.expiresAt,
      capability: DIARY_REVIEW_CAPABILITY, marker: WORKSPACE_UI_DIARY_REVIEW_STEP, canonical: publishedDiaryReviewInput(review),
      progress: 'Review Diary acknowledgement', answer: 'Review the acknowledgement on this Diary item. Nothing has changed yet.',
    });
  }

  private async stageReportReview(tx: Transaction<Database>, row: JournalRow, entry: ReportReviewEntry) {
    const review=entry.reportReview;
    await this.lockLatestReviewThread(tx,entry.runId,review.scope);
    const basis=(await sql<{ snapshot_hash:string; input:Record<string,unknown> }>`SELECT snapshot_hash,input FROM agent_tool_steps
      WHERE id=${review.basisStepId}::uuid AND run_id=${entry.runId}::uuid AND capability=${REPORT_REVIEW_READ}
      AND kind='read'`.execute(tx)).rows[0];
    if (!basis || basis.snapshot_hash!==review.basisHash || basis.input.id!==review.input.batch_id) {
      throw new ConflictException('The exact report release must be rechecked before review.');
    }
    await this.recordReview(tx,row,entry,{
      requestId:review.input.request_id,basisStepId:review.basisStepId,expiresAt:review.expiresAt,
      capability:REPORT_REVIEW_CAPABILITY,marker:WORKSPACE_UI_REPORT_RELEASE_REVIEW_STEP,canonical:reportReviewInput(review),
      progress:'Review report release',answer:'Confirm the exact report review in Reports & remarks. Nothing has changed yet.',
    });
  }

  async homeworkForReconciliation(threadId: string): Promise<HomeworkReconciliation[]> {
    const rows = (await sql<JournalRow>`SELECT step.id,step.snapshot_hash,step.result,step.created_at
      FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
      WHERE run.thread_id=${threadId}::uuid AND step.capability=${SESSION}
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(step.result->'entries') AS entry
          WHERE entry->>'homeworkConsumed'='true' AND NOT (entry ? 'homeworkReceipt')
            AND (entry->'receipt'->'domain' IS NULL)
            AND (step.result->>'stopped'='true' OR entry ? 'receipt'))
      ORDER BY step.created_at DESC LIMIT 8`.execute(this.db)).rows;
    return rows.flatMap(row => row.result.entries.flatMap(entry =>
      entry.homework && entry.homeworkConsumed && !entry.homeworkReceipt && !entry.receipt?.domain && (row.result.stopped || entry.receipt)
        ? [{ rootId: row.id, runId: entry.runId, callId: entry.command.id, effect: entry.homework }] : []));
  }

  async reconcileHomework(threadId: string, claim: HomeworkReconciliation, proof: WorkspaceHomeworkReceipt) {
    await this.db.transaction().execute(async tx => {
      const row = (await sql<JournalRow>`SELECT step.id,step.snapshot_hash,step.result,step.created_at
        FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
        WHERE step.id=${claim.rootId}::uuid AND run.thread_id=${threadId}::uuid AND step.capability=${SESSION}
        FOR UPDATE OF step`.execute(tx)).rows[0];
      const entry = row?.result.entries.find(item => item.runId === claim.runId && item.command.id === claim.callId);
      if (!row || !entry || entry.homeworkReceipt || entry.receipt?.domain || (!row.result.stopped && !entry.receipt) ||
          !matchesHomeworkReceipt(entry, proof)) return;
      entry.homeworkReceipt = proof;
      await this.save(tx, row.id, row.result);
      await sql`UPDATE agent_runs SET answer=${homeworkAnswer(proof)},progress='Homework change recorded'
        WHERE id=${entry.runId}::uuid AND thread_id=${threadId}::uuid AND status='completed'`.execute(tx);
    });
  }

  async accept(reference: RunReference, runId: string, reported: WorkspaceUiResult, continueRun: boolean, start: (tx: Transaction<Database>, id: string) => Promise<boolean>,
    canContinue: (tx: Transaction<Database>) => Promise<boolean>, options: { partialMessage?: string | undefined; requireClaim?: boolean;
      capability?: WorkspaceUiCapabilityReceipt | undefined; domain?: WorkspaceHomeworkReceipt | undefined } = {}) {
    return this.db.transaction().execute(async tx => {
      const policyCurrent = await canContinue(tx);
      const row = await this.lock(tx, reference);
      const flow = row.result;
      const entry = flow.entries.find(candidate => candidate.runId === runId && candidate.command.id === reported.id);
      if (!entry) throw new NotFoundException('That app control could not be found.');
      const { capability, partialMessage, requireClaim, domain } = options;
      if (Boolean(entry.packet) !== Boolean(capability)) throw new ConflictException('This app result must use its original receipt protocol.');
      if (capability) this.checkReceipt(flow, entry, capability);
      if (requireClaim && !entry.claimed && (reported.status==='applied' || reported.observation)) {
        throw new ConflictException('This app result has no matching step admission.');
      }
      if (domain) {
        if (!matchesHomeworkReceipt(entry, domain)) {
          throw new ConflictException('The homework receipt belongs to another action.');
        }
      } else if (entry.homework && capability?.receipt.status === 'verified') {
        throw new ConflictException('The owning service has no confirmed receipt for this homework step.');
      }
      const hash = stableHash(capability ?? reported);
      if (hasReview(entry) && capability?.receipt.status === 'awaiting_input') {
        if (!entry.claimed || !entry.source || !policyCurrent || flow.stopped || this.expired(row) || flow.head !== runId) {
          throw new ConflictException('This app review stopped before the confirmation step.');
        }
        if (entry.receipt) {
          if (entry.receipt.hash !== hash) throw new ConflictException('A different result was already accepted for this app control.');
          if (isCampusReviewEntry(entry)) {
            const current = await this.checkCampusApproval(tx, row, entry);
            if (current.schoolId) throw new ConflictException('This campus review already finished. Check its saved result.');
          } else if (isDiaryReviewEntry(entry)) {
            const current = await this.checkDiaryApproval(tx, row, entry);
            if (current.acknowledgement_id) throw new ConflictException('This Diary review already finished. Check its saved result.');
          } else if (isReportReviewEntry(entry)) {
            const current = await this.checkReportApproval(tx,row,entry);
            if (current.outcome) throw new ConflictException('This report review already finished. Check its saved result.');
          }
        } else {
          if (isCampusReviewEntry(entry)) await this.stageCampusReview(tx, row, entry);
          else if (isDiaryReviewEntry(entry)) await this.stageDiaryReview(tx, row, entry);
          else if (isReportReviewEntry(entry)) await this.stageReportReview(tx,row,entry);
          entry.receipt = { hash, status: reported.status, capability: capability.receipt };
          await this.save(tx, row.id, flow);
        }
        return { created: false, reviewStaged: true as const };
      }
      if (hasReview(entry) && reported.status === 'applied') {
        throw new ConflictException('This action requires its exact human review in the app.');
      }
      if (entry.receipt) {
        if (entry.receipt.hash !== hash) throw new ConflictException('A different result was already accepted for this app control.');
        return { next: flow.stopped || this.expired(row) || !policyCurrent ? undefined : entry.next, created: false };
      }
      if (flow.head !== runId || this.expired(row) && !capability) return { created: false };
      // Keep typed, bounded proof. The transient control projection is needed
      // only for the original continuation and is never restored as authority.
      entry.receipt = { hash, status: reported.status, ...(capability ? { capability: capability.receipt } : {}), ...(domain ? { domain } : {}) };
      const authoritativeProof = domain ?? entry.homeworkReceipt;
      const domainMessage = authoritativeProof && homeworkAnswer(authoritativeProof);
      if (flow.stopped || this.expired(row)) {
        // Retain the originating client's historical result without reviving it.
        await this.save(tx, reference.rootId, flow);
        if (domainMessage) await sql`UPDATE agent_runs SET answer=${domainMessage}
          WHERE id=${runId}::uuid AND status='completed'`.execute(tx);
        return { created: false };
      }
      if (continueRun && policyCurrent && flow.entries.length <= MAX_WORKSPACE_UI_STEPS && reported.status === 'applied') {
        const next = randomUUID();
        if (await start(tx, next)) {
          await sql`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result)
            VALUES(${next}::uuid,${WORKSPACE_UI_CONTINUATION_STEP},'handoff',${JSON.stringify({ root_id: reference.rootId })}::jsonb,'{}'::jsonb)`.execute(tx);
          entry.next = next;
          flow.head = next;
          await sql`UPDATE agent_runs SET progress='App control reported' WHERE id=${runId}::uuid`.execute(tx);
        }
      }
      const uncertain = capability?.receipt.status === 'uncertain';
      if (!entry.next) await sql`UPDATE agent_runs SET progress=${reported.status === 'stopped' ? 'Stopped' : partialMessage ? 'Date selected' : uncertain ? 'Check the app result' : 'App control reported'},
        answer=${domainMessage ?? (reported.status === 'stopped' ? 'Assistant stopped. Any changes already visible in the app were kept.' : partialMessage ??
          (uncertain ? 'The app step was admitted, but the Assistant could not verify its result. Check the workspace before retrying.'
            : 'The app reported the last step. The Assistant could not continue this request.'))}
        WHERE id=${runId}::uuid AND status='completed'`.execute(tx);
      await this.save(tx, reference.rootId, flow);
      const steps: WorkspaceUiStep[] = flow.entries.flatMap(({ command, receipt }) => receipt ? [{
        kind: command.kind,
        feature: command.feature,
        ...(command.kind === 'act' ? { controlId: command.controlId } : {}),
        status: receipt.status,
        ...(receipt.domain ? { domainEffect: 'committed' as const } : {}),
      }] : []);
      return { next: entry.next, created: Boolean(entry.next), steps };
    });
  }

  private checkSource(flow: Flow, entry: Entry, source: UiCapabilitySource) {
    const packet = entry.packet;
    if (!packet || source.owner.scope !== uiCapabilityScope(packet.policy)) {
      throw new ConflictException('The app control source belongs to another scope.');
    }
    const offset = flow.entries.indexOf(entry);
    const prior = flow.entries[offset - 1]?.receipt?.capability;
    const observed = prior?.status === 'verified' ? prior.after : undefined;
    const previous = observed ?? (offset === 0 ? flow.stepReceipts?.active : undefined);
    if (previous && (!sameUiCapabilityOwner(previous.owner, source.owner) || source.observedAt < previous.observedAt)) {
      throw new ConflictException('The visible app control owner changed.');
    }
    if (entry.command.kind === 'act' && (!observed || stableHash(uiCapabilitySourceOf(observed)) !== stableHash(source)
      || entry.command.observationRevision !== source.revision)) {
      throw new ConflictException('This app control is no longer based on the last verified observation.');
    }
  }

  private checkReceipt(flow: Flow, entry: Entry, delivery: WorkspaceUiCapabilityReceipt) {
    const { receipt } = delivery, packet = entry.packet;
    if (!packet || receipt.runId !== entry.runId || receipt.callId !== entry.command.id || receipt.step !== packet.step
      || receipt.inputHash !== packet.inputHash || !sameUiCapabilityDefinition(receipt.action, packet.action)
      || stableHash(receipt.policy) !== stableHash(packet.policy)) {
      throw new ConflictException('The workspace receipt does not match its original step.');
    }
    this.checkSource(flow, entry, receipt.source);
    if (receipt.execution !== 'not_started' && !entry.source || entry.source && stableHash(entry.source) !== stableHash(receipt.source)) {
      throw new ConflictException('The workspace receipt does not match its admitted source.');
    }
    const after = 'after' in receipt ? receipt.after : undefined;
    const destination = after?.owner ?? receipt.destination;
    const target = entry.destination;
    if (destination && (!target || !sameUiCapabilityDefinition(destination.definition, target.definition))) {
      throw new ConflictException('The workspace receipt belongs to another destination.');
    }
    if (destination && !target?.ownerChange && !sameUiCapabilityOwner(receipt.source.owner, destination)) {
      throw new ConflictException('The visible app control owner changed.');
    }
    if (after && Object.entries(after.values).some(([key, value]) => key === 'date'
      ? !target?.calendarDay || value.kind !== 'calendar_day'
      : key !== target?.compareControl || value.kind !== 'matches_requested_value' || !value.matches)) {
      throw new ConflictException('The app result includes a value outside the allowed observation.');
    }
    if (after && entry.command.kind === 'act' && entry.command.controlId === 'date' && target?.calendarDay
      && (after.values.date?.kind !== 'calendar_day' || after.values.date.date !== entry.command.value)) {
      throw new ConflictException('The app result does not match the selected date.');
    }
    if (receipt.status === 'verified' && entry.command.kind === 'open' && delivery.workspace?.href !== entry.command.href) {
      throw new ConflictException('The workspace receipt belongs to another destination.');
    }
    if (after && entry.command.kind === 'act' && target?.calendarDay) {
      const previous = flow.entries[flow.entries.indexOf(entry) - 1]?.receipt?.capability;
      const previousDay = previous?.status === 'verified' ? previous.after.values.date : undefined;
      const expected = previousDay?.kind === 'calendar_day' ? expectedCalendarDay(previousDay.date, entry.command.controlId) : undefined;
      if (expected && (after.values.date?.kind !== 'calendar_day' || after.values.date.date !== expected)) {
        throw new ConflictException('The app result does not match the selected date.');
      }
    }
  }

  async revokeThread(tx: Transaction<Database>, threadId: string) {
    const roots = (await sql<{ head: string }>`WITH locked AS (
      SELECT step.id FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
      WHERE run.thread_id=${threadId}::uuid AND step.capability=${SESSION}
        AND step.result->>'stopped'='false'
        AND step.created_at>clock_timestamp()-(
          ${WORKSPACE_UI_SESSION_TTL_MS} * interval '1 millisecond')
      ORDER BY step.id FOR UPDATE OF step
    ) UPDATE agent_tool_steps step SET result=jsonb_set(step.result,'{stopped}','true'::jsonb)
      FROM locked WHERE step.id=locked.id RETURNING step.result->>'head' AS head`.execute(tx)).rows;
    for (const { head } of roots) {
      await sql`UPDATE agent_runs SET progress='Stopped',answer='Stopped after the Assistant mode changed.'
        WHERE id=${head}::uuid AND status='completed' AND progress IN ('Waiting for app control','Checking the app result')`.execute(tx);
    }
  }

  async expireThread(tx: Transaction<Database>, threadId: string) {
    const roots = (await sql<{ head: string; claimed: boolean }>`WITH expired AS (
      SELECT step.id,step.result->>'head' AS head,EXISTS (
        SELECT 1 FROM jsonb_array_elements(step.result->'entries') entry
        WHERE entry->>'runId'=step.result->>'head' AND entry->>'claimed'='true'
      ) AS claimed
      FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
      WHERE run.thread_id=${threadId}::uuid AND step.capability=${SESSION} AND step.result ? 'stepReceipts'
        AND step.result->>'stopped'='false'
        AND step.created_at<=clock_timestamp()-(
          ${WORKSPACE_UI_SESSION_TTL_MS} * interval '1 millisecond')
      ORDER BY step.id FOR UPDATE OF step
    ) UPDATE agent_tool_steps step SET result=jsonb_set(step.result,'{stopped}','true'::jsonb)
      FROM expired WHERE step.id=expired.id RETURNING expired.head,expired.claimed`.execute(tx)).rows;
    for (const { head, claimed } of roots) {
      await sql`UPDATE agent_runs SET progress=${claimed ? 'Check the app result' : 'Expired'},
        answer=${claimed ? 'The app step was admitted before the request expired. Open the workspace to verify the result before trying again.'
          : 'The app step expired before dispatch and did not run.'}
        WHERE id=${head}::uuid AND status='completed' AND progress IN ('Waiting for app control','Checking the app result')`.execute(tx);
    }
  }

  async stop(reference: RunReference): Promise<WorkspaceUiStop> {
    return this.db.transaction().execute(async tx => {
      const row = await this.lock(tx, reference);
      const flow = row.result;
      const effect = flow.entries.find(entry => entry.homework);
      const homework = effect?.homeworkConsumed ? 'committed' : effect ? 'prevented' : undefined;
      const reviewEntry = flow.entries.find(hasReview);
      const committedReport = reviewEntry?.reportReviewOutcome && !('refusal' in reviewEntry.reportReviewOutcome);
      const review = reviewEntry?.campusReviewSchoolId || reviewEntry?.diaryAcknowledgementId || committedReport ? 'committed' : reviewEntry ? 'prevented' : undefined;
      if (!flow.stopped) {
        flow.stopped = true;
        await this.save(tx, reference.rootId, flow);
        await sql`UPDATE agent_runs SET progress='Stopped',answer='Assistant stopped. Any changes already visible in the app were kept.'
          WHERE id=${flow.head}::uuid AND status='completed' AND progress IN ('Waiting for app control','Checking the app result')`.execute(tx);
      }
      if (effect?.homework) {
        const committed = homework === 'committed';
        await sql`UPDATE agent_runs SET progress=${committed ? 'Homework change recorded' : 'Stopped before dispatch'},
          answer=${committed ? homeworkAnswer(effect.homework.request) : 'The Assistant stopped before the app applied the homework change.'}
          WHERE id=${effect.runId}::uuid AND status='completed'
            AND progress IN ('Waiting for app control','Checking the app result','Stopped')`.execute(tx);
      }
      if (reviewEntry && review === 'prevented') {
        const scope = reviewEntry.campusReview?.scope ?? reviewEntry.diaryReview?.scope ?? reviewEntry.reportReview!.scope;
        await stopAgentRunBeforeDispatch(tx, scope.thread_id, reviewEntry.runId,
          reviewEntry.campusReview ? 'The Assistant stopped before the app created the campus.' : reviewEntry.diaryReview
            ? 'The Assistant stopped before acknowledging the Diary item.' : 'The Assistant stopped before the app reviewed the report release.',
          reviewEntry.campusReview ? 'Campus review dismissed. Nothing was changed.' : reviewEntry.diaryReview
            ? 'Diary review dismissed. Nothing was changed.' : 'Report review dismissed. Nothing was changed.');
      }
      return { head: flow.head, ...(homework ? { homework } : {}), ...(review ? { review } : {}) };
    });
  }

  private async read(reference: RunReference) {
    const row = (await sql<JournalRow>`SELECT id,snapshot_hash,result,created_at FROM agent_tool_steps
      WHERE id=${reference.rootId}::uuid AND capability=${SESSION}`.execute(this.db)).rows[0];
    if (!row || row.snapshot_hash !== stableHash(reference.binding)) throw new NotFoundException('This app control session could not be found.');
    return row;
  }

  private async lock(tx: Transaction<Database>, reference: RunReference) {
    const row = (await sql<JournalRow>`SELECT id,snapshot_hash,result,created_at FROM agent_tool_steps
      WHERE id=${reference.rootId}::uuid AND capability=${SESSION} FOR UPDATE`.execute(tx)).rows[0];
    if (!row || row.snapshot_hash !== stableHash(reference.binding)) throw new NotFoundException('This app control session could not be found.');
    return row;
  }

  private expired(row: JournalRow) { return Date.now() - row.created_at.getTime() >= WORKSPACE_UI_SESSION_TTL_MS; }

  private save(tx: Transaction<Database>, id: string, flow: Flow) {
    return sql`UPDATE agent_tool_steps SET result=${JSON.stringify(flow)}::jsonb WHERE id=${id}::uuid`.execute(tx);
  }
}
