/**
 * 2D drawing mode of the elevation / section pane: the view's vector drawing
 * (cut poché, lines beyond, levels, grids — export/drawing/section.ts) at a
 * print scale, with its own annotations: linear dimensions (click start, end,
 * then where the dimension line goes) and text notes, stored in
 * global/dimension.csv / global/text_note.csv with `view_id` and view
 * coordinates (x along the view, y = elevation). Select one and press Delete
 * to remove it.
 */
import { metre } from '../annotation/geometry.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MoveHorizontal, Type, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { CanonicalElement, Point } from '../model/elements.ts';
import type { LayerData } from '../types.ts';
import { collectViewSource, renderView, viewAnnotationElements, type ViewRef } from '../export/drawing/section.ts';
import { annotationItems } from '../export/annotationExport.ts';
import { itemsBounds, paperMm } from '../export/drawing/plan.ts';
import { drawingLang } from '../export/drawing/labels.ts';
import type { DrawingLayer } from '../export/drawing/layers.ts';
import { DrawingItemsSvg } from '../sheets/DrawingSvg.tsx';
import { useTouchText } from '../hooks/useTouchText.ts';
import { moveCamera, useWheel } from '../hooks/useWheel.ts';
import { useTouchGesture } from '../hooks/useTouchGesture.ts';
import { cn } from '../lib/utils';
import { isTyping, viewsCovered } from '../utils/typing.ts';
import { textNoteSize } from '../annotation/model.ts';
import { noteToTyped, TextNoteInput, typedToNote } from '../components/TextNoteInput.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';

type Tool = 'select' | 'dimension' | 'text';
/** Pixels per metre. */
const MIN_ZOOM = 0.5, MAX_ZOOM = 5000;
const SCALES = [50, 100, 200, 500];
const BTN = 'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-none bg-transparent px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground pointer-coarse:h-10';
const ON = 'bg-[var(--accent-dim)] text-primary';

const fmt = (n: number) => String(Number(n.toFixed(4)));

function nextId(prefix: string, layers: LayerData[]): string {
  const used = new Set(layers.flatMap(l => [...l.csvRows.keys()]));
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

/** Add / remove a row of a view annotation table (immutably). */
function withRow(layers: LayerData[], table: string, id: string, row: Record<string, string> | null): LayerData[] {
  const out = layers.map(l => ({ ...l, csvRows: new Map(l.csvRows) }));
  let layer = out.find(l => l.tableName === table);
  if (!layer) out.push(layer = { tableName: table, discipline: 'annotation', geojsonContent: '', csvRows: new Map() });
  if (row) layer.csvRows.set(id, { id, ...row });
  else layer.csvRows.delete(id);
  return out;
}

export default function ViewDrawing({ view }: { view: ViewRef }) {
  const { t, i18n } = useTranslation();
  const tt = useTouchText();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const project = state.project!;
  const lang = drawingLang(i18n.language);
  const [scale, setScale] = useState(100);
  const [hidden, setHidden] = useState(false);
  const [tool, setTool] = useState<Tool>('select');
  const [pts, setPts] = useState<Point[]>([]);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** The note being written: a new one at `p`, or the text of `id`. */
  const [note, setNote] = useState<{ p: Point; at: { x: number; y: number }; id?: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState({ zoom: 1, x: 0, y: 0 });
  /** The camera as the last fit left it, null before the first: nobody has moved it since. */
  const fitted = useRef<typeof cam | null>(null);
  const camRef = useRef(cam);
  camRef.current = cam;

  // Model meshes: rebuilt when the model changes, not when annotations do
  const src = useMemo(() => collectViewSource({
    project, grids: state.grids,
    live: state.document ? { levelId: state.document.levelId, elements: state.document.elements.values() } : undefined,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [project.floors, project.globalLayers, project.levels, project.sections, project.types, state.grids, state.document, state.documentVersion]);
  const drawing = useMemo(() => renderView(src, view, scale, { hidden, lang, annotations: false }), [src, view.kind, view.id, scale, hidden, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const own = useMemo(() => viewAnnotationElements(project).filter(a => a.attrs.view_id === view.id), [project, view.id]);
  const annoLayers = useMemo(() => new Map<string, DrawingLayer>(), []);
  const annos = useMemo(() => own.map(el => ({ el, items: annotationItems([el], src.unit, scale, def => { annoLayers.set(def.name, def); return def.name; }) })), [own, src.unit, scale, annoLayers]);

  const pm = paperMm(src.unit, scale);
  const box = drawing?.bounds ?? { minX: 0, minY: 0, maxX: 10, maxY: 10 };

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    const { width, height } = el.getBoundingClientRect();
    const w = box.maxX - box.minX || 1, h = box.maxY - box.minY || 1;
    const zoom = Math.min((width - 40) / w, (height - 40) / h);
    fitted.current = { zoom, x: (width - w * zoom) / 2 - box.minX * zoom, y: (height + h * zoom) / 2 + box.minY * zoom };
    setCam(fitted.current);
  }, [box.minX, box.minY, box.maxX, box.maxY]);
  // Shown whole when it opens and when it is turned round; from then on for as long as nobody has moved it, whatever the size of the pane
  const section = view.kind === 'section' ? project.sections?.find(s => s.id === view.id) : undefined;
  const dir = section && Math.round(Math.atan2(section.end.y - section.start.y, section.end.x - section.start.x) * 1e3);
  useLayoutEffect(() => { fitted.current = null; }, [view.kind, view.id, dir]);
  useLayoutEffect(() => {
    const refit = () => { if (!fitted.current || fitted.current === camRef.current) fit(); };
    refit();
    const seen = new ResizeObserver(refit);
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [fit, dir]);
  useEffect(() => {
    const onFit = () => fit();
    window.addEventListener('zoom-to-fit-view', onFit);
    return () => window.removeEventListener('zoom-to-fit-view', onFit);
  }, [fit]);

  /** Screen → drawing (x along the view, y = elevation). */
  const toModel = (cx: number, cy: number): Point => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (cx - r.left - cam.x) / cam.zoom, y: (cam.y - (cy - r.top)) / cam.zoom };
  };

  /** Snap to the nearest line end of the drawing within 8 px. */
  const vertices = useMemo(() => {
    const out: Point[] = [];
    for (const it of drawing?.items ?? []) if (it.kind === 'path') out.push(...it.pts);
    return out;
  }, [drawing]);
  const snap = (p: Point): Point => {
    const tol = 8 / cam.zoom;
    let best: Point | null = null, bd = tol;
    for (const v of vertices) {
      const d = Math.hypot(v.x - p.x, v.y - p.y);
      if (d < bd) { bd = d; best = v; }
    }
    return best ?? p;
  };

  const updateLayers = (layers: LayerData[]) => dispatch({ type: 'UPDATE_VIEW_ANNOTATIONS', layers, persist: true });

  /** The annotation whose extent contains the point. */
  const hitAt = (p: Point): string | null => {
    const tol = 4 / cam.zoom;
    return annos.find(a => {
      const b = itemsBounds(a.items);
      return b && p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol;
    })?.el.id ?? null;
  };

  const click = (e: { clientX: number; clientY: number }) => {
    if (state.readonly) return;
    const p = snap(toModel(e.clientX, e.clientY));
    const layers = project.viewAnnotations ?? [];
    if (tool === 'text') {
      setNote({ p, at: { x: e.clientX, y: e.clientY } });
      setTool('select');
      return;
    }
    if (tool === 'dimension') {
      const next = [...pts, pts.length === 2 ? toModel(e.clientX, e.clientY) : p];
      if (next.length < 3) { setPts(next); return; }
      const [a, b, c] = next;
      const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
      // Offset along the left normal of the measuring direction (0° → +y, 90° → −x)
      const offset = horizontal ? c.y - a.y : a.x - c.x;
      updateLayers(withRow(layers, 'dimension', nextId('dm', layers), {
        start_x: fmt(a.x), start_y: fmt(a.y), end_x: fmt(b.x), end_y: fmt(b.y), start_ref: '', end_ref: '',
        direction: horizontal ? '0' : '90', offset: fmt(offset), text: '', view_id: view.id,
      }));
      setPts([]);
      return;
    }
    const hit = hitAt(toModel(e.clientX, e.clientY));
    setSelected(hit);
    // One thing is picked at a time: the next Delete is not for something on the plan
    if (hit) dispatch({ type: 'SELECT', ids: [] });
  };

  const writeNote = (text: string | null) => {
    const layers = project.viewAnnotations ?? [], was = own.find(a => a.id === note!.id);
    setNote(null);
    const next = text === null ? was?.attrs.text ?? '' : typedToNote(text);
    if (was) {
      if (next !== was.attrs.text) updateLayers(withRow(layers, 'text_note', was.id, next ? { ...was.attrs, text: next } : null));
    } else if (next) {
      updateLayers(withRow(layers, 'text_note', nextId('tx', layers), {
        x: fmt(note!.p.x), y: fmt(note!.p.y), text: next, size: '', paper_size: '2.5', rotation: '0', view_id: view.id,
      }));
    }
  };
  const editNote = (e: { clientX: number; clientY: number }) => {
    const el = own.find(a => a.id === hitAt(toModel(e.clientX, e.clientY)));
    if (state.readonly || tool !== 'select' || el?.tableName !== 'text_note' || el.geometry !== 'point') return;
    const r = ref.current!.getBoundingClientRect(), p = el.position;
    setNote({ p, id: el.id, at: { x: r.left + cam.x + p.x * cam.zoom, y: r.top + cam.y - p.y * cam.zoom } });
  };

  const pickedOnPlan = state.selectedIds.size > 0 || !!state.views.section;
  useEffect(() => { if (pickedOnPlan) setSelected(null); }, [pickedOnPlan]);

  const remove = (el: CanonicalElement) => {
    updateLayers(withRow(project.viewAnnotations ?? [], el.tableName, el.id, null));
    setSelected(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || viewsCovered()) return;
      if (e.key === 'Escape') { setPts([]); setTool('select'); setSelected(null); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !state.readonly) {
        const el = own.find(a => a.id === selected);
        if (el) { e.preventDefault(); e.stopPropagation(); remove(el); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Pan (drag the background) and zoom (wheel)
  const pan = useRef<{ sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);
  useWheel(ref, (move, x, y) => setCam(c => moveCamera(c, move, x, y, MIN_ZOOM / metre(), MAX_ZOOM / metre())));

  const touch = useTouchGesture({
    press: () => (tool === 'select' ? 'pan' : 'point'),
    tap: q => click({ clientX: q.x, clientY: q.y }),
    doubleTap: q => editNote({ clientX: q.x, clientY: q.y }),
    aim: q => setCursor(snap(toModel(q.x, q.y))),
    place: q => { setCursor(null); click({ clientX: q.x, clientY: q.y }); },
    cancelAim: () => setCursor(null),
    view: (dx, dy, k, mid) => {
      const r = ref.current!.getBoundingClientRect();
      const px = mid.x - r.left, py = mid.y - r.top;
      setCam(c => {
        const zoom = Math.max(MIN_ZOOM / metre(), Math.min(MAX_ZOOM / metre(), c.zoom * k)), f = zoom / c.zoom;
        return { zoom, x: px - (px - c.x - dx) * f, y: py - (py - c.y - dy) * f };
      });
    },
  });

  const preview = (() => {
    if (tool !== 'dimension' || !cursor || pts.length === 0) return null;
    const a = pts[0], b = pts[1] ?? cursor;
    return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--plan-selected)" strokeWidth={1.5 / cam.zoom} strokeDasharray={`${4 / cam.zoom} ${3 / cam.zoom}`} />;
  })();

  const sel = annos.find(a => a.el.id === selected);
  const selBox = sel ? itemsBounds(sel.items) : null;

  return (
    <div className="@container flex h-full flex-col">
      <div className="glass-panel flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--panel-border)] px-2 py-1">
        <label className="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <span className="@max-[28rem]:hidden phone:hidden">{t('views.drawingScale')}</span>
          <Select value={String(scale)} onValueChange={v => { if (v) setScale(parseInt(v, 10)); }}>
            <SelectTrigger className="h-7 w-20 text-xs tabular-nums" data-testid="view-drawing-scale" aria-label={`${t('views.drawingScale')}: 1:${scale}`}>1:{scale}</SelectTrigger>
            <SelectContent>{SCALES.map(s => <SelectItem key={s} value={String(s)}>1:{s}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        <label className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 px-1 text-xs text-muted-foreground pointer-coarse:h-10">
          <input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} data-testid="view-hidden-lines" />
          {t('views.hiddenLines')}
        </label>
        {!state.readonly && (
          <>
            <button className={cn(BTN, tool === 'dimension' && ON)} title={tt('views.addDimension')} data-testid="view-tool-dimension"
              onClick={() => { setTool(tool === 'dimension' ? 'select' : 'dimension'); setPts([]); }}><MoveHorizontal size={14} />{t('annot.dimension')}</button>
            <button className={cn(BTN, tool === 'text' && ON)} title={tt('views.addText')} data-testid="view-tool-text"
              onClick={() => setTool(tool === 'text' ? 'select' : 'text')}><Type size={14} />{t('annot.text')}</button>
            {sel && <button className={cn(BTN, 'hover:text-destructive')} title={t('views.deleteAnnotation')} aria-label={t('views.deleteAnnotation')} onClick={() => remove(sel.el)} data-testid="view-anno-delete"><X size={14} /></button>}
          </>
        )}
        <span className="min-w-0 flex-1 basis-0 truncate text-right phone:max-w-full phone:flex-none text-2xs text-muted-foreground">
          {tool === 'dimension' ? tt('views.addDimension') : tool === 'text' ? tt('views.addText') : ''}
        </span>
      </div>
      <div ref={ref} className={cn('relative min-h-0 flex-1 touch-none overflow-hidden bg-white', tool !== 'select' && 'cursor-crosshair')} data-testid="view-drawing"
        data-cam={`${cam.zoom},${cam.x},${cam.y}`}
        onPointerCancel={touch}
        onDoubleClick={editNote}
        onPointerDown={e => { if (touch(e) || e.button !== 0) return; pan.current = { sx: e.clientX, sy: e.clientY, x: cam.x, y: cam.y, moved: false }; (e.currentTarget as Element).setPointerCapture(e.pointerId); }}
        onPointerMove={e => {
          if (touch(e)) return;
          setCursor(snap(toModel(e.clientX, e.clientY)));
          const g = pan.current;
          if (!g) return;
          const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
          if (Math.hypot(dx, dy) > 3) g.moved = true;
          if (g.moved && tool === 'select') setCam(c => ({ ...c, x: g.x + dx, y: g.y + dy }));
        }}
        onPointerUp={e => { if (touch(e)) return; const g = pan.current; pan.current = null; if (g && !g.moved) click(e); }}>
        <svg width="100%" height="100%" className="block select-none">
          <g transform={`translate(${cam.x},${cam.y}) scale(${cam.zoom},${-cam.zoom})`}>
            {drawing && <DrawingItemsSvg items={drawing.items} layers={drawing.layers} pm={pm} />}
            {annos.map(a => a.el.id !== note?.id && <DrawingItemsSvg key={a.el.id} items={a.items} layers={annoLayers} pm={pm} />)}
            {selBox && (
              <rect x={selBox.minX - 3 / cam.zoom} y={selBox.minY - 3 / cam.zoom} width={selBox.maxX - selBox.minX + 6 / cam.zoom} height={selBox.maxY - selBox.minY + 6 / cam.zoom}
                fill="rgba(58,123,255,0.08)" stroke="var(--plan-selected)" strokeWidth={1 / cam.zoom} />
            )}
            {preview}
            {tool !== 'select' && cursor && <circle cx={cursor.x} cy={cursor.y} r={3 / cam.zoom} fill="none" stroke="var(--plan-selected)" strokeWidth={1.2 / cam.zoom} />}
          </g>
        </svg>
      </div>
      {note && (
        <TextNoteInput key={note.id ?? `${note.at.x},${note.at.y}`} at={note.at} initial={noteToTyped(own.find(a => a.id === note.id)?.attrs.text)}
          size={textNoteSize(own.find(a => a.id === note.id)?.attrs ?? {}, src.unit, scale) * cam.zoom} onDone={writeNote} />
      )}
    </div>
  );
}
