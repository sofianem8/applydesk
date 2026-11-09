import type { BoussoleApi } from '@shared/types';
import { createMockApi } from './mock/mockApi';

declare global {
  interface Window {
    boussole?: BoussoleApi;
  }
}

/** In Electron the preload exposes window.boussole; in a plain browser (design/dev) a mock takes over. */
export const api: BoussoleApi = window.boussole ?? createMockApi();
export const isMock = !window.boussole;
