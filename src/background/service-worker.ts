import { ensureOffscreenDocument } from '../capture/offscreen-host.js';
import { getTabMediaStreamId } from '../capture/tab-capture.js';
import { findDevice, deviceStillAvailable } from '../devices/enumerate.js';
import { log } from '../shared/logger.js';
import { isMessage, type ExtensionMessage } from '../shared/messages.js';
import {
  clearDeviceAccessReady,
  loadDeviceAccessReady,
  setDeviceAccessReady,
} from '../storage/device-access.js';
import {
  clearRoutingPreference,
  loadRoutingPreferences,
  preferredDeviceForUrl,
  saveRoutingPreference,
} from '../storage/routing-prefs.js';
import { getTab, registerTabLifecycle } from '../tabs/lifecycle.js';
import type { AudioDevice, RoutingPreferences, TabAudioSessionView } from '../types/index.js';
import { domainFromUrl } from '../types/index.js';

/** Mirror of offscreen sessions for popup / persistence orchestration */
const sessionViews = new Map<number, TabAudioSessionView>();
let cachedDevices: AudioDevice[] = [];
let labelsLikelyLocked = true;
/** Extension-level UX flag (chrome.storage); browser labels remain source of truth */
let deviceAccessReady = false;
let prefs: RoutingPreferences = {};

async function init(): Promise<void> {
  prefs = await loadRoutingPreferences();
  deviceAccessReady = await loadDeviceAccessReady();
  log.info('Service worker started', { deviceAccessReady });
}

void init();

async function sendToOffscreen(message: ExtensionMessage): Promise<unknown> {
  await ensureOffscreenDocument();
  return chrome.runtime.sendMessage(message);
}

async function applyDeviceEnumeration(response: {
  devices?: AudioDevice[];
  labelsLikelyLocked?: boolean;
  error?: string;
}): Promise<{
  devices: AudioDevice[];
  labelsLikelyLocked: boolean;
  deviceAccessReady: boolean;
  error?: string;
}> {
  if (response?.error) {
    throw new Error(response.error);
  }

  cachedDevices = response.devices ?? [];
  labelsLikelyLocked = Boolean(response.labelsLikelyLocked);

  if (!labelsLikelyLocked && cachedDevices.some((d) => !d.labelUnavailable)) {
    deviceAccessReady = true;
    await setDeviceAccessReady(true);
  } else if (labelsLikelyLocked && deviceAccessReady) {
    // Stored UX flag is stale — real browser permission/labels no longer available
    log.warn('deviceAccessReady was true but labels are locked; clearing stored flag');
    deviceAccessReady = false;
    await clearDeviceAccessReady();
  }

  log.info('Cached devices', cachedDevices.length, {
    labelsLikelyLocked,
    deviceAccessReady,
  });

  return {
    devices: cachedDevices,
    labelsLikelyLocked,
    deviceAccessReady,
  };
}

async function refreshDevicesFromOffscreen(): Promise<{
  devices: AudioDevice[];
  labelsLikelyLocked: boolean;
  deviceAccessReady: boolean;
  error?: string;
}> {
  try {
    const response = (await sendToOffscreen({
      type: 'ENUMERATE_DEVICES',
      target: 'offscreen',
    })) as { devices?: AudioDevice[]; labelsLikelyLocked?: boolean; error?: string };
    return await applyDeviceEnumeration(response);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    log.error('Device refresh failed', error);
    return { devices: cachedDevices, labelsLikelyLocked, deviceAccessReady, error };
  }
}

/** After user grants in popup: unlock offscreen context once and refresh device list */
async function ensureDeviceAccessFromOffscreen(): Promise<{
  devices: AudioDevice[];
  labelsLikelyLocked: boolean;
  deviceAccessReady: boolean;
  error?: string;
}> {
  try {
    const response = (await sendToOffscreen({
      type: 'ENSURE_DEVICE_ACCESS',
      target: 'offscreen',
    })) as { devices?: AudioDevice[]; labelsLikelyLocked?: boolean; error?: string };
    return await applyDeviceEnumeration(response);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    log.error('ENSURE_DEVICE_ACCESS failed', error);
    return { devices: cachedDevices, labelsLikelyLocked, deviceAccessReady, error };
  }
}

function buildState() {
  return {
    type: 'STATE' as const,
    target: 'popup' as const,
    devices: cachedDevices,
    sessions: [...sessionViews.values()],
    prefs,
    setSinkIdSupported: true,
    labelsLikelyLocked,
    deviceAccessReady,
  };
}

async function captureTab(tabId: number, outputDeviceId: string): Promise<{ ok: boolean; error?: string; session?: TabAudioSessionView }> {
  const tab = await getTab(tabId);
  if (!tab || !tab.url) {
    const error = `Tab ${tabId} not found or has no URL`;
    log.error(error);
    return { ok: false, error };
  }

  log.info('Capturing tab', tabId);
  log.info('Selected output device', outputDeviceId);

  const device = findDevice(cachedDevices, outputDeviceId);
  const outputDeviceLabel = device?.label || outputDeviceId || '(default)';

  if (outputDeviceId && cachedDevices.length > 0 && !deviceStillAvailable(cachedDevices, outputDeviceId)) {
    const error = `Selected device ID is not currently available: ${outputDeviceId}`;
    log.error(error);
    return { ok: false, error };
  }

  let streamId: string;
  try {
    // User-gesture chain: popup button → runtime message → getMediaStreamId
    streamId = await getTabMediaStreamId(tabId);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, error };
  }

  try {
    await ensureOffscreenDocument();
    const response = (await sendToOffscreen({
      type: 'START_SESSION',
      target: 'offscreen',
      tabId,
      streamId,
      tabUrl: tab.url,
      title: tab.title || 'Untitled',
      outputDeviceId,
      outputDeviceLabel,
    })) as { ok?: boolean; error?: string; session?: TabAudioSessionView };

    if (!response?.ok || !response.session) {
      const error = response?.error || 'Offscreen START_SESSION failed without details';
      log.error(error);
      return { ok: false, error };
    }

    sessionViews.set(tabId, response.session);
    log.info('Capture successful');
    log.info('AudioContext state:', response.session.audioContextState);
    if (response.session.setSinkIdOk) {
      log.info('setSinkId successful');
    } else {
      log.error('setSinkId failed:', response.session.error);
    }

    // Persist preference by domain (manual workflow already succeeded)
    const domain = domainFromUrl(tab.url);
    if (domain && outputDeviceId) {
      prefs = await saveRoutingPreference(domain, outputDeviceId);
    }

    return { ok: true, session: response.session };
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('Capture pipeline failed', error);
    return { ok: false, error };
  }
}

async function stopTab(tabId: number): Promise<{ ok: boolean; error?: string }> {
  try {
    await sendToOffscreen({ type: 'STOP_SESSION', target: 'offscreen', tabId });
    sessionViews.delete(tabId);
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    log.error('Stop failed', error);
    return { ok: false, error };
  }
}

async function changeOutput(tabId: number, outputDeviceId: string): Promise<{ ok: boolean; error?: string; session?: TabAudioSessionView }> {
  const device = findDevice(cachedDevices, outputDeviceId);
  const outputDeviceLabel = device?.label || outputDeviceId || '(default)';

  if (outputDeviceId && cachedDevices.length > 0 && !deviceStillAvailable(cachedDevices, outputDeviceId)) {
    return { ok: false, error: `Device unavailable: ${outputDeviceId}` };
  }

  try {
    const response = (await sendToOffscreen({
      type: 'SET_SESSION_SINK',
      target: 'offscreen',
      tabId,
      outputDeviceId,
      outputDeviceLabel,
    })) as { ok?: boolean; error?: string; session?: TabAudioSessionView };

    if (!response?.ok || !response.session) {
      return { ok: false, error: response?.error || 'SET_SESSION_SINK failed' };
    }

    sessionViews.set(tabId, response.session);

    const domain = domainFromUrl(response.session.tabUrl);
    if (domain && outputDeviceId) {
      prefs = await saveRoutingPreference(domain, outputDeviceId);
    }

    return { ok: true, session: response.session };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    log.error('Change output failed', error);
    return { ok: false, error };
  }
}

registerTabLifecycle({
  onRemoved: async (tabId) => {
    if (!sessionViews.has(tabId)) return;
    log.info('Cleaning up session for closed tab', tabId);
    await stopTab(tabId);
  },
  onUpdated: async (tabId, changeInfo, tab) => {
    const existing = sessionViews.get(tabId);
    if (!existing) return;

    // Navigation / reload: capture often survives same-document nav but
    // full reloads may end tracks. Update metadata; if track ended, offscreen handles removal.
    if (changeInfo.url || changeInfo.title || changeInfo.status === 'complete') {
      const updated: TabAudioSessionView = {
        ...existing,
        tabUrl: tab.url || existing.tabUrl,
        title: tab.title || existing.title,
        updatedAt: Date.now(),
      };
      sessionViews.set(tabId, updated);
    }

    // Offer preferred device info on navigation (do NOT auto-recapture — document for manual re-capture)
    if (changeInfo.url && tab.url) {
      const preferred = preferredDeviceForUrl(prefs, tab.url);
      if (preferred && preferred !== existing.outputDeviceId) {
        log.info('Stored preference for domain differs from current route; user must re-capture manually', {
          tabId,
          preferred,
          current: existing.outputDeviceId,
        });
      }
    }
  },
});

chrome.tabCapture.onStatusChanged.addListener((info) => {
  log.info('tabCapture status', info);
  if (info.status === 'stopped' || info.status === 'error') {
    if (sessionViews.has(info.tabId)) {
      log.warn('Capture stopped externally for tab', info.tabId);
      sessionViews.delete(info.tabId);
    }
  }
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isMessage(message)) return;

  // Messages from offscreen updating session mirror
  if (message.target === 'background') {
    void (async () => {
      switch (message.type) {
        case 'SESSION_UPDATED':
          sessionViews.set(message.session.tabId, message.session);
          sendResponse({ ok: true });
          break;
        case 'SESSION_REMOVED':
          sessionViews.delete(message.tabId);
          sendResponse({ ok: true });
          break;
        case 'SESSION_ERROR':
          log.error('Session error for tab', message.tabId, message.error);
          sessionViews.set(message.tabId, {
            tabId: message.tabId,
            tabUrl: sessionViews.get(message.tabId)?.tabUrl || '',
            title: sessionViews.get(message.tabId)?.title || '',
            outputDeviceId: sessionViews.get(message.tabId)?.outputDeviceId || '',
            outputDeviceLabel: sessionViews.get(message.tabId)?.outputDeviceLabel || '',
            status: 'error',
            error: message.error,
            sinkIdSupported: sessionViews.get(message.tabId)?.sinkIdSupported ?? true,
            createdAt: sessionViews.get(message.tabId)?.createdAt || Date.now(),
            updatedAt: Date.now(),
          });
          sendResponse({ ok: true });
          break;
        case 'DEVICE_CHANGE':
          cachedDevices = message.devices;
          labelsLikelyLocked =
            cachedDevices.length > 0 && cachedDevices.every((d) => d.labelUnavailable);
          if (!labelsLikelyLocked && cachedDevices.some((d) => !d.labelUnavailable)) {
            deviceAccessReady = true;
            await setDeviceAccessReady(true);
          }
          for (const session of sessionViews.values()) {
            if (!deviceStillAvailable(cachedDevices, session.outputDeviceId)) {
              sessionViews.set(session.tabId, {
                ...session,
                status: 'device_unavailable',
                error: `Output device unavailable: ${session.outputDeviceLabel || session.outputDeviceId}`,
                updatedAt: Date.now(),
              });
            }
          }
          sendResponse({ ok: true });
          break;
        case 'GET_STATE': {
          if (cachedDevices.length === 0 || labelsLikelyLocked) {
            await refreshDevicesFromOffscreen();
          }
          sendResponse(buildState());
          break;
        }
        case 'REFRESH_DEVICES': {
          const result = await refreshDevicesFromOffscreen();
          sendResponse({ ...buildState(), ...result });
          break;
        }
        case 'ENSURE_DEVICE_ACCESS': {
          const result = await ensureDeviceAccessFromOffscreen();
          sendResponse({ ...buildState(), ...result });
          break;
        }
        case 'MARK_DEVICE_ACCESS_READY': {
          deviceAccessReady = true;
          await setDeviceAccessReady(true);
          // Unlock offscreen so subsequent tab popups see labeled devices without re-prompting
          const result = await ensureDeviceAccessFromOffscreen();
          sendResponse({ ...buildState(), ...result, ok: true });
          break;
        }
        case 'CAPTURE_TAB': {
          const result = await captureTab(message.tabId, message.outputDeviceId);
          sendResponse(result);
          break;
        }
        case 'STOP_TAB': {
          sendResponse(await stopTab(message.tabId));
          break;
        }
        case 'CHANGE_OUTPUT': {
          sendResponse(await changeOutput(message.tabId, message.outputDeviceId));
          break;
        }
        case 'SAVE_PREF': {
          prefs = await saveRoutingPreference(message.domain, message.outputDeviceId);
          sendResponse({ ok: true, prefs });
          break;
        }
        case 'CLEAR_PREF': {
          prefs = await clearRoutingPreference(message.domain);
          sendResponse({ ok: true, prefs });
          break;
        }
        case 'OPEN_PERMISSION_PAGE': {
          const url = chrome.runtime.getURL('permission.html?auto=1');
          // Small focused window so Chrome’s permission prompt is visible; page auto-requests.
          await chrome.windows.create({
            url,
            type: 'popup',
            width: 420,
            height: 260,
            focused: true,
          });
          sendResponse({ ok: true });
          break;
        }
        case 'PERMISSION_FLOW_RESULT': {
          if (message.ok) {
            deviceAccessReady = true;
            await setDeviceAccessReady(true);
            await ensureDeviceAccessFromOffscreen();
            log.info('Permission flow succeeded (helper)');
          } else {
            log.warn('Permission flow failed (helper):', message.error);
          }
          sendResponse({ ok: true });
          break;
        }
        case 'OPEN_SINK_TEST': {
          await chrome.tabs.create({ url: chrome.runtime.getURL('sink-test.html') });
          sendResponse({ ok: true });
          break;
        }
        default:
          break;
      }
    })();
    return true;
  }

  return false;
});

// Sync sessions from offscreen after SW restart
chrome.runtime.onStartup.addListener(() => {
  void (async () => {
    prefs = await loadRoutingPreferences();
    deviceAccessReady = await loadDeviceAccessReady();
    try {
      const response = (await sendToOffscreen({ type: 'GET_SESSIONS', target: 'offscreen' })) as {
        sessions?: TabAudioSessionView[];
      };
      sessionViews.clear();
      for (const s of response?.sessions ?? []) {
        sessionViews.set(s.tabId, s);
      }
    } catch (err) {
      log.warn('Could not sync sessions on startup', err);
    }
  })();
});

chrome.runtime.onInstalled.addListener(() => {
  void (async () => {
    deviceAccessReady = await loadDeviceAccessReady();
    log.info('Extension installed/updated', { deviceAccessReady });
  })();
});
