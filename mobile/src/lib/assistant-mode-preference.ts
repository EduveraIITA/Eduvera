import * as SecureStore from './device-storage';

const key = 'thatcampus.assistant-read-only';
export const loadAssistantMode = () => SecureStore.getItemAsync(key);
export const saveAssistantMode = (mode: 'chat' | 'read_only') =>
  SecureStore.setItemAsync(key, mode, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
