// Scene outliner: object hierarchy with selection, visibility, renaming,
// drag-and-drop parenting and a context menu.
import { useState } from 'react';
import { Icon, openContextMenu } from '../../ui';
import { childrenOf, type ObjType, type SObject } from './model';
import { convertToMesh, groupSelected, parentTo, renameObject, setActiveCamera, toggleVisibility, ungroup } from './ops';
import { deleteSelected, duplicateSelected, select, studio, useStudio } from './store';

export const TYPE_ICON: Record<ObjType, string> = {
  mesh: 'cube',
  light: 'sun',
  camera: 'camera',
  empty: 'target',
  curve: 'pen',
  text: 'edit',
  armature: 'user',
  particles: 'sparkle',
};

export const TYPE_LABEL: Record<ObjType, string> = {
  mesh: 'Mesh',
  light: 'Licht',
  camera: 'Kamera',
  empty: 'Leeres Objekt',
  curve: 'Kurve',
  text: 'Text',
  armature: 'Skelett',
  particles: 'Partikel',
};

export function Outliner() {
  const objects = useStudio((s) => s.doc.objects);
  const doc = useStudio((s) => s.doc);
  const selected = useStudio((s) => s.selected);
  const mode = useStudio((s) => s.mode);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const active = selected[selected.length - 1];
  const locked = mode === 'edit' || mode === 'sculpt';

  const menu = (e: React.MouseEvent, o: SObject) => {
    if (!selected.includes(o.id)) select([o.id]);
    openContextMenu(e, [
      { label: 'Umbenennen', icon: 'edit', onSelect: () => setRenaming(o.id) },
      { label: 'Duplizieren', icon: 'copy', shortcut: 'Umschalt+D', onSelect: () => duplicateSelected() },
      { label: o.visible ? 'Ausblenden' : 'Einblenden', icon: o.visible ? 'eyeOff' : 'eye', shortcut: 'H', onSelect: () => toggleVisibility([o.id]) },
      { label: 'Gruppieren', icon: 'layers', shortcut: 'Strg+G', onSelect: () => groupSelected() },
      { label: 'Gruppe auflösen', icon: 'layers', disabled: !objects.some((x) => x.parent === o.id), onSelect: () => ungroup(o.id) },
      { label: 'Elternobjekt entfernen', icon: 'arrowUp', disabled: !o.parent, onSelect: () => parentTo([o.id], null) },
      { label: 'Als aktive Kamera', icon: 'camera', disabled: o.type !== 'camera' || doc.activeCamera === o.id, onSelect: () => setActiveCamera(o.id) },
      { label: 'In Mesh umwandeln', icon: 'cube', disabled: !(o.type === 'text' || o.type === 'curve' || (o.type === 'mesh' && !!o.geoNodes)), onSelect: () => convertToMesh(o.id) },
      { label: '', separator: true },
      { label: 'Löschen', icon: 'trash', danger: true, shortcut: 'X', onSelect: () => deleteSelected() },
    ]);
  };

  const row = (o: SObject, depth: number): React.ReactNode => {
    const kids = childrenOf(doc, o.id);
    const open = !collapsed.has(o.id);
    const sel = selected.includes(o.id);
    return (
      <li key={o.id}>
        <div
          className={`s3d-ol-row ${sel ? 'sel' : ''} ${active === o.id ? 'active' : ''} ${dropTarget === o.id ? 'drop' : ''} ${o.visible ? '' : 'hidden'}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={!locked && renaming !== o.id}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/x-s3d-obj', o.id);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('text/x-s3d-obj')) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(o.id);
          }}
          onDragLeave={() => setDropTarget((t) => (t === o.id ? null : t))}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(null);
            const id = e.dataTransfer.getData('text/x-s3d-obj');
            if (id && id !== o.id) {
              const ids = selected.includes(id) ? selected : [id];
              parentTo(ids.filter((x) => x !== o.id), o.id);
            }
          }}
          onClick={(e) => {
            if (locked) return;
            select([o.id], e.shiftKey || e.ctrlKey || e.metaKey);
          }}
          onDoubleClick={() => setRenaming(o.id)}
          onContextMenu={(e) => !locked && menu(e, o)}
        >
          {kids.length ? (
            <button
              type="button"
              className="s3d-ol-twist"
              aria-label={open ? 'Zuklappen' : 'Aufklappen'}
              onClick={(e) => {
                e.stopPropagation();
                const next = new Set(collapsed);
                if (open) next.add(o.id);
                else next.delete(o.id);
                setCollapsed(next);
              }}
            >
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
            </button>
          ) : (
            <span className="s3d-ol-twist" />
          )}
          <Icon name={TYPE_ICON[o.type]} size={14} className="s3d-ol-ico" />
          {renaming === o.id ? (
            <input
              className="s3d-ol-input"
              autoFocus
              defaultValue={o.name}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenaming(null);
              }}
              onBlur={(e) => {
                renameObject(o.id, e.target.value);
                setRenaming(null);
              }}
            />
          ) : (
            <span className="s3d-ol-name" title={`${TYPE_LABEL[o.type]}: ${o.name}`}>
              {o.name}
            </span>
          )}
          {o.type === 'camera' && doc.activeCamera === o.id && <span className="s3d-ol-badge" title="Aktive Kamera">aktiv</span>}
          {o.physics && <Icon name="bolt" size={12} className="s3d-ol-flag" />}
          <button
            type="button"
            className="s3d-ol-eye"
            aria-label={o.visible ? `${o.name} ausblenden` : `${o.name} einblenden`}
            title={o.visible ? 'Ausblenden' : 'Einblenden'}
            onClick={(e) => {
              e.stopPropagation();
              toggleVisibility([o.id]);
            }}
          >
            <Icon name={o.visible ? 'eye' : 'eyeOff'} size={14} />
          </button>
        </div>
        {kids.length > 0 && open && <ul>{kids.map((k) => row(k, depth + 1))}</ul>}
      </li>
    );
  };

  const roots = objects.filter((o) => !o.parent || !objects.some((p) => p.id === o.parent));
  return (
    <div
      className="s3d-outliner"
      onDragOver={(e) => e.dataTransfer.types.includes('text/x-s3d-obj') && e.preventDefault()}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('text/x-s3d-obj');
        setDropTarget(null);
        if (id) parentTo(selected.includes(id) ? selected : [id], null);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !locked) studio.set({ selected: [] });
      }}
    >
      <div className="s3d-panel-title">
        <span>Szene</span>
        <small>{objects.length} Objekte</small>
      </div>
      {objects.length ? <ul className="s3d-ol-tree">{roots.map((o) => row(o, 0))}</ul> : <p className="s3d-muted">Die Szene ist leer. Füge über "+" ein Objekt hinzu.</p>}
    </div>
  );
}
