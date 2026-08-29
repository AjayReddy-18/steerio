import { log } from '../shared/logger.js';

export interface TabSummary {
  tabId: number;
  title: string;
  url: string;
  audible: boolean;
  active: boolean;
  favIconUrl?: string;
}

export async function listRelevantTabs(): Promise<TabSummary[]> {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  return tabs
    .filter((t) => typeof t.id === 'number' && t.url && !t.url.startsWith('chrome://') && !t.url.startsWith('chrome-extension://'))
    .map((t) => ({
      tabId: t.id!,
      title: t.title || 'Untitled',
      url: t.url || '',
      audible: Boolean(t.audible),
      active: Boolean(t.active),
      favIconUrl: t.favIconUrl,
    }));
}

export async function getTab(tabId: number): Promise<chrome.tabs.Tab | undefined> {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    return undefined;
  }
}

export type TabLifecycleHandler = {
  onRemoved: (tabId: number) => void | Promise<void>;
  onUpdated: (tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => void | Promise<void>;
};

export function registerTabLifecycle(handler: TabLifecycleHandler): void {
  chrome.tabs.onRemoved.addListener((tabId) => {
    log.info('Tab closed', tabId);
    void handler.onRemoved(tabId);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'loading' || changeInfo.url) {
      log.info('Tab updated/navigated', { tabId, status: changeInfo.status, url: changeInfo.url || tab.url });
    }
    void handler.onUpdated(tabId, changeInfo, tab);
  });
}
