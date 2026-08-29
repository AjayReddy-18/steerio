/** Session view helpers (serializable mirror; live pipelines live in offscreen). */

import type { TabAudioSessionView } from '../types/index.js';

export class SessionViewStore {
  private views = new Map<number, TabAudioSessionView>();

  set(view: TabAudioSessionView): void {
    this.views.set(view.tabId, view);
  }

  get(tabId: number): TabAudioSessionView | undefined {
    return this.views.get(tabId);
  }

  delete(tabId: number): void {
    this.views.delete(tabId);
  }

  clear(): void {
    this.views.clear();
  }

  list(): TabAudioSessionView[] {
    return [...this.views.values()];
  }

  has(tabId: number): boolean {
    return this.views.has(tabId);
  }
}
