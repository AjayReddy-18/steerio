import { log } from '../shared/logger.js';
import { applySinkId, createRoutedAudioContext, ensureRunning } from '../audio/sink.js';
import type { TabAudioSession, TabAudioSessionView } from '../types/index.js';
import { toSessionView } from '../types/index.js';

/**
 * Per-tab audio pipeline (lives ONLY in the offscreen document):
 * MediaStream (tabCapture) → MediaStreamAudioSourceNode → AudioContext → setSinkId(device)
 *
 * Critical Chrome behavior: capturing a tab mutes its original playback.
 * Connecting the stream to AudioContext.destination is required for the user to hear audio.
 */
export class SessionManager {
  private sessions = new Map<number, TabAudioSession>();

  get(tabId: number): TabAudioSession | undefined {
    return this.sessions.get(tabId);
  }

  list(): TabAudioSessionView[] {
    return [...this.sessions.values()].map(toSessionView);
  }

  async start(params: {
    tabId: number;
    streamId: string;
    tabUrl: string;
    title: string;
    outputDeviceId: string;
    outputDeviceLabel: string;
  }): Promise<TabAudioSessionView> {
    const { tabId, streamId, tabUrl, title, outputDeviceId, outputDeviceLabel } = params;

    log.info('Capturing tab', tabId, tabUrl);

    // Tear down existing session for this tab if any
    if (this.sessions.has(tabId)) {
      log.warn('Replacing existing session for tab', tabId);
      await this.stop(tabId);
    }

    let mediaStream: MediaStream;
    try {
      // Chrome-specific constraints for tabCapture stream IDs (MV3 / offscreen).
      // `mandatory` / chromeMediaSource* are Chromium extensions, not in standard typings.
      const constraints = {
        audio: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: streamId,
          },
        },
        video: false,
      };
      mediaStream = await navigator.mediaDevices.getUserMedia(
        constraints as unknown as MediaStreamConstraints,
      );
      log.info('Capture successful', {
        tabId,
        tracks: mediaStream.getAudioTracks().map((t) => ({
          label: t.label,
          enabled: t.enabled,
          muted: t.muted,
          readyState: t.readyState,
        })),
      });
    } catch (err) {
      const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      log.error('tabCapture / getUserMedia failed:', error);
      throw new Error(`tabCapture failed: ${error}`);
    }

    const { context, sink } = await createRoutedAudioContext(outputDeviceId);
    await ensureRunning(context);

    const sourceNode = context.createMediaStreamSource(mediaStream);
    sourceNode.connect(context.destination);

    log.info('Output device:', outputDeviceLabel || outputDeviceId || '(default)');
    log.info('AudioContext state:', context.state);
    if (sink.ok) {
      log.info('setSinkId successful');
    } else {
      log.error('setSinkId failed:', sink.error);
    }

    const now = Date.now();
    const session: TabAudioSession = {
      tabId,
      tabUrl,
      title,
      outputDeviceId,
      outputDeviceLabel,
      mediaStream,
      audioContext: context,
      sourceNode,
      status: sink.ok ? 'routing' : 'error',
      error: sink.ok ? undefined : sink.error,
      sinkIdSupported: sink.supported,
      setSinkIdOk: sink.ok,
      createdAt: now,
      updatedAt: now,
    };

    // Track ended / device loss
    for (const track of mediaStream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        log.warn('MediaStreamTrack ended for tab', tabId);
        void this.handleTrackEnded(tabId);
      });
    }

    this.sessions.set(tabId, session);
    return toSessionView(session);
  }

  async changeOutput(
    tabId: number,
    outputDeviceId: string,
    outputDeviceLabel: string,
  ): Promise<TabAudioSessionView> {
    const session = this.sessions.get(tabId);
    if (!session) {
      throw new Error(`No active session for tab ${tabId}`);
    }

    log.info('Changing output for tab', tabId, '→', outputDeviceLabel || outputDeviceId);
    const sink = await applySinkId(session.audioContext, outputDeviceId);
    session.outputDeviceId = outputDeviceId;
    session.outputDeviceLabel = outputDeviceLabel;
    session.setSinkIdOk = sink.ok;
    session.sinkIdSupported = sink.supported;
    session.updatedAt = Date.now();

    if (sink.ok) {
      session.status = 'routing';
      session.error = undefined;
      log.info('setSinkId successful');
    } else {
      session.status = 'error';
      session.error = sink.error;
      log.error('setSinkId failed:', sink.error);
    }

    return toSessionView(session);
  }

  async markDeviceUnavailable(tabId: number, reason: string): Promise<TabAudioSessionView | null> {
    const session = this.sessions.get(tabId);
    if (!session) return null;
    session.status = 'device_unavailable';
    session.error = reason;
    session.updatedAt = Date.now();
    log.warn('Device unavailable for tab', tabId, reason);
    return toSessionView(session);
  }

  async stop(tabId: number): Promise<void> {
    const session = this.sessions.get(tabId);
    if (!session) return;

    log.info('Stopping session for tab', tabId);
    try {
      session.sourceNode.disconnect();
    } catch {
      // already disconnected
    }

    for (const track of session.mediaStream.getTracks()) {
      try {
        track.stop();
      } catch (err) {
        log.warn('Error stopping track', err);
      }
    }

    try {
      await session.audioContext.close();
    } catch (err) {
      log.warn('Error closing AudioContext', err);
    }

    this.sessions.delete(tabId);
    log.info('Session removed for tab', tabId);
  }

  async stopAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    for (const id of ids) {
      await this.stop(id);
    }
  }

  private async handleTrackEnded(tabId: number): Promise<void> {
    const session = this.sessions.get(tabId);
    if (!session) return;
    session.status = 'stopped';
    session.error = 'MediaStreamTrack ended (capture stopped or tab navigated/closed)';
    session.updatedAt = Date.now();
    await this.stop(tabId);
  }
}
