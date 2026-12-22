import React, { useLayoutEffect, useMemo, useState } from 'react';
import type { DocumentState } from '../model/document.ts';
import type { ProjectData } from '../types.ts';
import type { CanonicalElement, Point } from '../model/elements.ts';
import { toElementId } from '../model/ids.ts';
import { parseLayer } from '../model/parse.ts';
import { GROUP_TABLE } from '../model/groups.ts';
import { useCoreEditorState, useSelectionState } from '../state/EditorContext.tsx';
import { groupBox, outlineOf, outlinePath } from './outline.ts';

/** What selected elements are drawn in too (their modules' draw2D). */
const SELECTED = '#3a7bff';
const GROUP_INK = '#2f9e44';

/** A selection id's element: on the open level, or of several levels (globalLayers). */
export function findSelected(sid: string, document: DocumentState | null, project: ProjectData | null): CanonicalElement | undefined {
  if (!sid.startsWith('global:') || !project) return document?.elements.get(toElementId(sid));
  const rawId = sid.slice('global:'.length);
  for (const gl of project.globalLayers) {
    const el = parseLayer(gl).find(e => e.id === rawId);
    if (el) return el;
  }
  return undefined;
}

interface SelectionOverlayProps {
  document: DocumentState | null;
  project: ProjectData | null;
  selectedIds: Set<string>;
  scale: number;
}

/** The selection: a line around each element, or around the group and its name. All sizes in screen pixels. */
export default React.memo(function SelectionOverlay({ document, project, selectedIds, scale }: SelectionOverlayProps) {
  const { solid, areas, groups } = useMemo(() => {
    const els = [...selectedIds].map(sid => findSelected(sid, document, project)).filter(el => !!el);
    const groups = els.filter(el => el.tableName === GROUP_TABLE);
    const grouped = new Set(groups.map(g => g.id));
    const solid: Point[][] = [], areas: Point[][] = [];
    for (const el of els) {
      const o = el.tableName === GROUP_TABLE || grouped.has(el.attrs.group_id ?? '') ? null : outlineOf(el);
      if (o) (el.geometry === 'polygon' ? areas : solid).push(o);
    }
    return { solid: outlinePath(solid), areas: outlinePath(areas), groups };
  }, [document, project, selectedIds]);
  if (!solid && !areas && groups.length === 0) return null;
  const px = 1 / (15 * scale);
  return (
    <g className="selection-overlay" transform="scale(1,-1)" pointerEvents="none" fill="none" stroke={SELECTED} strokeWidth={2 * px} strokeLinejoin="round">
      {areas && <path d={areas} fill="rgba(58, 123, 255, 0.06)" />}
      {solid && <path d={solid} />}
      {document && groups.map(g => <GroupFrame key={g.id} group={g} elements={document.elements} px={px} />)}
    </g>
  );
});

function GroupFrame({ group, elements, px }: { group: CanonicalElement; elements: ReadonlyMap<string, CanonicalElement>; px: number }) {
  const b = groupBox(group.id, elements);
  if (!b) return null;
  const pad = 6 * px;
  return (
    <g data-testid="group-frame">
      <rect x={b.x0 - pad} y={b.y0 - pad} width={b.x1 - b.x0 + 2 * pad} height={b.y1 - b.y0 + 2 * pad} stroke={GROUP_INK} strokeWidth={px} />
      {group.attrs.name && (
        <text x={b.x0 - pad} y={-(b.y1 + pad) - 5 * px} transform="scale(1,-1)" fontSize={11 * px} fontFamily="Inter, sans-serif"
          fill={GROUP_INK} stroke="none">{group.attrs.name}</text>
      )}
    </g>
  );
}

/** What a click would pick: a thin line around it. */
export function HoverOutline({ svgRef, scale }: { svgRef: React.RefObject<SVGSVGElement | null>; scale: number }) {
  const { hoveredId, selectedIds } = useSelectionState();
  const { document, project, groupEdit } = useCoreEditorState();
  const el = hoveredId && !selectedIds.has(hoveredId) ? findSelected(hoveredId, document, project) : undefined;
  const group = el?.attrs.group_id && groupEdit?.groupId !== el.attrs.group_id ? document?.elements.get(el.attrs.group_id) : undefined;
  const own = useMemo(() => (el && !group ? outlineOf(el) : null), [el, group]);

  // Texts, tags and symbols: around what is drawn
  const [drawn, setDrawn] = useState<Point[] | null>(null);
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    svg.style.cursor = hoveredId ? 'pointer' : '';
    const back = !own && !group && el ? svg.getScreenCTM()?.inverse() : null;
    if (!el || !back) { setDrawn(null); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const node of svg.querySelectorAll(`[data-id="${CSS.escape(el.id)}"]`)) {
      const r = node.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      x0 = Math.min(x0, r.left - 2); y0 = Math.min(y0, r.top - 2); x1 = Math.max(x1, r.right + 2); y1 = Math.max(y1, r.bottom + 2);
    }
    const at = (x: number, y: number): Point => ({ x: x * back.a + back.e, y: -(y * back.d + back.f) });
    setDrawn(Number.isFinite(x0) ? [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)] : null);
  }, [svgRef, hoveredId, el, own, group]);

  const px = 1 / (15 * scale);
  if (group && document) return <g transform="scale(1,-1)" pointerEvents="none" fill="none"><GroupFrame group={group} elements={document.elements} px={px} /></g>;
  const outline = own ?? drawn;
  if (!el || !outline) return null;
  return (
    <path data-testid="hover-outline" transform="scale(1,-1)" d={outlinePath([outline])} fill="none" stroke={SELECTED} strokeWidth={px}
      strokeLinejoin="round" pointerEvents="none" />
  );
}
