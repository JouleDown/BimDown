/**
 * What the settings bar shows of each drawing tool, most wanted first: what
 * people change between one element and the next. The rest is behind the
 * bar's button, as is what a narrow plan has no room for. `type` is the type
 * list; sizes a type owns are not offered with it. A tool not named here (or
 * a new setting) shows what it has behind the button.
 */
const WALL = ['type', 'wall_modes', 'height', 'wall_loc', 'thickness'];
const SECTION = ['shape', 'size_x', 'size_y'];
const RUN = ['system_type', 'size_x', 'size_y', 'start_z', '__slope', 'vertical', 'ortho'];

const ROWS: Record<string, string[]> = {
  wall: WALL,
  structure_wall: WALL,
  curtain_wall: [...WALL, 'u_grid_count', 'v_grid_count'],
  room_separator: ['wall_modes'],
  door: ['type', 'width', 'height', 'hinge_position', 'operation'],
  window: ['type', 'width', 'height', 'base_offset', 'operation'],
  opening: ['shape', 'width', 'height'],
  'opening:shaft': ['top_level_id', 'top_offset', 'base_offset'],
  column: ['type', 'height', 'rotation', ...SECTION],
  structure_column: ['type', 'height', 'rotation', ...SECTION],
  slab: ['type', '__face', 'thickness', 'base_offset', 'function'],
  structure_slab: ['type', '__face', 'thickness', 'base_offset', 'span_direction'],
  ceiling: ['type', 'height_offset'],
  'ceiling:by_room': ['type', 'base_offset'],
  roof: ['type', 'roof_type', 'slope', '__overhang', 'thickness'],
  'roof:dormer': ['type', '__dormer_kind', '__dormer_width', '__dormer_front', 'slope'],
  stair: ['stair_type', 'width', 'step_count', 'stair_check', 'going'],
  'stair:sketch': ['__sketch_mode', '__railings', 'base_offset'],
  stair_landing: ['thickness', 'base_offset'],
  stair_run: ['width', 'step_count'],
  ramp: ['width', 'start_z', 'end_z', 'ramp_slope'],
  railing: ['type', 'height', 'base_offset'],
  space: ['name'],
  foundation: ['type', 'width', 'length', 'thickness', 'base_offset'],
  beam: ['type', 'start_z', 'end_z', ...SECTION],
  'beam:beam_system': ['type', '__spacing', '__span', ...SECTION],
  brace: ['type', 'start_z', 'end_z', ...SECTION],
  beam_system: ['type', 'spacing', 'direction'],
  duct: RUN,
  pipe: RUN,
  conduit: RUN,
  cable_tray: RUN,
  mep_node: ['kind', '__kind_duct'],
  equipment: ['__starter_key', 'rotation', 'equipment_type'],
  terminal: ['__starter_key', 'rotation', 'terminal_type'],
  'terminal:array': ['__starter_key', 'array_spacing', 'array_pipe', 'array_count'],
  dimension: ['dim_mode'],
  text_note: ['paper_size'],
  tag: ['content', 'tag_all'],
  furniture: ['type', 'family', 'variant', 'rotation'],
};

export const rowOf = (table: string, variantId?: string): string[] => ROWS[`${table}:${variantId}`] ?? ROWS[table] ?? [];

/** Their value says what they are: no name before them in the row. */
export const SPEAKS = new Set(['roof_type', 'stair_type', 'shape', 'operation', 'system_type', 'function', 'equipment_type', 'terminal_type', '__starter_key', '__face', '__dormer_kind', '__sketch_mode', 'dim_mode', 'content', 'family', 'variant']);

/** Two texts of a setting mean the same ("0" and "0.0"; empty and missing). */
export function sameValue(a = '', b = ''): boolean {
  return a === b || (a.trim() !== '' && b.trim() !== '' && Math.abs(Number(a) - Number(b)) < 1e-6);
}
