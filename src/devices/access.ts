import { log } from '../shared/logger.js';
import { enumerateAudioOutputs } from './enumerate.js';
import type { AudioDevice } from '../types/index.js';

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

/**
 * Browser source of truth for extension-origin microphone permission.
 * Granting this once unlocks enumerateDevices labels / setSinkId for the whole extension.
 */
export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unknown';
  } catch (err) {
    log.warn('permissions.query(microphone) unavailable', err);
    return 'unknown';
  }
}

/**
 * Briefly open (then stop) an audio input track to unlock device labels for this origin.
 * Safe to call when permission is already granted — should not re-prompt.
 */
export async function unlockDeviceAccess(): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('getUserMedia is not available in this context');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  for (const track of stream.getTracks()) {
    track.stop();
  }
  log.info('Device access unlock complete (mic track stopped)');
}

export function devicesHaveUsableLabels(devices: AudioDevice[]): boolean {
  return devices.some((d) => !d.labelUnavailable);
}

/**
 * Ensure this document can see labeled audiooutput devices.
 * If labels are locked, attempt a silent unlock (works when origin permission already granted).
 * Does not invent success — returns locked=true if unlock is not possible here.
 */
export async function ensureLabeledDevices(): Promise<{
  devices: AudioDevice[];
  labelsLikelyLocked: boolean;
  unlockedInThisContext: boolean;
}> {
  let result = await enumerateAudioOutputs();
  if (!result.labelsLikelyLocked && devicesHaveUsableLabels(result.devices)) {
    return {
      devices: result.devices,
      labelsLikelyLocked: false,
      unlockedInThisContext: false,
    };
  }

  const mic = await queryMicrophonePermission();
  log.info('Labels locked or empty; mic permission state:', mic);

  // Only attempt getUserMedia when permission is already granted (or unknown — may prompt in popup only).
  // Offscreen callers should pass only when mic === 'granted' to avoid useless NotAllowedError noise.
  if (mic === 'denied') {
    return {
      devices: result.devices,
      labelsLikelyLocked: true,
      unlockedInThisContext: false,
    };
  }

  try {
    await unlockDeviceAccess();
    result = await enumerateAudioOutputs();
    return {
      devices: result.devices,
      labelsLikelyLocked: result.labelsLikelyLocked,
      unlockedInThisContext: true,
    };
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.warn('Silent device unlock failed in this context:', error);
    return {
      devices: result.devices,
      labelsLikelyLocked: true,
      unlockedInThisContext: false,
    };
  }
}
