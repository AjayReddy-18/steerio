import { log } from '../shared/logger.js';
import { isSetSinkIdSupported } from '../devices/enumerate.js';

export interface SinkResult {
  ok: boolean;
  supported: boolean;
  sinkId: string;
  error?: string;
}

/**
 * Route an AudioContext to a specific output device.
 * Detects and reports failure — does not pretend success.
 */
export async function applySinkId(
  audioContext: AudioContext,
  deviceId: string,
): Promise<SinkResult> {
  const supported = isSetSinkIdSupported();
  if (!supported) {
    const error = 'AudioContext.setSinkId is not supported in this Chrome build (requires Chrome 110+)';
    log.error('setSinkId failed:', error);
    return { ok: false, supported: false, sinkId: deviceId, error };
  }

  try {
    // Empty string = browser default output
    await audioContext.setSinkId!(deviceId);
    log.info('setSinkId successful', { sinkId: deviceId || '(default)', contextState: audioContext.state });
    return { ok: true, supported: true, sinkId: deviceId };
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('setSinkId failed:', error);
    return { ok: false, supported: true, sinkId: deviceId, error };
  }
}

export async function createRoutedAudioContext(
  deviceId: string,
): Promise<{ context: AudioContext; sink: SinkResult }> {
  const supported = isSetSinkIdSupported();
  let context: AudioContext;

  if (supported && deviceId) {
    try {
      context = new AudioContext({ sinkId: deviceId });
      log.info('AudioContext created with sinkId option', { deviceId, state: context.state });
      return {
        context,
        sink: { ok: true, supported: true, sinkId: deviceId },
      };
    } catch (err) {
      log.warn('AudioContext({ sinkId }) constructor failed; falling back to setSinkId()', err);
      context = new AudioContext();
      const sink = await applySinkId(context, deviceId);
      return { context, sink };
    }
  }

  context = new AudioContext();
  if (deviceId) {
    const sink = await applySinkId(context, deviceId);
    return { context, sink };
  }

  return {
    context,
    sink: { ok: true, supported, sinkId: '' },
  };
}

export async function ensureRunning(context: AudioContext): Promise<void> {
  if (context.state === 'suspended') {
    await context.resume();
    log.info('AudioContext resumed', { state: context.state });
  }
}
