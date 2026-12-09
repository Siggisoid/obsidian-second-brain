// 3D Studio UI (milestone placeholder, replaced by the full layout).
import { useEffect, useRef } from 'react';
import type { AppProps } from '../types';
import { SceneView } from './view';

export default function App(_props: AppProps) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const v = new SceneView(host.current);
    return () => v.dispose();
  }, []);
  return <div ref={host} style={{ position: 'absolute', inset: 0 }} />;
}
