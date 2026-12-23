/** Properties of a duct or pipe: what flows in it, and the size that suits it. */
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FIELD_BUTTON } from '../components/fieldClasses.ts';
import type { PropertyPanelProps } from '../elements/archetypes.ts';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import type { LineElement, SpatialLineElement } from '../model/elements.ts';
import { endZ } from '../model/mepSplit.ts';
import { computeRunFlows, runHydraulics, sizeDuct, sizePipe } from './calc.ts';

export default function RunPanel({ element: el, editable }: PropertyPanelProps) {
  const { t } = useTranslation();
  const { document: doc, preview } = useEditorState();
  const dispatch = useEditorDispatch();
  // The flows of the whole network wait for a drag to end
  const settled = useRef(doc?.elements);
  if (!preview) settled.current = doc?.elements;
  const elements = settled.current;
  const flows = useMemo(() => (elements ? computeRunFlows(elements) : null), [elements]);
  const flow = flows?.get(el.id) ?? 0;
  const hyd = flow > 0 ? runHydraulics(el, flow) : null;
  const raw = el.attrs.shape || (el.tableName === 'duct' ? 'rect' : 'round');
  const shape = raw === 'round' ? 'round' : raw === 'oval' ? 'oval' : 'rect';
  const s = flow > 0 ? (el.tableName === 'duct' ? sizeDuct(flow, shape, parseFloat(el.attrs.size_y || '0') || 0) : sizePipe(flow)) : null;
  const c = el as LineElement | SpatialLineElement;
  const len = Math.hypot(c.end.x - c.start.x, c.end.y - c.start.y);
  const slope = el.tableName === 'pipe' && len > 1e-6 ? Math.abs(endZ(c, 'end') - endZ(c, 'start')) / len : 0;
  if (!hyd && slope < 0.0005) return null;
  const mm = (v: number) => Math.round(v * 1000);
  const size = s && (s.shape === 'round' ? `Ø${mm(s.sizeX)}` : `${mm(s.sizeX)}×${mm(s.sizeY)}${s.shape === 'oval' ? ' oval' : ''}`);
  const attrs = s && { size_x: String(Math.round(s.sizeX * 1000) / 1000), size_y: String(Math.round(s.sizeY * 1000) / 1000) };
  const fits = attrs && Number(el.attrs.size_x) === Number(attrs.size_x) && (shape === 'round' || Number(el.attrs.size_y) === Number(attrs.size_y));
  return (
    <div className="px-3 py-1.5 text-2xs tabular-nums text-muted-foreground" data-testid="mep-run-info">
      {hyd && <div>{t('mep.run.flow', { flow: flow.toFixed(flow < 10 ? 2 : 0) })} · {t('mep.run.velocity', { v: hyd.velocity.toFixed(2) })} · {t('mep.run.friction', { r: hyd.friction.toFixed(hyd.friction < 10 ? 2 : 0) })}</div>}
      {slope >= 0.0005 && <div>{t('mep.run.slope', { s: (slope * 100).toFixed(2) })}</div>}
      {s && attrs && !fits && (
        <div className="flex items-center gap-1">
          <span className="min-w-0 flex-1">{t('mep.run.suggested', { size, v: s.velocity.toFixed(2) })}</span>
          {editable && (
            <button type="button" className={FIELD_BUTTON} onClick={() => dispatch({
              type: 'APPLY_PATCH', description: 'Apply suggested size',
              patches: new Map([[el.id, { ...c, strokeWidth: s.sizeX, attrs: { ...c.attrs, ...attrs } }]]),
            })}>{t('mep.run.apply')}</button>
          )}
        </div>
      )}
    </div>
  );
}
