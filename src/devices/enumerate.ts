import type { AudioDevice } from '../types/index.js';
import { log } from '../shared/logger.js';

declare global {
  interface AudioContext {
    setSinkId?(sinkId: string | { type: 'none' }): Promise<void>;
    readonly sinkId?: string;
  }

  interface AudioContextOptions {
    sinkId?: string | { type: 'none' };
  }

  interface MediaDevices {
    selectAudioOutput?(options?: { deviceId?: string }): Promise<MediaDeviceInfo>;
  }
}

export function isSetSinkIdSupported(): boolean {
  return typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;
}

/**
 * Enumerate audiooutput devices.
 * Labels are often empty until the extension origin has mic permission
 * or the user has selected an output via selectAudioOutput().
 */
export async function enumerateAudioOutputs(): Promise<{
  devices: AudioDevice[];
  labelsLikelyLocked: boolean;
  rawCount: number;
}> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    throw new Error('navigator.mediaDevices.enumerateDevices is not available in this context');
  }

  const all = await navigator.mediaDevices.enumerateDevices();
  log.info('enumerateDevices raw count:', all.length);
  for (const d of all) {
    log.info('device:', { kind: d.kind, deviceId: d.deviceId, label: d.label || '(empty)', groupId: d.groupId });
  }

  const outputs = all.filter((d) => d.kind === 'audiooutput');
  const devices: AudioDevice[] = outputs.map((d) => {
    const label = d.label?.trim() ?? '';
    return {
      deviceId: d.deviceId,
      label: label || `(unnamed output ${d.deviceId.slice(0, 8) || 'default'})`,
      groupId: d.groupId,
      kind: 'audiooutput',
      labelUnavailable: !label,
    };
  });

  const labelsLikelyLocked = devices.length > 0 && devices.every((d) => d.labelUnavailable);

  if (labelsLikelyLocked) {
    log.warn(
      'All audiooutput labels are empty. Chrome withholds labels until the extension origin has media permission. Open the Permission Helper page.',
    );
  }

  if (devices.length === 0) {
    log.warn('No audiooutput devices returned. macOS devices may still exist but are not exposed to this context.');
  }

  return { devices, labelsLikelyLocked, rawCount: all.length };
}

export function findDevice(
  devices: AudioDevice[],
  deviceId: string,
): AudioDevice | undefined {
  return devices.find((d) => d.deviceId === deviceId);
}

export function deviceStillAvailable(
  devices: AudioDevice[],
  deviceId: string,
): boolean {
  if (!deviceId || deviceId === '' || deviceId === 'default') return true;
  return devices.some((d) => d.deviceId === deviceId);
}
