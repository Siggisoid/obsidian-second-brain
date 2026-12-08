import { platformStore, type PlatformState } from '../core/platform';
import { useStore } from '../core/store';

export function usePlatform(): PlatformState {
  return useStore(platformStore);
}
