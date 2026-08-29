/** Shared domain types for Tab Audio Router PoC */

export interface AudioDevice {
  deviceId: string;
  label: string;
  groupId: string;
  kind: 'audiooutput';
  /** True when label is empty/generic because permission not granted */
  labelUnavailable: boolean;
}

export type SessionStatus =
  | 'idle'
  | 'capturing'
  | 'routing'
  | 'device_unavailable'
  | 'error'
  | 'stopped';

/** Serializable session view (MediaStream/AudioContext live only in offscreen) */
export interface TabAudioSessionView {
  tabId: number;
  tabUrl: string;
  title: string;
  outputDeviceId: string;
  outputDeviceLabel: string;
  status: SessionStatus;
  error?: string;
  audioContextState?: AudioContextState | 'unknown';
  sinkIdSupported: boolean;
  setSinkIdOk?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Runtime session held inside the offscreen document */
export interface TabAudioSession {
  tabId: number;
  tabUrl: string;
  title: string;
  outputDeviceId: string;
  outputDeviceLabel: string;
  mediaStream: MediaStream;
  audioContext: AudioContext;
  sourceNode: MediaStreamAudioSourceNode;
  status: SessionStatus;
  error?: string;
  sinkIdSupported: boolean;
  setSinkIdOk?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Domain → preferred output deviceId (Phase 8) */
export interface RoutingRule {
  domain: string;
  outputDeviceId: string;
  updatedAt: number;
}

export type RoutingPreferences = Record<string, string>;

export function domainFromUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    return host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function toSessionView(session: TabAudioSession): TabAudioSessionView {
  return {
    tabId: session.tabId,
    tabUrl: session.tabUrl,
    title: session.title,
    outputDeviceId: session.outputDeviceId,
    outputDeviceLabel: session.outputDeviceLabel,
    status: session.status,
    error: session.error,
    audioContextState: session.audioContext.state,
    sinkIdSupported: session.sinkIdSupported,
    setSinkIdOk: session.setSinkIdOk,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}
