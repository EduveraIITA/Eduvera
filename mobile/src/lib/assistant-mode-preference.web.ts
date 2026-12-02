// Non-secret browser preference only. The server still confirms every execution policy.
const key = 'thatcampus.assistant-read-only';
export const loadAssistantMode = async () => globalThis.localStorage.getItem(key);
export const saveAssistantMode = async (mode: 'chat' | 'read_only') => { globalThis.localStorage.setItem(key, mode); };
