import type { ApplyDeskApi } from '@shared/types';
import { createMockApi } from './mock/mockApi';

declare global {
  interface Window {
    applydesk?: ApplyDeskApi;
  }
}

/** In Electron the preload exposes window.applydesk; in a plain browser (design/dev) a mock takes over. */
export const api: ApplyDeskApi = window.applydesk ?? createMockApi();
export const isMock = !window.applydesk;
