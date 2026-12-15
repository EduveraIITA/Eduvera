export const retainedSetupWriteHeader = 'x-thatcampus-retained-action';

export function parseRetainedWriteDisposition(value: unknown, id: string): 'committed' | 'discarded' {
  const result = value as { id?: unknown; status?: unknown } | null;
  if (result?.id !== id || (result.status !== 'committed' && result.status !== 'discarded')) {
    throw new Error('The server did not confirm the exact retained request. Try checking it again.');
  }
  return result.status;
}
