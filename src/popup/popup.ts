import type { AudioDevice, RoutingPreferences, TabAudioSessionView } from '../types/index.js';
import { preferredDeviceForUrl } from '../storage/routing-prefs.js';
import { deviceStillAvailable } from '../devices/enumerate.js';
import {
  devicesHaveUsableLabels,
  queryMicrophonePermission,
  unlockDeviceAccess,
} from '../devices/access.js';
import { log } from '../shared/logger.js';

interface StatePayload {
  devices: AudioDevice[];
  sessions: TabAudioSessionView[];
  prefs: RoutingPreferences;
  labelsLikelyLocked: boolean;
  deviceAccessReady: boolean;
}

const UNAVAILABLE_VALUE = '__unavailable__';
const DEFAULT_VALUE = '__default__';
const PLACEHOLDER_VALUE = '';

const setupView = document.getElementById('setupView')!;
const routeView = document.getElementById('routeView')!;
const blockedView = document.getElementById('blockedView')!;
const grantBtn = document.getElementById('grantPermission') as HTMLButtonElement;
const setupHint = document.getElementById('setupHint')!;
const deviceSelect = document.getElementById('deviceSelect') as HTMLSelectElement;
const errorText = document.getElementById('errorText')!;

let devices: AudioDevice[] = [];
let sessions = new Map<number, TabAudioSessionView>();
let prefs: RoutingPreferences = {};
let activeTab: chrome.tabs.Tab | null = null;
let applying = false;
let lastKnownValue = PLACEHOLDER_VALUE;

async function send<T>(message: object): Promise<T> {
  return (await chrome.runtime.sendMessage(message)) as T;
}

function showError(message: string | null): void {
  if (!message) {
    errorText.hidden = true;
    errorText.textContent = '';
    return;
  }
  errorText.hidden = false;
  errorText.textContent = message;
}

function isCapturableTab(tab: chrome.tabs.Tab | null | undefined): tab is chrome.tabs.Tab {
  if (!tab?.id || !tab.url) return false;
  const url = tab.url;
  return (
    !url.startsWith('chrome://') &&
    !url.startsWith('chrome-extension://') &&
    !url.startsWith('edge://') &&
    !url.startsWith('about:') &&
    !url.startsWith('devtools://')
  );
}

/**
 * Extension-level readiness — NOT per-tab.
 * Browser mic permission + labeled devices are the source of truth.
 * Stored deviceAccessReady is only a UX hint and cannot override a real revoke.
 */
async function isDeviceAccessReady(state: StatePayload): Promise<boolean> {
  const mic = await queryMicrophonePermission();
  if (mic === 'granted') {
    return true;
  }
  if (mic === 'denied') {
    return false;
  }
  // prompt / unknown — trust live enumeration, then stored flag only if labels exist
  if (!state.labelsLikelyLocked && devicesHaveUsableLabels(state.devices)) {
    return true;
  }
  return false;
}

function sessionForActiveTab(): TabAudioSessionView | undefined {
  if (!activeTab?.id) return undefined;
  return sessions.get(activeTab.id);
}

function showView(which: 'setup' | 'route' | 'blocked'): void {
  setupView.hidden = which !== 'setup';
  routeView.hidden = which !== 'route';
  blockedView.hidden = which !== 'blocked';
}

function toOutputDeviceId(selectValue: string): string {
  if (selectValue === DEFAULT_VALUE) return '';
  return selectValue;
}

function applyState(state: StatePayload): void {
  devices = state.devices ?? [];
  prefs = state.prefs ?? {};
  sessions = new Map((state.sessions ?? []).map((s) => [s.tabId, s]));
}

function populateDeviceSelect(): void {
  const session = sessionForActiveTab();
  const preferred =
    !session && activeTab?.url ? preferredDeviceForUrl(prefs, activeTab.url) : undefined;

  const deviceUnavailable =
    Boolean(session) &&
    (session!.status === 'device_unavailable' ||
      (Boolean(session!.outputDeviceId) &&
        !deviceStillAvailable(devices, session!.outputDeviceId)));

  const sorted = [...devices].sort((a, b) => {
    if (preferred && a.deviceId === preferred) return -1;
    if (preferred && b.deviceId === preferred) return 1;
    return a.label.localeCompare(b.label);
  });

  const options: HTMLOptionElement[] = [];

  if (!session) {
    const placeholder = document.createElement('option');
    placeholder.value = PLACEHOLDER_VALUE;
    placeholder.textContent = 'Select a device…';
    options.push(placeholder);
  }

  if (deviceUnavailable) {
    const unavailable = document.createElement('option');
    unavailable.value = UNAVAILABLE_VALUE;
    unavailable.textContent = 'Device unavailable';
    options.push(unavailable);
  }

  for (const d of sorted) {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = d.label || 'Audio output';
    options.push(opt);
  }

  const systemDefault = document.createElement('option');
  systemDefault.value = DEFAULT_VALUE;
  systemDefault.textContent = 'Mac / system default';
  options.push(systemDefault);

  deviceSelect.replaceChildren(...options);

  let selected = PLACEHOLDER_VALUE;
  if (deviceUnavailable) {
    selected = UNAVAILABLE_VALUE;
  } else if (session) {
    selected = session.outputDeviceId ? session.outputDeviceId : DEFAULT_VALUE;
  } else {
    selected = PLACEHOLDER_VALUE;
  }

  if ([...deviceSelect.options].some((o) => o.value === selected)) {
    deviceSelect.value = selected;
  } else {
    deviceSelect.value = session ? DEFAULT_VALUE : PLACEHOLDER_VALUE;
  }

  lastKnownValue = deviceSelect.value;
}

async function loadActiveTab(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab ?? null;
}

async function fetchState(ensureAccess: boolean): Promise<StatePayload> {
  const type = ensureAccess ? 'ENSURE_DEVICE_ACCESS' : 'REFRESH_DEVICES';
  const state = await send<StatePayload>({ type, target: 'background' });
  applyState(state);
  return state;
}

async function showRouteUi(): Promise<void> {
  showView('route');
  showError(null);
  populateDeviceSelect();
}

async function render(): Promise<void> {
  await loadActiveTab();

  if (!isCapturableTab(activeTab)) {
    showView('blocked');
    return;
  }

  // Prefer silent ensure when we may already be granted (unlocks offscreen without prompting)
  const mic = await queryMicrophonePermission();
  let state = await fetchState(mic === 'granted' || mic === 'unknown');

  if (await isDeviceAccessReady(state)) {
    // If labels still empty in offscreen cache, force unlock once — never show setup
    if (state.labelsLikelyLocked || !devicesHaveUsableLabels(state.devices)) {
      state = await fetchState(true);
    }
    // Persist extension-level ready for next popup opens
    if (!state.deviceAccessReady) {
      await send({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
      state = await fetchState(false);
    }
    await showRouteUi();
    return;
  }

  showView('setup');
}

async function routeToDevice(selectValue: string): Promise<void> {
  if (!activeTab?.id) {
    showError("Couldn't route audio to this device.");
    return;
  }

  const tabId = activeTab.id;
  const outputDeviceId = toOutputDeviceId(selectValue);
  const session = sessionForActiveTab();
  const hasLiveSession =
    Boolean(session) &&
    (session!.status === 'routing' ||
      session!.status === 'device_unavailable' ||
      session!.status === 'capturing' ||
      session!.status === 'error');

  applying = true;
  deviceSelect.disabled = true;
  showError(null);

  try {
    if (hasLiveSession) {
      log.info('Changing output for active tab', tabId, '→', outputDeviceId || '(default)');
      const result = await send<{ ok: boolean; error?: string; session?: TabAudioSessionView }>({
        type: 'CHANGE_OUTPUT',
        target: 'background',
        tabId,
        outputDeviceId,
      });

      if (!result.ok || result.session?.setSinkIdOk === false) {
        log.error('Change output failed:', result.error || result.session?.error);
        showError("Couldn't route audio to this device.");
        deviceSelect.value = lastKnownValue;
        return;
      }

      if (result.session) sessions.set(tabId, result.session);
      lastKnownValue = selectValue;
      log.info('Output changed for tab', tabId);
    } else {
      log.info('Capturing active tab via device selection', tabId, '→', outputDeviceId || '(default)');
      const result = await send<{ ok: boolean; error?: string; session?: TabAudioSessionView }>({
        type: 'CAPTURE_TAB',
        target: 'background',
        tabId,
        outputDeviceId,
      });

      if (!result.ok || result.session?.setSinkIdOk === false) {
        log.error('Route/capture failed:', result.error || result.session?.error);
        showError("Couldn't route audio to this device.");
        deviceSelect.value = lastKnownValue;
        return;
      }

      if (result.session) sessions.set(tabId, result.session);
      lastKnownValue = selectValue;
      log.info('Capture + route successful for tab', tabId);
    }

    const state = await send<StatePayload>({ type: 'GET_STATE', target: 'background' });
    applyState(state);
    populateDeviceSelect();
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('Route failed:', detail);
    showError("Couldn't route audio to this device.");
    deviceSelect.value = lastKnownValue;
  } finally {
    deviceSelect.disabled = false;
    applying = false;
  }
}

deviceSelect.addEventListener('change', () => {
  if (applying) return;
  const value = deviceSelect.value;
  if (value === UNAVAILABLE_VALUE || value === PLACEHOLDER_VALUE) {
    deviceSelect.value = lastKnownValue;
    return;
  }
  void routeToDevice(value);
});

grantBtn.addEventListener('click', async () => {
  grantBtn.disabled = true;
  setupHint.hidden = true;

  try {
    // One-time user gesture unlock for the entire extension origin
    await unlockDeviceAccess();
    log.info('Permission granted in popup; marking extension device access ready');

    await send({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
    const state = await fetchState(true);

    if (!(await isDeviceAccessReady(state)) && state.labelsLikelyLocked) {
      setupHint.hidden = false;
      setupHint.textContent =
        'Access was granted, but device labels are still unavailable. Try again or reload the extension.';
      return;
    }

    await showRouteUi();
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.warn('Popup unlock failed; opening permission page:', detail);
    await send({ type: 'OPEN_PERMISSION_PAGE', target: 'background' });
    setupHint.hidden = false;
    setupHint.textContent =
      'Finish allowing access in the tab that opened, then open this extension again.';
  } finally {
    grantBtn.disabled = false;
  }
});

void render().catch((err) => {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  log.error('Popup init failed:', detail);
  showView('setup');
  setupHint.hidden = false;
  setupHint.textContent = "Couldn't load device list. Try Allow again.";
});
