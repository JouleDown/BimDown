/**
 * `bimdown export`: the editor's own exports (sheet sets, plan PDF / DXF, IFC,
 * glTF, schedules) run headless. The editor code is bundled into this chunk
 * by tsup (see tsup.config.ts), so only this command loads it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportProject, EXPORT_FORMATS, type ExportFormat, type HeadlessExportOptions } from '../../../editor/src/export/headless.ts';
import { CJK_FONT_FILE } from '../../../editor/src/export/drawing/pdfFont.ts';
import type { DataSource } from '../../../editor/src/utils/dataSource.ts';

export { EXPORT_FORMATS };

/** Read-only DataSource over a project directory. */
export function dirDataSource(root: string): DataSource {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(e => {
    if (e.startsWith('.')) return [];
    const full = join(dir, e);
    return statSync(full).isDirectory() ? walk(full) : [relative(root, full).split(sep).join('/')];
  });
  const file = (p: string) => {
    const full = resolve(root, p);
    return full.startsWith(resolve(root) + sep) && existsSync(full) ? full : null;
  };
  return {
    async fetchText(p) { const f = file(p); return f ? readFileSync(f, 'utf8') : null; },
    async fetchBinary(p) {
      const f = file(p);
      if (!f) return null;
      const b = readFileSync(f);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    },
    async listFiles() { return walk(root); },
    async saveFile() { throw new Error('read-only'); },
    async resolveUrl(p) { return p; },
    watchChanges() { return () => {}; },
  };
}

/** The CJK font for PDF text outside Latin-1: shipped next to the bundle (dist/fonts), else the editor source tree. */
function fontLoader() {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, 'fonts', CJK_FONT_FILE), join(here, '../../../editor/src/assets/fonts', CJK_FONT_FILE)];
  return async () => {
    const f = candidates.find(existsSync);
    if (!f) throw new Error(`font ${CJK_FONT_FILE} not found`);
    const b = readFileSync(f);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  };
}

/** three's GLTFExporter reads blobs with FileReader, which Node lacks. */
function ensureFileReader() {
  const g = globalThis as any;
  if (g.FileReader) return;
  g.FileReader = class {
    result: ArrayBuffer | string | null = null;
    onload: ((e: unknown) => void) | null = null;
    onloadend: ((e: unknown) => void) | null = null;
    private done(r: ArrayBuffer | string) { this.result = r; this.onload?.({ target: this }); this.onloadend?.({ target: this }); }
    readAsArrayBuffer(b: Blob) { b.arrayBuffer().then(r => this.done(r)); }
    readAsDataURL(b: Blob) {
      b.arrayBuffer().then(r => this.done(`data:${b.type || 'application/octet-stream'};base64,${Buffer.from(r).toString('base64')}`));
    }
  };
}

export interface ExportCommandOptions extends Omit<HeadlessExportOptions, 'fontLoader'> {
  /** Output directory; default <dir>/exports. */
  out?: string;
}

/** Run an export and write its files; returns the written paths. */
export async function runExport(dir: string, format: string, opts: ExportCommandOptions = {}): Promise<{ paths: string[]; summary: string }> {
  if (!(EXPORT_FORMATS as readonly string[]).includes(format)) {
    throw new Error(`Unknown format "${format}" (one of: ${EXPORT_FORMATS.join(', ')})`);
  }
  const root = resolve(dir);
  if (!existsSync(join(root, 'global', 'level.csv'))) throw new Error(`${dir} is not a BimDown project (no global/level.csv)`);
  ensureFileReader();
  const { out, ...rest } = opts;
  const r = await exportProject(dirDataSource(root), format as ExportFormat, { name: basename(root), ...rest, fontLoader: fontLoader() });
  const outDir = resolve(out ?? join(root, 'exports'));
  mkdirSync(outDir, { recursive: true });
  const paths = r.files.map(f => {
    // Project file names travel in URLs: no %, # or control characters
    // eslint-disable-next-line no-control-regex
    const p = join(outDir, f.name.replace(/[%#\u0000-\u001f]/g, '_'));
    writeFileSync(p, f.data);
    return p;
  });
  return { paths, summary: r.summary };
}
