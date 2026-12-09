// Small shared hooks for the productivity apps: element size, scroll-based
// windowing for long lists and a bounded cache of object URLs for thumbnails.
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { vfs, type VNode } from '../../core/storage/vfs';

export function useElementSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function useScrollTop(ref: RefObject<HTMLElement | null>): number {
  const [top, setTop] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setTop(el.scrollTop);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ref]);
  return top;
}

/** Visible row window for a fixed row height. */
export function windowRange(count: number, rowH: number, scrollTop: number, viewH: number, overscan = 6) {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + Math.max(viewH, rowH)) / rowH) + overscan);
  return { start, end, padTop: start * rowH, padBottom: Math.max(0, (count - end) * rowH) };
}

// ---- object URL cache -------------------------------------------------------

const MAX_URLS = 160;
const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

function keyOf(n: VNode) {
  return `${n.id}:${n.modified}:${n.size}`;
}

/** Object URL for a VFS file, cached (LRU) and revoked when evicted. */
export function blobUrl(path: string, n: VNode): Promise<string | null> {
  const key = keyOf(n);
  const hit = urls.get(key);
  if (hit) {
    urls.delete(key);
    urls.set(key, hit);
    return Promise.resolve(hit);
  }
  let p = pending.get(key);
  if (!p) {
    p = vfs
      .readBlob(path)
      .then((b) => {
        const u = URL.createObjectURL(b);
        urls.set(key, u);
        while (urls.size > MAX_URLS) {
          const [k, old] = urls.entries().next().value as [string, string];
          urls.delete(k);
          URL.revokeObjectURL(old);
        }
        return u;
      })
      .catch(() => null)
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

/** React hook: object URL for a file (null while loading or for missing files). */
export function useBlobUrl(path: string | null, n: VNode | null, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const key = n ? keyOf(n) : '';
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (!path || !n || !enabled) return;
    void blobUrl(path, n).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, enabled]);
  return url;
}
