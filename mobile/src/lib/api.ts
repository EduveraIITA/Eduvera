import { Platform } from 'react-native';
import { fetch as nativeFetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Crypto from 'expo-crypto';
import { createCampusApiClient, type CampusDownloadAdapter } from './api-client';
import { normalizeApiOrigin } from './api-policy';
import { assertNativeAccountEntryServer, trustedNativeOrigin } from '../auth/native-session-restore';

export { ApiError } from './api-client';
const configuredOrigin = normalizeApiOrigin(process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? `http://${Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1'}:8001` : 'https://invalid.invalid'), __DEV__);
const client = createCampusApiClient({
  origin: configuredOrigin,
  development: __DEV__,
  // The bundled Expo transport exposes bounded readable response streams on native.
  fetcher: (url, init) => nativeFetch(url, init),
});
export const getApiOrigin = client.getApiOrigin;
export const getConfiguredApiOrigin = () => configuredOrigin;
export function setApiOrigin(value: string) {
  if (!trustedNativeOrigin(value, configuredOrigin, __DEV__)) throw new Error('This server is unavailable in this installed app.');
  client.setApiOrigin(value);
}
export const setApiCallbacks = client.setApiCallbacks;
export const blockApiRequests = client.blockApiRequests;
export const bindApiSession = client.bindApiSession;
export const captureApiContext = client.captureApiContext;
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  assertNativeAccountEntryServer(getApiOrigin(), path);
  return client.apiFetch<T>(path, init);
}
export const readCampusImage = client.readCampusImage;
export const readGateIdentityImage = client.readGateIdentityImage;
export const revokeCurrentNativeSession = client.revokeCurrentNativeSession;
export const readCurrentSession = <T,>() => apiFetch<T>('/api/v1/auth/native/session/');

/** Private bytes stay in a temporary native file until the share sheet closes. */
export function downloadCampusFile(path: string, filename: string): Promise<void> {
  const adapter: CampusDownloadAdapter = {
    isAvailable: Sharing.isAvailableAsync,
    createTemporaryFile(name) {
      const file = new File(Paths.cache, `thatcampus-${Crypto.randomUUID()}-${name}`);
      try { file.create({ overwrite: false }); }
      catch (cause) { if (file.exists) file.delete(); throw cause; }
      return { uri: file.uri, write: bytes => file.write(bytes), delete: () => { if (file.exists) file.delete(); } };
    },
    share: (uri, options) => Sharing.shareAsync(uri, options),
  };
  return client.downloadCampusFile(path, filename, adapter);
}
