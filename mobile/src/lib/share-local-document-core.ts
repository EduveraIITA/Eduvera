import type { CampusDownloadAdapter } from './api-client';
import { safeDownloadFilename } from './api-policy';

export type LocalDocumentOptions = { mimeType: string; dialogTitle: string };

/** Cancellation or context drift always releases the temporary copy. */
export async function shareLocalDocument(
  text: string, filename: string, adapter: CampusDownloadAdapter, assertCurrent: () => void,
  options: LocalDocumentOptions = { mimeType: 'application/json', dialogTitle: 'Share campus draft' },
) {
  assertCurrent();
  const bytes = new TextEncoder().encode(text);
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error('This file exceeds the local export limit.');
  if (!await adapter.isAvailable()) throw new Error('File sharing is unavailable on this device.');
  assertCurrent();
  let file: Awaited<ReturnType<CampusDownloadAdapter['createTemporaryFile']>> | undefined;
  try {
    file = await adapter.createTemporaryFile(safeDownloadFilename(filename));
    assertCurrent();
    await file.write(bytes);
    assertCurrent();
    await adapter.share(file.uri, options);
  } finally {
    await file?.delete();
  }
}
