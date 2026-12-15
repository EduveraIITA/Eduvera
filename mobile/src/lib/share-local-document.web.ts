import { createBrowserDownloadAdapter } from './browser-private-download';
import { shareLocalDocument, type LocalDocumentOptions } from './share-local-document-core';

export function shareLocalText(text: string, name: string, assertCurrent: () => void, options?: LocalDocumentOptions) {
  return shareLocalDocument(text, name, createBrowserDownloadAdapter(), assertCurrent, options);
}

export const shareCampusDraft = shareLocalText;
