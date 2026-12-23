/**
 * Model group instance (spec model_group.yaml): CSV-only row at the group
 * origin; members carry `group_id`. Its frame shows while it is selected
 * (components/SelectionOverlay.tsx). Clicking any member selects the
 * whole instance (editorReducer SELECT).
 */
import type { ReactNode } from 'react';
import type { ElementModule, SelectionHandle } from './archetypes.ts';
import { registerElement } from './registry.ts';

export interface ModelGroupFacts { id: string }

const GROUP_INK = '#2f9e44';

export const modelGroupModule: ElementModule<ModelGroupFacts> = {
  table: 'model_group',
  discipline: 'annotation',
  archetype: 'point',
  prefix: 'mg',
  csvOnly: true,
  hiddenFromToolbar: true,
  isSnapTarget: false,
  csvHeaders: ['name', 'x', 'y', 'rotation', 'mirrored'],
  defaults: { name: '', rotation: '0', mirrored: '' },
  drawingFields: [],
  propertyFields: [
    { key: 'name', label: 'Name', type: 'text', group: 'identity' },
  ],
  layerStyle: { displayName: 'Groups', color: GROUP_INK, icon: '▣', order: 95 },
  renderZIndex: 950,

  geometry(el): ModelGroupFacts {
    return { id: el.id };
  },

  draw2D(): ReactNode {
    return null;
  },

  draw3D(): ReactNode {
    return null;
  },

  selectionAnchor(el) {
    return el.geometry === 'point' ? el.position : { x: 0, y: 0 };
  },

  selectionHandles(): SelectionHandle[] {
    return [];
  },
};

registerElement(modelGroupModule);
