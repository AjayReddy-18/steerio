import { enumerateAudioOutputs } from '../devices/enumerate.js';
import { log } from '../shared/logger.js';

declare global {
  interface Window {
    __STEERIO_AUTO__?: boolean;
    __STEERIO_UNLOCK__?: Promise<{ ok: boolean; skipped?: boolean; error?: string }>;
  }
}

const statusEl = document.getElementById('status')!;
const errorEl = document.getElementById('error')!;
const spinnerEl = document.getElementById('spinner')!;

function setStatus(text: string): void {
  statusEl.textContent = text;
}

function setError(text: string | null): void {
  if (!text) {
    errorEl.hidden = true;
    errorEl.textContent = '';
    return;
  }
  errorEl.hidden = false;
  errorEl.textContent = text;
}

async function finishSuccess(): Promise<void> {
  setStatus('Access granted. Finishing setup…');
  setError(null);

  try {
    await chrome.runtime.sendMessage({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
  } catch (err) {
    log.warn('MARK_DEVICE_ACCESS_READY failed', err);
  }

  try {
    const { devices, labelsLikelyLocked } = await enumerateAudioOutputs();
    log.info('Helper enumerate after grant', {
      count: devices.length,
      labelsLikelyLocked,
    });
  } catch (err) {
    log.warn('Helper enumerate failed', err);
  }

  await chrome.runtime.sendMessage({
    type: 'PERMISSION_FLOW_RESULT',
    target: 'background',
    ok: true,
  });

  setStatus('Done — you can close this tab.');
  spinnerEl.hidden = true;

  if (window.__STEERIO_AUTO__) {
    window.setTimeout(() => {
      window.close();
      setStatus('Access granted. Return to steerio.');
    }, 350);
  }
}

async function finishFailure(error: string): Promise<void> {
  log.error('Auto permission flow failed:', error);
  spinnerEl.hidden = true;
  setStatus('Couldn’t finish automatically.');
  setError(error);

  await chrome.runtime
    .sendMessage({
      type: 'PERMISSION_FLOW_RESULT',
      target: 'background',
      ok: false,
      error,
    })
    .catch(() => undefined);

  setStatus('Open steerio again and click Allow.');
}

async function run(): Promise<void> {
  const auto = window.__STEERIO_AUTO__ === true;
  log.info('Permission helper loaded', { auto });

  if (!auto) {
    setStatus('Requesting audio device access…');
  }

  type UnlockResult = { ok: boolean; skipped?: boolean; error?: string };
  const result: UnlockResult = await (window.__STEERIO_UNLOCK__ ??
    Promise.resolve({ ok: false, skipped: true, error: 'Unlock did not start' }));

  if (result.ok) {
    await finishSuccess();
    return;
  }

  if (result.skipped) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      await finishSuccess();
      return;
    } catch (err) {
      const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      await finishFailure(error);
      return;
    }
  }

  await finishFailure(result.error || 'Permission request failed');
}

void run();
