import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { resetDatabaseForTests } from '../lib/offline/db';
import { useSync } from '../lib/offline/sync';
import { useNetwork } from '../stores/network';
import { defaultProfile, useProfile } from '../stores/settings';

// jsdom lacks modal dialogs and matchMedia; these stand-ins follow the browser behaviour we use.
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  if (!this.open) return;
  this.open = false;
  this.dispatchEvent(new Event('close'));
};
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }) as Partial<MediaQueryList> as MediaQueryList;
Element.prototype.scrollIntoView = () => undefined;

beforeEach(() => {
  // A fresh, empty IndexedDB and network state for every test.
  globalThis.indexedDB = new IDBFactory();
  resetDatabaseForTests();
  useNetwork.setState({ demo: 'online', browserOnline: true, serverReachable: true });
  useSync.setState({ pending: 0, syncing: false, version: 0 });
  // Most tests start as a returning learner; onboarding has its own tests.
  useProfile.setState({ ...defaultProfile, onboarded: true });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});
