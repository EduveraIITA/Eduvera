import { File, Paths } from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import * as Sharing from 'expo-sharing';
import { shareLocalDocument, type LocalDocumentOptions } from './share-local-document-core';

export function shareLocalText(text: string, name: string, assertCurrent: () => void, options?: LocalDocumentOptions) {
  return shareLocalDocument(text, name, {
    isAvailable: Sharing.isAvailableAsync,
    createTemporaryFile(filename) {
      const file = new File(Paths.cache, `thatcampus-${Crypto.randomUUID()}-${filename}`);
      try { file.create({ overwrite: false }); }
      catch (error) { if (file.exists) file.delete(); throw error; }
      return { uri: file.uri, write: async bytes => file.write(bytes), delete: () => { if (file.exists) file.delete(); } };
    },
    share: (uri, shareOptions) => Sharing.shareAsync(uri, shareOptions),
  }, assertCurrent, options);
}

export const shareCampusDraft = shareLocalText;
