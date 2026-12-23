import * as SecureStore from "expo-secure-store";
import { conversationVault } from "./conversationStoreRules";
export type {
  Draft,
  Queued,
  ConversationState,
} from "./conversationStoreRules";

const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const vault = conversationVault({
  get: (key) => SecureStore.getItemAsync(key, options),
  put: (key, value) => SecureStore.setItemAsync(key, value, options),
  remove: (key) => SecureStore.deleteItemAsync(key, options),
});
// No AsyncStorage, localStorage, or plaintext fallback. Unsupported storage
// rejects so the caller can retain the unsaved draft and report the failure.
export const readConversation = vault.read;
export const saveConversation = vault.save;
export const clearConversation = vault.clear;

// Stop pending writers synchronously before erasing a revoked thread.
const listeners = new Map<string, () => void>();
export function onConversationRevoked(scope: string, stop: () => void) {
  listeners.set(scope, stop);
  return () => {
    if (listeners.get(scope) === stop) listeners.delete(scope);
  };
}
export function revokeConversation(scope: string) {
  listeners.get(scope)?.();
  void clearConversation(scope).catch(() => {});
}
