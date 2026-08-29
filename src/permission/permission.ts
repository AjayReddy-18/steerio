import { enumerateAudioOutputs, isSetSinkIdSupported } from '../devices/enumerate.js';
import { unlockDeviceAccess } from '../devices/access.js';
import { log } from '../shared/logger.js';

const statusEl = document.getElementById('status')!;
const outEl = document.getElementById('out')!;

function setStatus(text: string, ok?: boolean): void {
  statusEl.textContent = text;
  statusEl.className = ok === undefined ? '' : ok ? 'ok' : 'err';
}

async function showDevices(): Promise<void> {
  const { devices, labelsLikelyLocked, rawCount } = await enumerateAudioOutputs();
  outEl.textContent = JSON.stringify(
    {
      setSinkIdSupported: isSetSinkIdSupported(),
      selectAudioOutputSupported: typeof navigator.mediaDevices.selectAudioOutput === 'function',
      rawDeviceCount: rawCount,
      labelsLikelyLocked,
      audioOutputs: devices,
    },
    null,
    2,
  );
  setStatus(
    labelsLikelyLocked
      ? 'Labels still locked — grant mic permission or use selectAudioOutput.'
      : `OK — ${devices.length} audiooutput device(s) with labels.`,
    !labelsLikelyLocked,
  );
}

document.getElementById('grant')!.addEventListener('click', async () => {
  try {
    setStatus('Requesting getUserMedia({ audio: true })…');
    await unlockDeviceAccess();
    // Persist extension-level ready + unlock offscreen for all future popups/tabs
    await chrome.runtime.sendMessage({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
    log.info('Microphone permission granted; extension deviceAccessReady marked');
    setStatus('Microphone permission granted (tracks stopped). Enumerating…', true);
    await showDevices();
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('Permission helper getUserMedia failed:', error);
    setStatus(error, false);
  }
});

document.getElementById('selectOutput')!.addEventListener('click', async () => {
  try {
    if (typeof navigator.mediaDevices.selectAudioOutput !== 'function') {
      setStatus('selectAudioOutput() is not available in this Chrome build.', false);
      return;
    }
    const device = await navigator.mediaDevices.selectAudioOutput();
    log.info('selectAudioOutput chose', device);
    await chrome.runtime.sendMessage({ type: 'MARK_DEVICE_ACCESS_READY', target: 'background' });
    setStatus(`Selected output: ${device.label || device.deviceId}`, true);
    await showDevices();
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('selectAudioOutput failed:', error);
    setStatus(error, false);
  }
});

document.getElementById('enumerate')!.addEventListener('click', () => {
  void showDevices().catch((err) => {
    const error = err instanceof Error ? err.message : String(err);
    setStatus(error, false);
  });
});

void showDevices().catch((err) => {
  const error = err instanceof Error ? err.message : String(err);
  setStatus(error, false);
});
