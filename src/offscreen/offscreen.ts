import { SessionManager } from '../capture/session-manager.js';
import { ensureLabeledDevices, queryMicrophonePermission } from '../devices/access.js';
import { enumerateAudioOutputs, deviceStillAvailable, findDevice } from '../devices/enumerate.js';
import { log } from '../shared/logger.js';
import { isMessage, type ExtensionMessage } from '../shared/messages.js';
import type { TabAudioSessionView } from '../types/index.js';

const sessions = new SessionManager();

log.info('Offscreen document loaded');

async function notifyBackground(message: ExtensionMessage): Promise<void> {
  try {
    await chrome.runtime.sendMessage(message);
  } catch (err) {
    log.warn('Failed to notify background', err);
  }
}

/**
 * Enumerate outputs; if labels are locked but origin mic permission is already
 * granted, silently unlock in THIS document (no user prompt).
 */
async function enumerateWithOptionalUnlock(forceUnlockAttempt: boolean): Promise<{
  devices: Awaited<ReturnType<typeof enumerateAudioOutputs>>['devices'];
  labelsLikelyLocked: boolean;
}> {
  if (!forceUnlockAttempt) {
    const result = await enumerateAudioOutputs();
    if (!result.labelsLikelyLocked) {
      return { devices: result.devices, labelsLikelyLocked: false };
    }
  }

  const mic = await queryMicrophonePermission();
  if (mic === 'granted' || forceUnlockAttempt) {
    // Silent unlock when permission already exists for the extension origin.
    // Offscreen cannot show a permission prompt; NotAllowedError means setup is still needed in popup.
    const ensured = await ensureLabeledDevices();
    return {
      devices: ensured.devices,
      labelsLikelyLocked: ensured.labelsLikelyLocked,
    };
  }

  const result = await enumerateAudioOutputs();
  return { devices: result.devices, labelsLikelyLocked: result.labelsLikelyLocked };
}

async function handleDeviceChange(): Promise<void> {
  try {
    // Device reconnect must NOT re-prompt; only re-enumerate (unlock silently if needed).
    const { devices } = await enumerateWithOptionalUnlock(false);
    await notifyBackground({ type: 'DEVICE_CHANGE', target: 'background', devices });

    for (const view of sessions.list()) {
      if (!deviceStillAvailable(devices, view.outputDeviceId)) {
        const updated = await sessions.markDeviceUnavailable(
          view.tabId,
          `Selected output device disappeared: ${view.outputDeviceLabel || view.outputDeviceId}`,
        );
        if (updated) {
          await notifyBackground({ type: 'SESSION_UPDATED', target: 'background', session: updated });
        }
      } else if (view.status === 'device_unavailable') {
        const device = findDevice(devices, view.outputDeviceId);
        try {
          const restored = await sessions.changeOutput(
            view.tabId,
            view.outputDeviceId,
            device?.label || view.outputDeviceLabel,
          );
          await notifyBackground({ type: 'SESSION_UPDATED', target: 'background', session: restored });
          log.info('Restored route after device reconnect', view.tabId);
        } catch (err) {
          log.warn('Could not restore route after reconnect', err);
        }
      }
    }
  } catch (err) {
    log.error('devicechange handler failed', err);
  }
}

navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  log.info('devicechange event');
  void handleDeviceChange();
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isMessage(message) || message.target !== 'offscreen') {
    return;
  }

  void (async () => {
    try {
      switch (message.type) {
        case 'PING': {
          sendResponse({ type: 'PONG', target: 'background' });
          break;
        }
        case 'ENUMERATE_DEVICES': {
          const result = await enumerateWithOptionalUnlock(false);
          sendResponse({
            type: 'DEVICES',
            target: 'background',
            devices: result.devices,
            labelsLikelyLocked: result.labelsLikelyLocked,
          });
          break;
        }
        case 'ENSURE_DEVICE_ACCESS': {
          // Called after the user granted permission in the popup — unlock this context once.
          const result = await enumerateWithOptionalUnlock(true);
          sendResponse({
            type: 'DEVICES',
            target: 'background',
            devices: result.devices,
            labelsLikelyLocked: result.labelsLikelyLocked,
          });
          break;
        }
        case 'START_SESSION': {
          const view = await sessions.start({
            tabId: message.tabId,
            streamId: message.streamId,
            tabUrl: message.tabUrl,
            title: message.title,
            outputDeviceId: message.outputDeviceId,
            outputDeviceLabel: message.outputDeviceLabel,
          });
          await notifyBackground({ type: 'SESSION_UPDATED', target: 'background', session: view });
          sendResponse({ ok: true, session: view });
          break;
        }
        case 'STOP_SESSION': {
          await sessions.stop(message.tabId);
          await notifyBackground({ type: 'SESSION_REMOVED', target: 'background', tabId: message.tabId });
          sendResponse({ ok: true });
          break;
        }
        case 'SET_SESSION_SINK': {
          const view = await sessions.changeOutput(
            message.tabId,
            message.outputDeviceId,
            message.outputDeviceLabel,
          );
          await notifyBackground({ type: 'SESSION_UPDATED', target: 'background', session: view });
          sendResponse({ ok: true, session: view });
          break;
        }
        case 'GET_SESSIONS': {
          const list: TabAudioSessionView[] = sessions.list();
          sendResponse({ type: 'SESSIONS', target: 'background', sessions: list });
          break;
        }
        default:
          sendResponse({
            ok: false,
            error: `Unhandled offscreen message: ${(message as ExtensionMessage).type}`,
          });
      }
    } catch (err) {
      const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      log.error(error);
      if (message.type === 'START_SESSION') {
        await notifyBackground({
          type: 'SESSION_ERROR',
          target: 'background',
          tabId: message.tabId,
          error,
        });
      }
      sendResponse({ ok: false, error });
    }
  })();

  return true; // async response
});
