// AIR Draw: drawing in the air, in 2D on a canvas and in 3D space.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { choiceDialog } from '../../core/dialogs';
import { extOf } from '../../core/util';
import { setCloseGuard, setWindowTitle, useIsFocused } from '../../shell/wm';
import { Segmented } from '../../ui';
import type { AppProps } from '../types';
import { HandBar, useMinimized } from './airkit';
import { Draw2D, type DocApi, type DocState } from './Draw2D';
import './airdraw.css';

const Draw3D = lazy(() => import('./Draw3D').then((m) => ({ default: m.Draw3D })));

type Mode = '2d' | '3d';

export default function AirDrawApp({ winId, args, argsRev }: AppProps) {
  const initial: Mode = args?.path && extOf(args.path) === '.idraw3d' ? '3d' : '2d';
  const [mode, setMode] = useState<Mode>(initial);
  const [loaded3d, setLoaded3d] = useState(initial === '3d');
  const [st2, setSt2] = useState<DocState>({ dirty: false, name: 'Neue Zeichnung' });
  const [st3, setSt3] = useState<DocState>({ dirty: false, name: 'Neue 3D-Zeichnung' });
  const [open2, setOpen2] = useState<{ path: string; rev: number } | null>(null);
  const [open3, setOpen3] = useState<{ path: string; rev: number } | null>(null);
  const api2 = useRef<DocApi>(null);
  const api3 = useRef<DocApi>(null);
  const minimized = useMinimized(winId);
  const focused = useIsFocused(winId);

  // Files opened from the Files app or the launcher.
  useEffect(() => {
    const path = args?.path;
    if (args?.mode === '3d' || args?.mode === '2d') {
      if (args.mode === '3d') setLoaded3d(true);
      setMode(args.mode);
    }
    if (!path) return;
    const rev = argsRev ?? 0;
    if (extOf(path) === '.idraw3d') {
      setLoaded3d(true);
      setMode('3d');
      setOpen3({ path, rev });
    } else if (extOf(path) === '.idraw') {
      setMode('2d');
      setOpen2({ path, rev });
    }
  }, [args?.path, args?.mode, argsRev]);

  const switchMode = (m: Mode) => {
    if (m === '3d') setLoaded3d(true);
    setMode(m);
  };

  const cur = mode === '2d' ? st2 : st3;
  useEffect(() => {
    setWindowTitle(winId, `AIR Draw ${mode.toUpperCase()} - ${cur.name}${cur.dirty ? ' *' : ''}`);
  }, [winId, mode, cur.name, cur.dirty]);

  const guard = useCallback(async () => {
    const dirty = [api2.current, api3.current].filter((a): a is DocApi => !!a && a.isDirty());
    if (!dirty.length) return true;
    const r = await choiceDialog({
      title: 'Ungespeicherte Zeichnung',
      message: 'Möchtest du deine Änderungen speichern, bevor AIR Draw geschlossen wird?',
      tone: 'warn',
      buttons: [
        { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
        { label: 'Verwerfen', value: 'discard', variant: 'danger' },
        { label: 'Speichern', value: 'save', variant: 'primary' },
      ],
    });
    if (r === 'discard') return true;
    if (r !== 'save') return false;
    for (const a of dirty) if (!(await a.save())) return false;
    return true;
  }, []);
  useEffect(() => {
    setCloseGuard(winId, guard);
    return () => setCloseGuard(winId, null);
  }, [winId, guard]);

  return (
    <div className="app-root adr-root">
      <div className="adr-top">
        <Segmented
          value={mode}
          onChange={switchMode}
          label="Modus"
          options={[
            { value: '2d', label: '2D', icon: 'brush' },
            { value: '3d', label: '3D', icon: 'cube' },
          ]}
        />
        <HandBar hint={mode === '2d' ? 'Pinch = zeichnen' : 'Pinch = zeichnen, zwei Hände = drehen'} />
      </div>
      <Draw2D ref={api2} active={mode === '2d'} paused={minimized} focused={focused} openPath={open2} onState={setSt2} />
      {loaded3d && (
        <Suspense fallback={<div className="adr-loading">3D-Raum wird geladen...</div>}>
          <Draw3D ref={api3} active={mode === '3d'} paused={minimized} focused={focused} openPath={open3} onState={setSt3} />
        </Suspense>
      )}
    </div>
  );
}
