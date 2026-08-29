import { log } from '../shared/logger.js';

const STORAGE_KEY = 'deviceAccessReady';

/**
 * UX optimization only — browser permission / label enumeration remains source of truth.
 * Never treat this flag as proof that Chrome still has microphone permission.
 */
export async function loadDeviceAccessReady(): Promise<boolean> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return Boolean(result[STORAGE_KEY]);
}

export async function setDeviceAccessReady(ready: boolean): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: ready });
  log.info('deviceAccessReady set to', ready);
}

export async function clearDeviceAccessReady(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEY);
  log.info('deviceAccessReady cleared');
}
