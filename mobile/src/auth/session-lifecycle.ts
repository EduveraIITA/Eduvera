import { isTransientCampusRead } from '../lib/api-client';

export interface SessionOperation { isCurrent(): boolean; assertCurrent(): void }

/** Order Keychain jobs and invalidate delayed authentication work without exposing tokens. */
export function createSessionLifecycle(getOrigin: () => string) {
  let generation = 0;
  let tail: Promise<unknown> = Promise.resolve();
  function capture(): SessionOperation {
    const started = generation, origin = getOrigin();
    const isCurrent = () => started === generation && origin === getOrigin();
    return Object.freeze({ isCurrent, assertCurrent() { if (!isCurrent()) throw new Error('Your sign-in context changed. Please try again.'); } });
  }
  return {
    capture,
    begin() { generation++; return capture(); },
    serialize<T>(job: () => Promise<T>): Promise<T> {
      const result = tail.then(job);
      tail = result.catch(() => {});
      return result;
    },
  };
}

/** Retry a verification read only while the exact account ceremony is still current. */
export async function readCurrentSession<T>(operation: SessionOperation, read: () => Promise<T>): Promise<T> {
  operation.assertCurrent();
  try {
    const response = await read();
    operation.assertCurrent();
    return response;
  } catch (cause) {
    operation.assertCurrent();
    if (!isTransientCampusRead(cause)) throw cause;
    const response = await read();
    operation.assertCurrent();
    return response;
  }
}
