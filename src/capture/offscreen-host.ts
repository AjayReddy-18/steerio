import { log } from '../shared/logger.js';

const OFFSCREEN_PATH = 'offscreen.html';
let creating: Promise<void> | null = null;

async function hasOffscreen(): Promise<boolean> {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const getContexts = (
    chrome.runtime as typeof chrome.runtime & {
      getContexts?: (filter: {
        contextTypes?: string[];
        documentUrls?: string[];
      }) => Promise<Array<{ contextType: string }>>;
    }
  ).getContexts;

  if (typeof getContexts === 'function') {
    const existing = await getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    return existing.length > 0;
  }

  // ServiceWorkerGlobalScope.clients
  const swClients = (
    globalThis as unknown as {
      clients?: { matchAll: () => Promise<Array<{ url: string }>> };
    }
  ).clients;
  if (swClients) {
    const clientsList = await swClients.matchAll();
    return clientsList.some((c: { url: string }) => c.url === offscreenUrl);
  }
  return false;
}

async function waitUntilOffscreenReady(attempts = 20): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'PING',
        target: 'offscreen',
      })) as { type?: string } | undefined;
      if (response?.type === 'PONG') {
        log.info('Offscreen document responded to PING');
        return;
      }
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Offscreen document did not become ready in time');
}

export async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreen()) {
    await waitUntilOffscreenReady(5);
    return;
  }

  if (creating) {
    await creating;
    await waitUntilOffscreenReady();
    return;
  }

  log.info('Creating offscreen document');
  const createDocument = chrome.offscreen.createDocument as (parameters: {
    url: string;
    reasons: string[];
    justification: string;
  }) => Promise<void>;

  creating = createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification:
      'Capture tab audio via tabCapture and play it through AudioContext.setSinkId to selected output devices',
  });

  try {
    await creating;
    await waitUntilOffscreenReady();
    log.info('Offscreen document ready');
  } finally {
    creating = null;
  }
}
