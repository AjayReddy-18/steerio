import type { RoutingPreferences } from '../types/index.js';
import { log } from '../shared/logger.js';

const STORAGE_KEY = 'routingPreferences';

export async function loadRoutingPreferences(): Promise<RoutingPreferences> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const prefs = (result[STORAGE_KEY] as RoutingPreferences | undefined) ?? {};
  log.info('Loaded routing preferences', prefs);
  return prefs;
}

export async function saveRoutingPreference(
  domain: string,
  outputDeviceId: string,
): Promise<RoutingPreferences> {
  const prefs = await loadRoutingPreferences();
  prefs[domain] = outputDeviceId;
  await chrome.storage.local.set({ [STORAGE_KEY]: prefs });
  log.info('Saved routing preference', { domain, outputDeviceId });
  return prefs;
}

export async function clearRoutingPreference(domain: string): Promise<RoutingPreferences> {
  const prefs = await loadRoutingPreferences();
  delete prefs[domain];
  await chrome.storage.local.set({ [STORAGE_KEY]: prefs });
  log.info('Cleared routing preference', { domain });
  return prefs;
}

export function preferredDeviceForUrl(
  prefs: RoutingPreferences,
  url: string,
): string | undefined {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (prefs[host]) return prefs[host];
    // Try parent domain match (e.g. music.youtube.com → youtube.com)
    const parts = host.split('.');
    if (parts.length > 2) {
      const parent = parts.slice(-2).join('.');
      if (prefs[parent]) return prefs[parent];
    }
  } catch {
    // ignore
  }
  return undefined;
}
