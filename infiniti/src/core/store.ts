// Minimal reactive store (own system instead of a state library).
import { useRef, useSyncExternalStore } from 'react';
import { shallowEqual } from './util';

export interface Store<T extends object> {
  get(): T;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void;
  replace(next: T): void;
  subscribe(fn: (s: T) => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const subs = new Set<(s: T) => void>();
  const emit = () => {
    for (const fn of [...subs]) fn(state);
  };
  return {
    get: () => state,
    set(patch) {
      const p = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...p };
      emit();
    },
    replace(next) {
      state = next;
      emit();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/**
 * Subscribe a component to a slice of a store. The selector result is
 * compared shallowly, so selectors may return small objects or arrays.
 */
export function useStore<T extends object, S = T>(store: Store<T>, selector?: (s: T) => S): S {
  const sel = (selector ?? ((s: T) => s as unknown as S)) as (s: T) => S;
  const cache = useRef<{ value: S; has: boolean }>({ value: undefined as S, has: false });
  const getSnapshot = () => {
    const next = sel(store.get());
    if (cache.current.has && shallowEqual(cache.current.value, next)) return cache.current.value;
    cache.current = { value: next, has: true };
    return next;
  };
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
