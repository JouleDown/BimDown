import { memo, useCallback, useMemo, useLayoutEffect, useRef, useState, Suspense } from 'react';
import { Group, type Object3D } from 'three';
import { createPortal } from '@react-three/fiber';
import { useCoreEditorState, useEditorState, useSelectionState } from '../state/EditorContext.tsx';
import { isElementVisibleInView } from '../state/selectors.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import type { Level } from '../types.ts';
import { parseFloorLayers } from '../model/parse.ts';
import { buildForeignHosted, globalElementBase, globalHosts, globalLinesOnLevel, HOSTED_TABLES, parseLevelLayers, WALL_HOST_TABLES, type ForeignHostedIndex } from '../model/globalHosts.ts';
import { settledDocument } from '../state/editorReducer.ts';
import { toSelectionId } from '../model/ids.ts';
import { sameItems } from '../utils/sameData.ts';
import { keepElements } from './keepElements.ts';
import MeshInstances from './layers/MeshInstances.tsx';
import { reportMeshIssue, type MeshIssueReason } from './meshIssues.ts';
import { getProjectUnits, unitsPerMetreOf } from '../utils/units.ts';
import { buildGeometryContext } from '../adapters/svg/buildContext.ts';
import { ElementNode3D, ElementHighlight3D } from '../adapters/r3f/ElementNode3D.tsx';
import type { GeometryContext } from '../elements/archetypes.ts';
import { buildStaticBatch, hideInBatch, releaseStaticBatch } from './staticBatch.ts';
import { CROSS_LEVEL_TABLES, crossLevelOf, type CrossLevelIndex } from '../model/crossLevel.ts';

interface FloorRenderData {
  levelId: string;
  elevation: number;
  elements: CanonicalElement[];
}

interface FloorCacheEntry {
  source: unknown;
  /** Every element of the level, hidden ones too. */
  all: CanonicalElement[];
  /** The element as the 3D view draws it: its id names its level. */
  drawn: WeakMap<CanonicalElement, CanonicalElement>;
  data: FloorRenderData | null;
}

/** The last value for as long as `sources` are the same objects. */
function useKept<T>(sources: readonly unknown[], make: () => T): T {
  const [kept] = useState<{ sources?: readonly unknown[]; value?: T }>(() => ({}));
  if (!kept.sources || !sameItems(kept.sources, sources)) Object.assign(kept, { sources, value: make() });
  return kept.value as T;
}

const GLOBAL = '__global__';

/** Parse all floors, filter by discipline + layer visibility.
 *  For the current level, use the live document model so 3D reflects edits immediately
 *  (a drag in progress is drawn by LivePreview; here its elements stay as they were).
 *  An element keeps its object until its content changes, and a floor until one of
 *  its elements does: opening a level or a click on one draws nothing again.
 *  `allFloors` (elevation / section pane): see `layerOn`. */
function useAllFloorsElements(allFloors: boolean): { floors: FloorRenderData[]; all: ReadonlyMap<string, CanonicalElement[]> } {
  const state = useEditorState();
  const { project, visibleLayers, document: doc, preview, currentLevel } = state;
  // Mutable per-component cache (a stable Map, not React state).
  const [cache] = useState(() => new Map<string, FloorCacheEntry>());

  return useMemo(() => {
    const floors: FloorRenderData[] = [];
    const all = new Map<string, CanonicalElement[]>();
    if (!project) return { floors, all };

    // allFloors (elevation / section pane): every floor's layers count, minus the
    // ones the user switched off on the current floor's layer list.
    const currentKeys = new Set(project.floors.get(currentLevel)?.layers.map(l => `${l.discipline}/${l.tableName}`));
    const layerOn = (key: string) => visibleLayers.has(key) || (allFloors && !currentKeys.has(key));

    const add = (levelId: string, elevation: number, source: unknown, parse: () => CanonicalElement[]) => {
      const hit = cache.get(levelId);
      const elements = hit && hit.source === source ? hit.all : keepElements(hit?.all, parse());
      const drawn = hit?.drawn ?? new WeakMap<CanonicalElement, CanonicalElement>();
      const shown: CanonicalElement[] = [];
      for (const el of elements) {
        if (!layerOn(`${el.discipline}/${el.tableName}`) || !isElementVisibleInView(el, state)) continue;
        let out = drawn.get(el);
        if (!out) drawn.set(el, out = { ...el, id: `${levelId === GLOBAL ? 'global' : levelId}:${el.id}` });
        shown.push(out);
      }
      const same = hit?.data && hit.data.elevation === elevation && sameItems(hit.data.elements, shown);
      const data = same ? hit.data : shown.length > 0 ? { levelId, elevation, elements: shown } : null;
      cache.set(levelId, { source, all: elements, drawn, data });
      all.set(levelId, elements);
      if (data) floors.push(data);
    };

    // Collect all level IDs (from floors + current level if it has a document)
    const levelIds = new Set(project.floors.keys());
    if (doc && doc.levelId === currentLevel) levelIds.add(currentLevel);

    for (const levelId of levelIds) {
      const elevation = project.levels.find(l => l.id === levelId)?.elevation ?? 0;
      // The open level's document (just after a switch it still is the last level's)
      if (levelId === currentLevel && doc?.levelId === levelId) {
        const elements = settledDocument({ document: doc, preview })!.elements;
        add(levelId, elevation, elements, () => Array.from(elements.values()).filter(el => el.tableName !== 'grid'));
      } else {
        const floor = project.floors.get(levelId);
        if (floor) add(levelId, elevation, floor, () => parseLevelLayers(project, floor.layers));
      }
    }
    // Global layers (e.g. mesh) — not tied to a specific floor, always visible
    if (project.globalLayers.length > 0) add(GLOBAL, 0, project.globalLayers, () => parseFloorLayers(project.globalLayers));
    for (const id of cache.keys()) if (!all.has(id)) cache.delete(id);
    return { floors, all };
  // state includes activeDiscipline + showArchContext + viewOptions used by isElementVisibleInView
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, visibleLayers, state.activeDiscipline, state.showArchContext, state.viewOptions, doc, preview, currentLevel, allFloors]);
}

/** Compute which levels are visible based on floor3DMode. */
function useVisibleLevels(allFloors: boolean): Set<string> {
  const { currentLevel, floor3DMode, project } = useEditorState();

  return useMemo(() => {
    if (!project) return new Set<string>();

    if (floor3DMode === 'all' || allFloors) {
      return new Set(project.levels.map(l => l.id));
    }

    const visible = new Set([currentLevel]);

    if (floor3DMode === 'current+below') {
      const sorted = [...project.levels].sort((a, b) => a.elevation - b.elevation);
      const idx = sorted.findIndex(l => l.id === currentLevel);
      if (idx > 0) visible.add(sorted[idx - 1].id);
    }

    return visible;
  }, [currentLevel, floor3DMode, project, allFloors]);
}

/** `allFloors`: ignore the 3D floor mode and show the whole building (elevation / section pane). */
export default function FloorGroup({ allFloors: forceAll = false }: { allFloors?: boolean }) {
  const { floors: allFloors, all } = useAllFloorsElements(forceAll);
  const visibleLevels = useVisibleLevels(forceAll);
  const editorState = useEditorState();
  const { project } = editorState;
  const unitsPerMetre = unitsPerMetreOf(getProjectUnits(editorState));
  const mepSystems = project?.mepSystems;
  const types = project?.types;
  const byLevel = [...all].filter(([id]) => id !== GLOBAL);
  const relevant = (on: (table: string) => boolean) => byLevel.flatMap(([id, els]) => [id, ...els.filter(el => on(el.tableName))]);
  // Roofs / slabs / shafts of every level: wall tops attach across levels.
  const crossLevel = useKept([project?.levels, ...relevant(t => CROSS_LEVEL_TABLES.has(t))],
    () => (project ? crossLevelOf(project.levels, new Map(byLevel)) : undefined));
  // Doors / windows of the levels cut into the multi-storey walls of global/.
  const hasGlobalHosts = globalHosts(project).length > 0;
  const foreignHosted = useKept([project?.levels, project?.globalLayers, ...(hasGlobalHosts ? relevant(t => HOSTED_TABLES.has(t) || WALL_HOST_TABLES.has(t)) : [])],
    () => (project && hasGlobalHosts ? buildForeignHosted(project, new Map(byLevel)) : undefined));

  // Keyed on content, so a new floors array with the same elevations keeps
  // every floor's geometry context (and its batch) intact.
  // Every project level counts (a wall's top level or a multi-storey stair's
  // repeats may have no elements of their own, so not among the floors), then the floors' own elevations.
  const levels = project?.levels;
  const elevationsKey = [...(levels ?? []).map(l => `${l.id}:${l.elevation}`), ...allFloors.map(f => `${f.levelId}:${f.elevation}`)].join('|');
  const levelElevations = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of levels ?? []) map.set(l.id, l.elevation);
    for (const f of allFloors) map.set(f.levelId, f.elevation);
    return map;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elevationsKey]);

  return (
    <group>
      {allFloors.map(({ levelId, elevation, elements }) => {
        const isVisible = levelId === GLOBAL || visibleLevels.has(levelId);

        return (
          <group key={levelId} visible={isVisible}>
            <RenderElements
              elements={elements}
              levelId={levelId}
              levelElevation={elevation}
              levelElevations={levelElevations}
              mepSystems={mepSystems}
              types={types}
              crossLevel={crossLevel}
              unitsPerMetre={unitsPerMetre}
              meshLevels={levelId === GLOBAL ? visibleLevels : undefined}
              levelGlobals={levelId === GLOBAL ? undefined : globalLinesOnLevel(project, levelId)}
              foreignHostedOf={levelId === GLOBAL ? foreignHosted : undefined}
            />
          </group>
        );
      })}
    </group>
  );
}

const RenderElements = memo(function RenderElements({ elements, levelId, levelElevation, levelElevations, mepSystems, types, crossLevel, unitsPerMetre, meshLevels, levelGlobals, foreignHostedOf }: {
  elements: CanonicalElement[];
  levelId: string;
  levelElevation: number;
  levelElevations: Map<string, number>;
  mepSystems?: import('../types.ts').SystemDef[];
  types?: import('../model/types/catalog.ts').TypeCatalog;
  crossLevel?: CrossLevelIndex;
  unitsPerMetre: number;
  /** Global layer: levels shown in 3D; a mesh row tagged with another level is hidden like that level's elements. */
  meshLevels?: Set<string>;
  /** Level floors: the global walls standing on the level (room bounds, door hosts). */
  levelGlobals?: LineElement[];
  /** Global layer: level doors / windows hosted on its walls. */
  foreignHostedOf?: ForeignHostedIndex;
}) {
  const allElements = useMemo(() => {
    const map = new Map<string, CanonicalElement>();
    for (const el of elements) map.set(el.id, el);
    return map;
  }, [elements]);

  // Geometry context, built once per floor render pass.
  // Global elements measure from their own base level (globalElementBase): one context per base.
  const ctxAt = useMemo(() => {
    const allLevels: Level[] = Array.from(levelElevations.entries()).map(
      ([id, elevation]) => ({ id, number: '', name: '', elevation }),
    );
    const byElevation = new Map<number, GeometryContext>();
    return (elevation: number) => {
      let c = byElevation.get(elevation);
      if (!c) {
        const level: Level = { id: levelId, number: '', name: '', elevation };
        c = buildGeometryContext({ level, allLevels, allElements, mepSystems, types, crossLevel, levelGlobals, foreignHostedOf });
        byElevation.set(elevation, c);
      }
      return c;
    };
  }, [levelId, levelElevations, allElements, mepSystems, types, crossLevel, levelGlobals, foreignHostedOf]);
  // The same surroundings with some elements moved (a drag in progress)
  const ctxWith = useCallback((moved: Map<string, CanonicalElement>) => buildGeometryContext({
    level: { id: levelId, number: '', name: '', elevation: levelElevation },
    allLevels: Array.from(levelElevations.entries()).map(([id, elevation]) => ({ id, number: '', name: '', elevation })),
    allElements: moved, mepSystems, types, crossLevel, levelGlobals, foreignHostedOf,
  }), [levelId, levelElevation, levelElevations, mepSystems, types, crossLevel, levelGlobals, foreignHostedOf]);
  const v2Ctx = useMemo(() => ctxAt(levelElevation), [ctxAt, levelElevation]);
  const ctxOf = useMemo(() => (levelId === GLOBAL
    ? (el: CanonicalElement) => ctxAt(globalElementBase(el, levelElevations))
    : () => v2Ctx), [levelId, ctxAt, v2Ctx, levelElevations]);

  // GLBs that couldn't be used (scene id|file → reason): those elements fall
  // back to their parametric geometry. Listed in the warnings panel (meshIssues.ts).
  const [meshFallbacks, setMeshFallbacks] = useState<ReadonlyMap<string, MeshIssueReason>>(new Map());
  const onMeshFallback = useMemo(() => (sceneId: string, file: string, reason: MeshIssueReason) => {
    reportMeshIssue(sceneId, file, reason);
    if (reason === 'misplaced') return; // drawn as it is: the element has nothing else to show
    setMeshFallbacks(prev => new Map(prev).set(`${sceneId}|${file}`, reason));
  }, []);

  // mesh rows and mesh_file elements go to MeshInstances (loads external .glb);
  // everything else, and elements whose GLB failed, through the V2 element-module path.
  const { meshElements: allMeshElements, v2Elements } = useMemo(() => {
    const meshEls: CanonicalElement[] = [];
    const v2Els: CanonicalElement[] = [];
    for (const el of elements) {
      const file = el.attrs.mesh_file;
      if (el.tableName === 'mesh' || (file && !meshFallbacks.has(`${el.id}|${file}`))) meshEls.push(el);
      else v2Els.push(el);
    }
    return { meshElements: meshEls, v2Elements: v2Els };
  }, [elements, meshFallbacks]);
  const meshElements = useMemo(() => (meshLevels
    ? allMeshElements.filter(el => el.tableName !== 'mesh' || !el.attrs.level_id
      || !levelElevations.has(el.attrs.level_id) || meshLevels.has(el.attrs.level_id))
    : allMeshElements), [allMeshElements, meshLevels, levelElevations]);

  // Element meshes are rendered into a detached group (never in the scene)
  // and merged into one mesh per material once committed, and again whenever
  // they change. The portal commits before this layout effect runs, so the
  // R3F objects are in place.
  const source = useMemo(() => new Group(), []);
  const batchRef = useRef<Group>(null);
  const [batch, setBatch] = useState<readonly Object3D[]>([]);
  useLayoutEffect(() => {
    const root = batchRef.current;
    if (!root) return;
    const built = buildStaticBatch(source);
    for (const o of built.objects) root.add(o);
    setBatch(built.objects);
    return () => releaseStaticBatch(built);
  }, [source, v2Elements, v2Ctx]);

  return (
    <>
      {createPortal(
        // tableName in the key: an id shared by two tables (a duplicate-id warning) still renders both
        v2Elements.map(el => <ElementNode3D key={`${el.tableName}:${el.id}`} element={el} ctx={ctxOf(el)} />),
        source,
      )}
      <group ref={batchRef} />
      <FloorHighlights levelId={levelId} elements={v2Elements} ctxOf={ctxOf} />
      <LivePreview levelId={levelId} elements={allElements} batch={batch} ctxWith={ctxWith} />
      {meshElements.length > 0 && (
        <Suspense fallback={null}>
          <MeshInstances elements={meshElements} levelElevation={levelElevation}
            unitsPerMetre={unitsPerMetre} onFallback={onMeshFallback} />
        </Suspense>
      )}
    </>
  );
});

/** Selected / hovered elements of one floor, drawn over the batched meshes. */
function FloorHighlights({ levelId, elements, ctxOf }: { levelId: string; elements: CanonicalElement[]; ctxOf: (el: CanonicalElement) => GeometryContext }) {
  const selection = useSelectionState();
  const { currentLevel, preview } = useCoreEditorState();
  const byId = useMemo(() => new Map(elements.map(el => [el.id, el])), [elements]);
  // Commands of the plan (select all, similar) name the open level's elements without their level
  const onLevel = (id: string) => (id.includes(':') || levelId !== currentLevel ? id : toSelectionId(levelId, id));
  const moving = levelId === currentLevel ? preview : null;
  const drawn = (id: string) => byId.has(id) && !moving?.has(id.slice(levelId.length + 1));
  const selected = new Set([...selection.selectedIds].map(onLevel));
  const hovered = selection.hoveredId && onLevel(selection.hoveredId);
  return (
    <group>
      {[...selected].filter(drawn).map(id => (
        <ElementHighlight3D key={id} element={byId.get(id)!} ctx={ctxOf(byId.get(id)!)} look="selected" />
      ))}
      {hovered && !selected.has(hovered) && drawn(hovered) && (
        <ElementHighlight3D key={hovered} element={byId.get(hovered)!} ctx={ctxOf(byId.get(hovered)!)} look="hovered" />
      )}
    </group>
  );
}

/**
 * What a drag has changed so far (state.preview), where it is now: the dragged
 * elements and what follows them, taken out of the floor's batch so that only
 * they are drawn again as the pointer moves.
 */
function LivePreview({ levelId, elements, batch, ctxWith }: {
  levelId: string;
  elements: Map<string, CanonicalElement>;
  batch: readonly Object3D[];
  ctxWith: (moved: Map<string, CanonicalElement>) => GeometryContext;
}) {
  const { preview, document: doc, selectedIds } = useCoreEditorState();
  const changed = preview && doc?.levelId === levelId
    ? [...preview.keys()].map(id => toSelectionId(levelId, id)).filter(id => elements.has(id)) : [];
  // A door or window takes its hole in the wall along
  const hosts = changed.map(id => elements.get(id)!).map(el => toSelectionId(levelId, el.attrs.host_id || el.hostId || '')).filter(id => elements.has(id));
  const ids = [...new Set([...changed, ...hosts])];
  const key = ids.join('|');
  useLayoutEffect(() => (key ? hideInBatch(batch, new Set(key.split('|'))) : undefined), [key, batch]);
  if (!doc || ids.length === 0) return null;
  const now = new Map(elements);
  const moving: CanonicalElement[] = [];
  for (const id of ids) {
    const el = doc.elements.get(id.slice(levelId.length + 1));
    if (!el) { now.delete(id); continue; }
    const at = preview?.has(el.id) ? { ...el, id } : elements.get(id)!;
    now.set(id, at);
    if (el.tableName !== 'mesh' && !el.attrs.mesh_file) moving.push(at);
  }
  const ctx = ctxWith(now);
  return (
    <group>
      {moving.map(el => <ElementHighlight3D key={el.id} element={el} ctx={ctx} look={selectedIds.has(el.id) ? 'selected' : 'plain'} />)}
    </group>
  );
}
