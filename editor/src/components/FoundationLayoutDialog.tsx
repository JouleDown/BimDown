import { typeLabel } from '../model/displayNames.ts';
import { takenIds } from '../model/takenIds.ts';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { idOnLevel } from '../model/ids.ts';
import { autoNumberCreated } from '../state/numbering.ts';
import type { CanonicalElement, PolygonElement } from '../model/elements.ts';
import { typesOfTable, typeValues, type ElementType } from '../model/types/catalog.ts';
import { starterTypes } from '../model/types/starter.ts';
import { capPilePositions, capSizeFor, capsUnderColumns, maxPileSpacing, padsUnderColumns, pileEdgeCheck, pilesInCap, PILE_COUNTS } from '../model/foundationLayout.ts';
import { getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { Button } from './ui/button';
import { Field, FormDialog } from './ui/dialog';
import { Input } from './ui/input';
import { Select, SelectTrigger, SelectContent, SelectItem } from './ui/select';
import { LengthInput } from './LengthInput.tsx';
import { toShown } from '../utils/displayUnit.ts';
import { lengthLimitOf } from '../utils/lengthText.ts';
import { cn } from '../lib/utils';
import { lengthOr } from '../annotation/geometry.ts';

const CELL = 'h-8 w-full tabular-nums';
const CUSTOM = '__custom__';

export type FoundationLayoutMode = 'pads' | 'piles' | 'caps';

/**
 * Batch foundations: pads under the selected columns (sized by a foundation
 * type, or typed sizes), or piles in the selected pile cap by count and
 * spacing (checked against the pile edge distance), or pile caps with
 * their piles under the selected columns. One undo step.
 */
export default function FoundationLayoutDialog({ mode, open, onClose }: { mode: FoundationLayoutMode; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const project = getProjectUnits(state), unit = shownUnitLabel(project);
  const upm = unitsPerMetreOf(getProjectUnits(state));
  const kind = mode === 'pads' ? 'pad' : 'pile';
  const piled = mode !== 'pads';
  // Project types of the kind; the starter ones when the project has none yet.
  const types: ElementType[] = useMemo(() => {
    const own = typesOfTable(state.project?.types, 'foundation_type').filter(x => (x.values.kind || kind) === kind);
    return own.length > 0 ? own : starterTypes(upm).filter(x => x.table === 'foundation_type' && x.values.kind === kind);
  }, [state.project?.types, kind, upm]);
  const [typeId, setTypeId] = useState('');
  const [v, setV] = useState<Record<string, string>>({});

  const selected: CanonicalElement[] = useMemo(() => {
    const doc = state.document;
    if (!doc) return [];
    return [...state.selectedIds].map(id => doc.elements.get(idOnLevel(id, doc.levelId))).filter((e): e is CanonicalElement => !!e);
  }, [state.selectedIds, state.document]);
  const columns = selected.filter(e => (e.tableName === 'structure_column' || e.tableName === 'column') && e.geometry === 'point');
  const cap = selected.find(e => e.tableName === 'foundation' && e.attrs.kind === 'pile_cap' && e.geometry === 'polygon') as PolygonElement | undefined;

  const applyType = (id: string) => {
    setTypeId(id);
    const ty = types.find(x => x.id === id);
    if (!ty) return;
    const tv = typeValues(ty);
    setV(prev => {
      const next: Record<string, string> = { ...prev, width: tv.width ?? '', length: tv.length ?? '', thickness: tv.thickness ?? '', material_grade: tv.material_grade ?? '', material: tv.material ?? 'concrete' };
      if (piled) next.spacing = String(Math.round(3 * lengthOr(tv.width, 0.6) * 1000) / 1000);
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    setV(piled ? { count: '4', spacing: String(1.8 * upm), width: String(0.6 * upm), thickness: String(15 * upm), material: 'concrete', cap_thickness: String(1 * upm) }
      : { width: String(1.5 * upm), length: String(1.5 * upm), thickness: String(0.5 * upm), material: 'concrete' });
    if (types[0]) applyType(types[0].id); else setTypeId(CUSTOM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  if (!open) return null;
  const doc = state.document;
  const set = (k: string, val: string) => { setV(p => ({ ...p, [k]: val })); if (['width', 'length', 'thickness'].includes(k)) setTypeId(CUSTOM); };

  const attrs = (): Record<string, string> => {
    const a: Record<string, string> = { kind, material: v.material || 'concrete', width: v.width ?? '', thickness: v.thickness ?? '' };
    if (mode === 'pads') a.length = v.length ?? '';
    if (v.material_grade) a.material_grade = v.material_grade;
    const ty = types.find(x => x.id === typeId);
    // A project type is referenced; a starter type is only a size preset.
    if (ty && typesOfTable(state.project?.types, 'foundation_type').some(x => x.id === ty.id)) a.type_id = ty.id;
    return a;
  };
  const taken = () => takenIds(state);

  const count = mode === 'piles' ? (cap ? 1 : 0) : columns.length;
  const nPiles = parseInt(v.count || '4', 10) || 4;
  const spacing = parseFloat(v.spacing || '') || 1.8 * upm;
  const diameter = parseFloat(v.width || '') || 0.6 * upm;
  // Edge distance of the piles in the selected cap (pile centre ≥ d and pile rim ≥ 150 mm from the edge)
  const edge = mode === 'piles' && cap ? pileEdgeCheck(cap.vertices, capPilePositions(cap.vertices, nPiles, spacing), diameter, upm) : null;
  const fitSpacing = mode === 'piles' && cap && edge && !edge.ok ? maxPileSpacing(cap.vertices, nPiles, diameter, upm) : 0;
  const capSize = mode === 'caps' ? capSizeFor(nPiles, spacing, diameter, upm) : null;
  const fmt = (x: number) => String(Math.round((x / upm) * 1000) / 1000 * upm);
  const ok = () => {
    if (!doc) return;
    if (mode === 'pads') {
      const pads = padsUnderColumns(columns, doc.elements.values(), attrs(), taken());
      if (pads.length > 0) dispatch({ type: 'CREATE_ELEMENTS', elements: pads, description: `Place ${pads.length} foundations`, selectPrimary: false });
    } else if (mode === 'caps') {
      const capAttrs: Record<string, string> = { material: 'concrete', thickness: v.cap_thickness || String(upm) };
      if (v.material_grade) capAttrs.material_grade = v.material_grade;
      const els = capsUnderColumns(columns, doc.elements.values(), nPiles, spacing, capAttrs, attrs(), taken(), upm);
      if (els.length > 0) dispatch({ type: 'CREATE_ELEMENTS', elements: els, description: `Place ${els.filter(e => e.geometry === 'polygon').length} pile caps`, selectPrimary: false });
    } else if (cap) {
      const { piles, replace } = pilesInCap(cap, nPiles, spacing, attrs(), taken(), doc.elements.values());
      const patches = new Map<string, CanonicalElement | null>(replace.map(id => [id, null]));
      // Piles take their mark (ZH…) like placed ones (the patch path doesn't number)
      for (const p of autoNumberCreated(state, piles)) patches.set(p.id, p);
      dispatch({ type: 'APPLY_PATCH', description: `Place ${piles.length} piles`, patches });
    }
  };

  const num = (key: string, label: string, step = 0.001) => (
    <Field key={key} label={label} unit={unit}>
      <span data-testid={`fdn-${key}`}>
        <LengthInput unit={project} className={cn(CELL, 'text-right')} value={v[key] ?? ''} onCommit={val => set(key, val)} step={step} min={0}
          limit={key === 'cap_thickness' ? lengthLimitOf('slab', 'thickness', project) : lengthLimitOf('foundation', key, project, kind)} />
      </span>
    </Field>
  );

  return (
    <FormDialog
      title={t(mode === 'pads' ? 'fdn.padsTitle' : mode === 'caps' ? 'fdn.capsTitle' : 'fdn.pilesTitle')}
      hint={t(mode === 'piles' ? 'fdn.capSelected' : 'fdn.columnsSelected', { count })}
      footer={t(mode === 'pads' ? 'fdn.padsHint' : mode === 'caps' ? 'fdn.capsHint' : 'fdn.pilesHint')}
      okLabel={t('type.ok')} okTestId="fdn-ok" okDisabled={count === 0 || (!!edge && edge.outside > 0)}
      onSubmit={ok} onClose={onClose} testId="foundation-layout-dialog" className="w-[440px]" bodyClassName="grid grid-cols-3 gap-3 phone:grid-cols-2"
    >
      <Field group label={t('type.label')} className="col-span-full">
        <Select value={typeId} onValueChange={x => { if (x) { if (x === CUSTOM) setTypeId(CUSTOM); else applyType(x); } }}>
          <SelectTrigger className={CELL} data-testid="fdn-type">
            <span className="truncate">{(chosen => (chosen ? typeLabel(t, chosen) : t('fdn.custom')))(types.find(x => x.id === typeId))}</span>
          </SelectTrigger>
          <SelectContent>
            {types.map(x => <SelectItem key={x.id} value={x.id}>{typeLabel(t, x)}</SelectItem>)}
            <SelectItem value={CUSTOM}>{t('fdn.custom')}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {piled && (
        <Field group label={t('fdn.count')}>
          <Select value={v.count ?? '4'} onValueChange={x => { if (x) set('count', x); }}>
            <SelectTrigger className={CELL} data-testid="fdn-count"><span>{v.count ?? '4'}</span></SelectTrigger>
            <SelectContent>{PILE_COUNTS.map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      )}
      {piled && num('spacing', t('fdn.spacing'))}
      {num('width', t(mode === 'pads' ? 'field.Width' : 'field.Diameter'))}
      {mode === 'pads' && num('length', t('field.Length'))}
      {num('thickness', t(mode === 'pads' ? 'field.Thickness' : 'field.Pile Length'))}
      <Field label={t('field.Grade')}>
        <Input className={CELL} value={v.material_grade ?? ''} onChange={e => setV(p => ({ ...p, material_grade: e.target.value }))} data-testid="fdn-grade" />
      </Field>
      {mode === 'caps' && num('cap_thickness', t('fdn.capThickness'))}
      {capSize && (
        <div className="col-span-full text-2xs text-muted-foreground" data-testid="fdn-cap-size">
          {t('fdn.capSize', { x: toShown(fmt(capSize.x), project), y: toShown(fmt(capSize.y), project), unit })}
        </div>
      )}
      {edge && !edge.ok && (
        <div className="col-span-full flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-warning" data-testid="fdn-edge-warning">
          <span className="flex-1">{edge.outside > 0
            ? t('fdn.edgeOutside', { count: edge.outside })
            : t('fdn.edgeTooClose', { least: toShown(fmt(edge.least), project), required: toShown(fmt(edge.required), project), unit })}</span>
          {fitSpacing > 0 && (
            <Button type="button" variant="outline" size="sm" className="text-foreground" data-testid="fdn-fit-spacing" onClick={() => set('spacing', fmt(fitSpacing))}>
              {t('fdn.fitSpacing', { spacing: toShown(fmt(fitSpacing), project), unit })}
            </Button>
          )}
          {fitSpacing === 0 && <span>{t('fdn.capTooSmall')}</span>}
        </div>
      )}
    </FormDialog>
  );
}
