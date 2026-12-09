// AIR Control inspector: properties of the selected panel or widget, and the
// assignment of registry actions with their parameters.
import { useMemo } from 'react';
import { actionsVersion, getAction, listActions, type ActionDef, type ActionParam } from '../../core/actions';
import { useStore } from '../../core/store';
import { allApps } from '../registry';
import { Button, Field, Select, Swatches, Toggle } from '../../ui';
import { KIND_LABEL, type ControlLayout, type Panel, type Params, type Widget } from './layout';

const COLORS = ['#4f8cff', '#9b6bff', '#e86bff', '#ec4899', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee', '#ffffff'];

function NumberInput({ value, onChange, label, step = 1 }: { value: number | undefined; onChange: (v: number) => void; label: string; step?: number }) {
  return (
    <Field label={label}>
      <input
        className="ui-input"
        type="number"
        step={step}
        value={value ?? ''}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(n)) onChange(n);
        }}
      />
    </Field>
  );
}

/** Editor for fixed action parameters. */
export function ParamEditor({ def, values, onChange, exclude = [] }: { def: ActionDef; values: Params; onChange: (p: Params) => void; exclude?: string[] }) {
  const params = (def.params ?? []).filter((p) => !exclude.includes(p.name));
  if (!params.length) return <div className="ui-hint">Keine weiteren Parameter.</div>;
  const set = (p: ActionParam, v: string | number | boolean | undefined) => {
    const next = { ...values };
    if (v === undefined || v === '') delete next[p.name];
    else next[p.name] = v;
    onChange(next);
  };
  return (
    <div className="actl-params">
      {params.map((p) => {
        const label = `${p.name}${p.required ? ' *' : ''}`;
        const cur = values[p.name];
        if (def.id === 'system.openApp' && p.name === 'app') {
          return (
            <Select
              key={p.name}
              label="App *"
              value={String(cur ?? '')}
              onChange={(v) => set(p, v)}
              options={[{ value: '', label: 'App wählen...' }, ...allApps().filter((a) => !a.hidden).map((a) => ({ value: a.id, label: a.name }))]}
            />
          );
        }
        if (p.enum) {
          return (
            <Select
              key={p.name}
              label={label}
              value={String(cur ?? '')}
              onChange={(v) => set(p, v)}
              options={[{ value: '', label: '(nicht gesetzt)' }, ...p.enum.map((e) => ({ value: e, label: e }))]}
            />
          );
        }
        if (p.type === 'boolean') {
          return (
            <div key={p.name} className="ui-field">
              <Toggle checked={cur === true} onChange={(v) => set(p, v)} label={`${label}: ${p.description}`} />
            </div>
          );
        }
        if (p.type === 'number') {
          return (
            <Field key={p.name} label={label} hint={p.description}>
              <input
                className="ui-input"
                type="number"
                value={typeof cur === 'number' ? cur : ''}
                onChange={(e) => set(p, e.target.value === '' ? undefined : Number(e.target.value))}
              />
            </Field>
          );
        }
        return (
          <Field key={p.name} label={label} hint={p.description}>
            <input className="ui-input" value={typeof cur === 'string' ? cur : cur === undefined ? '' : String(cur)} onChange={(e) => set(p, e.target.value)} />
          </Field>
        );
      })}
    </div>
  );
}

function ActionSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const ver = useStore(actionsVersion, (s) => s.v);
  const options = useMemo(
    () => [
      { value: '', label: 'Keine Aktion' },
      ...listActions()
        .filter((a) => a.userVisible !== false)
        .map((a) => ({ value: a.id, label: `${a.title} (${a.id})` })),
    ],
    [ver],
  );
  const known = !value || options.some((o) => o.value === value);
  return (
    <Select
      label="Aktion"
      value={value}
      onChange={onChange}
      options={known ? options : [...options, { value, label: `${value} (nicht verfügbar)` }]}
    />
  );
}

export function WidgetInspector({
  w,
  onChange,
  onRun,
  onDuplicate,
  onDelete,
}: {
  w: Widget;
  onChange: (patch: Partial<Widget>) => void;
  onRun: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const def = w.action ? getAction(w.action) : undefined;
  const numParams = (def?.params ?? []).filter((p) => p.type === 'number').map((p) => p.name);
  const setAction = (id: string) => {
    const d = id ? getAction(id) : undefined;
    const nums = (d?.params ?? []).filter((p) => p.type === 'number').map((p) => p.name);
    onChange({
      action: id,
      params: {},
      onParams: w.kind === 'toggle' ? {} : undefined,
      param: w.kind === 'slider' || w.kind === 'xy' ? nums[0] : undefined,
      paramY: w.kind === 'xy' ? nums[1] : undefined,
      label: w.label === KIND_LABEL[w.kind] && d ? d.title.slice(0, 40) : w.label,
    });
  };
  return (
    <div className="actl-insp-body">
      <div className="actl-insp-kind">{KIND_LABEL[w.kind]}</div>
      <Field label="Beschriftung">
        <input className="ui-input" value={w.label} maxLength={60} onChange={(e) => onChange({ label: e.target.value })} />
      </Field>
      <div className="ui-field">
        <span className="ui-label">Farbe</span>
        <Swatches value={w.color} onChange={(c) => onChange({ color: c })} colors={COLORS} />
      </div>
      {w.kind === 'slider' && <Toggle checked={!!w.vertical} onChange={(v) => onChange({ vertical: v, w: w.h, h: w.w })} label="Senkrecht" />}
      <ActionSelect value={w.action} onChange={setAction} />
      {w.action && !def && <div className="actl-warn">Diese Aktion ist gerade nicht registriert (App nicht installiert?).</div>}
      {def && <div className="ui-hint">{def.description}</div>}
      {def?.critical && <div className="actl-warn">Kritische Aktion: Jede Ausführung aus AIR Control muss bestätigt werden.</div>}
      {def && w.kind === 'button' && <ParamEditor def={def} values={w.params} onChange={(params) => onChange({ params })} />}
      {def && w.kind === 'toggle' && (
        <>
          <div className="actl-sub">Wenn eingeschaltet</div>
          <ParamEditor def={def} values={w.onParams ?? {}} onChange={(onParams) => onChange({ onParams })} />
          <div className="actl-sub">Wenn ausgeschaltet</div>
          <ParamEditor def={def} values={w.params} onChange={(params) => onChange({ params })} />
        </>
      )}
      {def && (w.kind === 'slider' || w.kind === 'xy') && (
        <>
          {numParams.length ? (
            <>
              <Select
                label={w.kind === 'xy' ? 'X-Wert an Parameter' : 'Wert an Parameter'}
                value={w.param ?? ''}
                onChange={(v) => onChange({ param: v || undefined })}
                options={[{ value: '', label: '(keiner)' }, ...numParams.map((n) => ({ value: n, label: n }))]}
              />
              <div className="actl-row3">
                <NumberInput label="Min" value={w.min ?? 0} onChange={(v) => onChange({ min: v })} />
                <NumberInput label="Max" value={w.max ?? 100} onChange={(v) => onChange({ max: v })} />
                <NumberInput label="Schritt" value={w.step ?? 1} step={0.01} onChange={(v) => onChange({ step: v })} />
              </div>
              {w.kind === 'xy' && (
                <>
                  <Select
                    label="Y-Wert an Parameter"
                    value={w.paramY ?? ''}
                    onChange={(v) => onChange({ paramY: v || undefined })}
                    options={[{ value: '', label: '(keiner)' }, ...numParams.map((n) => ({ value: n, label: n }))]}
                  />
                  <div className="actl-row3">
                    <NumberInput label="Min Y" value={w.minY ?? w.min ?? 0} onChange={(v) => onChange({ minY: v })} />
                    <NumberInput label="Max Y" value={w.maxY ?? w.max ?? 100} onChange={(v) => onChange({ maxY: v })} />
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="actl-warn">Diese Aktion hat keinen Zahlen-Parameter. Regler senden dann nur die festen Werte.</div>
          )}
          <ParamEditor def={def} values={w.params} onChange={(params) => onChange({ params })} exclude={[w.param ?? '', w.paramY ?? '']} />
        </>
      )}
      <div className="actl-insp-actions">
        <Button size="sm" icon="play" onClick={onRun} disabled={!def}>
          Testen
        </Button>
        <Button size="sm" icon="copy" onClick={onDuplicate}>
          Duplizieren
        </Button>
        <Button size="sm" icon="trash" variant="danger" onClick={onDelete}>
          Entfernen
        </Button>
      </div>
    </div>
  );
}

export function PanelInspector({ p, onChange, onFit, onDelete }: { p: Panel; onChange: (patch: Partial<Panel>) => void; onFit: () => void; onDelete: () => void }) {
  return (
    <div className="actl-insp-body">
      <div className="actl-insp-kind">Panel</div>
      <Field label="Name">
        <input className="ui-input" value={p.name} maxLength={60} onChange={(e) => onChange({ name: e.target.value })} />
      </Field>
      <div className="ui-field">
        <span className="ui-label">Farbe</span>
        <Swatches value={p.color} onChange={(c) => onChange({ color: c })} colors={COLORS} />
      </div>
      <div className="ui-hint">{p.widgets.length} Elemente. Elemente fügst du oben über die Plus-Knöpfe hinzu.</div>
      <div className="actl-insp-actions">
        <Button size="sm" icon="maximize" onClick={onFit}>
          Größe anpassen
        </Button>
        <Button size="sm" icon="trash" variant="danger" onClick={onDelete}>
          Panel entfernen
        </Button>
      </div>
    </div>
  );
}

export function LayoutInspector({ layout, onRename }: { layout: ControlLayout; onRename: (name: string) => void }) {
  return (
    <div className="actl-insp-body">
      <div className="actl-insp-kind">Layout</div>
      <Field label="Name des Layouts">
        <input className="ui-input" value={layout.name} maxLength={80} onChange={(e) => onRename(e.target.value)} />
      </Field>
      <div className="ui-hint">
        Wähle ein Panel oder Element aus, um es zu bearbeiten. Ziehen verschiebt, die Ecke unten rechts ändert die Größe. Im Modus "Bedienen" lösen Klick, Tippen oder ein Pinch mit der Hand die
        zugewiesenen Aktionen aus.
      </div>
    </div>
  );
}
