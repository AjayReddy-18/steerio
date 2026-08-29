import type { AudioDevice, RoutingPreferences, TabAudioSessionView } from '../types/index.js';

export type MessageTarget = 'background' | 'offscreen' | 'popup';

export type ExtensionMessage =
  | { type: 'GET_STATE'; target: 'background' }
  | {
      type: 'STATE';
      target: 'popup' | 'background';
      devices: AudioDevice[];
      sessions: TabAudioSessionView[];
      prefs: RoutingPreferences;
      setSinkIdSupported: boolean;
      labelsLikelyLocked: boolean;
      deviceAccessReady: boolean;
    }
  | { type: 'REFRESH_DEVICES'; target: 'background' }
  | { type: 'ENSURE_DEVICE_ACCESS'; target: 'background' | 'offscreen' }
  | { type: 'MARK_DEVICE_ACCESS_READY'; target: 'background' }
  | {
      type: 'DEVICES';
      target: 'background' | 'popup' | 'offscreen';
      devices: AudioDevice[];
      labelsLikelyLocked: boolean;
      error?: string;
    }
  | { type: 'ENUMERATE_DEVICES'; target: 'offscreen' }
  | { type: 'CAPTURE_TAB'; target: 'background'; tabId: number; outputDeviceId: string }
  | { type: 'STOP_TAB'; target: 'background'; tabId: number }
  | { type: 'CHANGE_OUTPUT'; target: 'background'; tabId: number; outputDeviceId: string }
  | {
      type: 'START_SESSION';
      target: 'offscreen';
      tabId: number;
      streamId: string;
      tabUrl: string;
      title: string;
      outputDeviceId: string;
      outputDeviceLabel: string;
    }
  | { type: 'STOP_SESSION'; target: 'offscreen'; tabId: number }
  | {
      type: 'SET_SESSION_SINK';
      target: 'offscreen';
      tabId: number;
      outputDeviceId: string;
      outputDeviceLabel: string;
    }
  | { type: 'SESSION_UPDATED'; target: 'background'; session: TabAudioSessionView }
  | { type: 'SESSION_REMOVED'; target: 'background'; tabId: number }
  | { type: 'SESSION_ERROR'; target: 'background'; tabId: number; error: string }
  | { type: 'GET_SESSIONS'; target: 'offscreen' }
  | { type: 'SESSIONS'; target: 'background'; sessions: TabAudioSessionView[] }
  | { type: 'SAVE_PREF'; target: 'background'; domain: string; outputDeviceId: string }
  | { type: 'CLEAR_PREF'; target: 'background'; domain: string }
  | { type: 'OPEN_PERMISSION_PAGE'; target: 'background'; auto?: boolean }
  | { type: 'OPEN_SINK_TEST'; target: 'background' }
  | { type: 'PERMISSION_FLOW_RESULT'; target: 'background'; ok: boolean; error?: string }
  | { type: 'DEVICE_CHANGE'; target: 'background'; devices: AudioDevice[] }
  | { type: 'PING'; target: 'offscreen' | 'background' }
  | { type: 'PONG'; target: 'background' | 'offscreen' | 'popup' };

export function isMessage(value: unknown): value is ExtensionMessage {
  return Boolean(value && typeof value === 'object' && 'type' in value && 'target' in value);
}

export async function sendMessage<T extends ExtensionMessage>(
  message: T,
): Promise<unknown> {
  return chrome.runtime.sendMessage(message);
}
