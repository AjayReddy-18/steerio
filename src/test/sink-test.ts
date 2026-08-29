import { enumerateAudioOutputs, isSetSinkIdSupported } from '../devices/enumerate.js';
import { applySinkId, ensureRunning } from '../audio/sink.js';
import { log } from '../shared/logger.js';
import type { AudioDevice } from '../types/index.js';

const selectEl = document.getElementById('deviceSelect') as HTMLSelectElement;
const resultEl = document.getElementById('result')!;
const logEl = document.getElementById('log')!;

let devices: AudioDevice[] = [];
let activeContext: AudioContext | null = null;
let oscillator: OscillatorNode | null = null;

function appendLog(msg: string): void {
  logEl.textContent += `${msg}\n`;
  log.info(msg);
}

function setResult(ok: boolean, text: string): void {
  resultEl.className = ok ? 'ok' : 'err';
  resultEl.textContent = text;
}

async function refresh(): Promise<void> {
  const result = await enumerateAudioOutputs();
  devices = result.devices;
  selectEl.innerHTML = '';

  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = '(system default — empty sinkId)';
  selectEl.appendChild(defaultOpt);

  for (const d of devices) {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = `${d.label}${d.labelUnavailable ? ' [no label]' : ''} — ${d.deviceId.slice(0, 12)}…`;
    selectEl.appendChild(opt);
  }

  appendLog(
    `Enumerated ${devices.length} audiooutput device(s). labelsLikelyLocked=${result.labelsLikelyLocked}`,
  );
  appendLog(`setSinkId supported: ${isSetSinkIdSupported()}`);

  if (!isSetSinkIdSupported()) {
    setResult(false, 'FAIL: AudioContext.setSinkId is not available in this browser.');
  } else if (result.labelsLikelyLocked) {
    setResult(false, 'WARN: Device labels locked. Unlock via Permission Helper, then refresh.');
  } else {
    setResult(true, `Ready — ${devices.length} device(s). Select one and play a tone.`);
  }
}

function stopTone(): void {
  try {
    oscillator?.stop();
  } catch {
    // already stopped
  }
  oscillator = null;
  if (activeContext) {
    void activeContext.close();
    activeContext = null;
  }
  appendLog('Stopped tone / closed AudioContext');
}

async function playTone(): Promise<void> {
  stopTone();
  logEl.textContent = '';

  const supported = isSetSinkIdSupported();
  appendLog(`setSinkId supported: ${supported}`);
  if (!supported) {
    setResult(false, 'FAIL: AudioContext.setSinkId not supported.');
    return;
  }

  const deviceId = selectEl.value;
  const label = devices.find((d) => d.deviceId === deviceId)?.label || deviceId || '(default)';
  appendLog(`Selected output: ${label} (${deviceId || 'default'})`);

  const context = new AudioContext();
  activeContext = context;
  appendLog(`AudioContext created; state=${context.state}`);

  const sink = await applySinkId(context, deviceId);
  if (!sink.ok) {
    setResult(false, `FAIL: setSinkId failed — ${sink.error}`);
    appendLog(`[ERROR] setSinkId failed: ${sink.error}`);
    await context.close();
    activeContext = null;
    return;
  }

  appendLog('setSinkId successful');
  await ensureRunning(context);
  appendLog(`AudioContext state: ${context.state}`);

  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.frequency.value = 440;
  gain.gain.value = 0.08;
  osc.connect(gain);
  gain.connect(context.destination);
  osc.start();
  oscillator = osc;

  setResult(
    true,
    `SUCCESS: setSinkId OK → "${label}". You should hear a 440Hz tone on that physical device for ~2s.`,
  );

  window.setTimeout(() => {
    stopTone();
    appendLog('Auto-stopped after 2s');
  }, 2000);
}

document.getElementById('refresh')!.addEventListener('click', () => {
  void refresh().catch((err) => {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    setResult(false, error);
    appendLog(`[ERROR] ${error}`);
  });
});

document.getElementById('unlock')!.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
});

document.getElementById('play')!.addEventListener('click', () => {
  void playTone().catch((err) => {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    setResult(false, `FAIL: ${error}`);
    appendLog(`[ERROR] ${error}`);
  });
});

document.getElementById('stop')!.addEventListener('click', () => stopTone());

void refresh().catch((err) => {
  const error = err instanceof Error ? err.message : String(err);
  setResult(false, error);
});
