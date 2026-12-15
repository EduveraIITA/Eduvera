import type { CampusSpace } from '../../../packages/contracts/src/institution';

type RoomExamSetup = Pick<CampusSpace, 'exam_capacity' | 'av_notes'>;

const isCapacity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100000;

export function roomExamSetupError(generalCapacity: string, examSeats: string) {
  if (!examSeats) return '';
  if (!/^\d+$/.test(examSeats) || !isCapacity(Number(examSeats))) return 'Enter a whole exam seating limit between 1 and 100,000.';
  if (generalCapacity && Number(examSeats) > Number(generalCapacity)) return 'Exam seating cannot exceed the general room capacity.';
  return '';
}

export function roomExamSetupBody(
  supported: boolean | undefined, initial: RoomExamSetup, draft: { examSeats: string; avNotes: string },
  capacity: string, current: RoomExamSetup = initial,
): RoomExamSetup {
  const examSeatsChanged = draft.examSeats !== String(initial.exam_capacity ?? '');
  const avNotes = draft.avNotes.trim() || null;
  const avNotesChanged = avNotes !== (initial.av_notes ?? null);
  if (!supported && (examSeatsChanged || avNotesChanged)) throw new Error('Exam seating and AV notes are unavailable on this server. Your entries are still here.');
  const error = roomExamSetupError(capacity, examSeatsChanged ? draft.examSeats : String(current.exam_capacity ?? ''));
  if (error) throw new Error(error);
  if (avNotes && (avNotes.length > 500 || avNotes.includes(String.fromCharCode(0)))) throw new Error('Use up to 500 characters for AV notes.');
  return {
    ...(examSeatsChanged ? { exam_capacity: draft.examSeats ? Number(draft.examSeats) : null } : {}),
    ...(avNotesChanged ? { av_notes: avNotes } : {}),
  };
}

export function validRoomExamSetup(body: Record<string, unknown>) {
  return (!('exam_capacity' in body) || body.exam_capacity === null || isCapacity(body.exam_capacity) &&
    (body.capacity === null || isCapacity(body.capacity) && body.exam_capacity <= body.capacity)) &&
    (!('av_notes' in body) || body.av_notes === null || typeof body.av_notes === 'string' &&
      body.av_notes.length <= 500 && !body.av_notes.includes(String.fromCharCode(0)));
}

export function confirmsRoomExamSetup(row: RoomExamSetup, body: Record<string, unknown>) {
  return (!('exam_capacity' in body) || row.exam_capacity === body.exam_capacity) &&
    (!('av_notes' in body) || row.av_notes === body.av_notes);
}
