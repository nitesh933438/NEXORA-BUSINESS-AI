import { useCallback, useSyncExternalStore } from 'react';
import {
  applyPWAUpdate,
  dismissPWAUpdateBanner,
  getPWAServerSnapshot,
  getPWAStateSnapshot,
  subscribePWAState,
  triggerPWAInstallPrompt,
} from '../lib/pwa.ts';

export function usePWA() {
  const state = useSyncExternalStore(
    subscribePWAState,
    getPWAStateSnapshot,
    getPWAServerSnapshot
  );

  const installApp = useCallback(async () => {
    return triggerPWAInstallPrompt();
  }, []);

  const applyUpdate = useCallback(() => {
    applyPWAUpdate();
  }, []);

  const dismissUpdate = useCallback(() => {
    dismissPWAUpdateBanner();
  }, []);

  return {
    ...state,
    installApp,
    applyUpdate,
    dismissUpdate,
  };
}
