import { log } from '../shared/logger.js';

/**
 * Obtain a one-shot media stream ID for a tab (MV3).
 * MUST be called in response to a user gesture (popup button click).
 * The ID is redeemed in the offscreen document via getUserMedia.
 */
export async function getTabMediaStreamId(tabId: number): Promise<string> {
  log.info('Requesting media stream ID for tab', tabId);
  try {
    const getMediaStreamId = chrome.tabCapture.getMediaStreamId as (
      options?: { targetTabId?: number; consumerTabId?: number },
    ) => Promise<string>;

    const streamId = await getMediaStreamId({ targetTabId: tabId });
    if (!streamId) {
      throw new Error('getMediaStreamId returned empty stream ID');
    }
    log.info('Got media stream ID for tab', tabId);
    return streamId;
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error('tabCapture.getMediaStreamId failed:', error);
    throw new Error(`tabCapture.getMediaStreamId failed: ${error}`);
  }
}

export async function getCapturedTabs(): Promise<chrome.tabCapture.CaptureInfo[]> {
  const fn = chrome.tabCapture.getCapturedTabs as () => Promise<chrome.tabCapture.CaptureInfo[]>;
  return fn();
}
