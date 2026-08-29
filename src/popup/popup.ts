import type { AudioDevice, RoutingPreferences, TabAudioSessionView } from '../types/index.js';
import { preferredDeviceForUrl } from '../storage/routing-prefs.js';
import { deviceStillAvailable } from '../devices/enumerate.js';
import {
  devicesHaveUsableLabels,
  queryMicrophonePermission,
  trySelectAudioOutput,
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
  setupHint.textContent = '';

  try {
    // 1) Best case: popup can show Chrome’s prompt (one click → prompt → ready)
    try {
      await unlockDeviceAccess();
      log.info('Device access granted directly from popup');
      await send({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
      await fetchState(true);
      await showRouteUi();
      return;
    } catch (popupErr) {
      log.warn(
        'Popup getUserMedia failed (expected on some Chrome builds):',
        popupErr instanceof Error ? popupErr.message : String(popupErr),
      );
    }

    // 2) Output-only path (gesture-friendly). May only unlock the chosen device —
    //    still attempt; if labels appear, we can proceed without mic.
    const selected = await trySelectAudioOutput();
    if (selected) {
      await send({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
      const state = await fetchState(true);
      if (await isDeviceAccessReady(state) || devicesHaveUsableLabels(state.devices)) {
        await showRouteUi();
        return;
      }
      // Fall through — still need fuller unlock via helper getUserMedia
      log.info('selectAudioOutput returned a device but labels still insufficient; opening auto helper');
    }

    // 3) Chrome rejected prompting in the popup — open a normal extension page that
    //    auto-starts getUserMedia (no second button). Prefer window.open so we can
    //    also invoke getUserMedia on the child while this click’s user gesture is alive.
    const helperUrl = chrome.runtime.getURL('permission.html?auto=1');
    const helper = window.open(helperUrl, 'tar-device-access', 'popup=yes,width=420,height=260');

    if (helper) {
      setupHint.hidden = false;
      setupHint.textContent = 'Waiting for Chrome’s permission prompt…';

      const grantedViaOpener = await tryUnlockViaOpenedHelper(helper);
      if (grantedViaOpener) {
        await send({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
        try {
          helper.close();
        } catch {
          // ignore
        }
        await fetchState(true);
        await showRouteUi();
        return;
      }

      // Helper page’s own auto script may still succeed — wait briefly for result
      const ok = await waitForPermissionFlowResult(15000);
      if (ok) {
        await fetchState(true);
        await showRouteUi();
        return;
      }

      setupHint.textContent = 'Finish the Chrome prompt if it’s open, then open Tab Audio Router again.';
      return;
    }

    // 4) Popup blocked window.open — ask the service worker to open an auto helper window
    await send({ type: 'OPEN_PERMISSION_PAGE', target: 'background', auto: true });
    setupHint.hidden = false;
    setupHint.textContent = 'Complete the Chrome permission prompt, then open Tab Audio Router again.';
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('Allow flow failed:', detail);
    setupHint.hidden = false;
    setupHint.textContent = 'Couldn’t request access. Try Allow again.';
  } finally {
    grantBtn.disabled = false;
  }
});

/**
 * While the Allow click’s user activation may still be valid, call getUserMedia
 * on the opened helper window (same extension origin).
 */
async function tryUnlockViaOpenedHelper(helper: Window): Promise<boolean> {
  const deadline = Date.now() + 1200;
  while (Date.now() < deadline) {
    try {
      if (helper.closed) return false;
      const media = helper.navigator?.mediaDevices;
      if (media?.getUserMedia) {
        const stream = await media.getUserMedia({ audio: true });
        for (const track of stream.getTracks()) track.stop();
        log.info('Unlocked via opener→helper getUserMedia');
        return true;
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      // NotAllowedError here usually means gesture expired or prompt dismissed
      log.warn('Opener→helper getUserMedia failed:', err instanceof Error ? err.message : String(err));
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        return false;
      }
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

function waitForPermissionFlowResult(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      chrome.runtime.onMessage.removeListener(listener);
      resolve(false);
    }, timeoutMs);

    function listener(message: unknown): void {
      if (
        !message ||
        typeof message !== 'object' ||
        (message as { type?: string }).type !== 'PERMISSION_FLOW_RESULT'
      ) {
        return;
      }
      window.clearTimeout(timer);
      chrome.runtime.onMessage.removeListener(listener);
      resolve(Boolean((message as { ok?: boolean }).ok));
    }

    chrome.runtime.onMessage.addListener(listener);
  });
}

void render().catch((err) => {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  log.error('Popup init failed:', detail);
  showView('setup');
  setupHint.hidden = false;
  setupHint.textContent = "Couldn't load device list. Try Allow again.";
});
