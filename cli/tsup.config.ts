import { readFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';
import pkg from './package.json' assert { type: 'json' };

// `bimdown export` bundles the editor's export code (editor/src/export/headless.ts):
// Vite-only imports are stubbed (`?url` assets, `import.meta.glob` of icon and
// block SVGs, CSS); the CJK font for PDFs is copied to dist/fonts.
const viteStubs = {
  name: 'vite-stubs',
  setup(build: any) {
    build.onResolve({ filter: /\?(url|raw)$/ }, (a: any) => ({ path: a.path, namespace: 'vite-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'vite-stub' }, () => ({ contents: 'export default ""', loader: 'js' }));
    // jspdf's Node build is CommonJS; a split chunk would only export it as default
    build.onResolve({ filter: /^jspdf$/ }, (a: any) => ({ path: 'jspdf', namespace: 'jspdf-esm', pluginData: a.resolveDir }));
    build.onLoad({ filter: /.*/, namespace: 'jspdf-esm' }, (a: any) => ({
      contents: "import * as m from 'jspdf/dist/jspdf.node.min.js'; export const jsPDF = m.jsPDF; export default m.default;",
      resolveDir: a.pluginData, loader: 'js',
    }));
    build.onLoad({ filter: /editor\/src\/.*\.tsx?$/ }, async (a: any) => {
      const src = await readFile(a.path, 'utf8');
      if (!src.includes('import.meta.glob')) return undefined;
      return { contents: src.replace(/import\.meta\.glob\(/g, '(() => ({}))('), loader: a.path.endsWith('x') ? 'tsx' : 'ts' };
    });
  },
};

// Shared settings for both the CLI and library entries.
// `clean` is intentionally NOT set here — cleaning is done once up-front by
// the package.json `build` script (`rm -rf dist && tsup`), so neither entry
// wipes the other's output.
const base = {
  format: ['esm'] as const,
  target: 'node20' as const,
  platform: 'node' as const,
  splitting: false,
  sourcemap: false,
  clean: false,
};

export default defineConfig([
  // CLI executable — single bundled entry with shebang. Also copies the spec
  // directory alongside the bundle so the installed `bimdown` binary can find
  // YAML schemas at runtime (see getSpecDir() in cli/src/schema/registry.ts).
  {
    ...base,
    entry: { cli: 'src/index.ts' },
    // Commands loaded with import() (import-ifc and its web-ifc) become their
    // own chunks, so the other commands don't load them.
    splitting: true,
    // createRequire: bundled CommonJS (jspdf) can require() the external deps
    banner: { js: "#!/usr/bin/env node\nimport { createRequire as __bdCreateRequire } from 'node:module';\nconst require = __bdCreateRequire(import.meta.url);" },
    esbuildOptions(o) { o.jsx = 'automatic'; },
    define: {
      CLI_VERSION: JSON.stringify(pkg.version),
      'import.meta.env': '{}',
    },
    loader: { '.svg': 'text', '.css': 'empty', '.png': 'empty', '.woff2': 'empty', '.ttf': 'empty' },
    esbuildPlugins: [viteStubs],
    noExternal: [/\?(url|raw)$/],
    dts: false,
    onSuccess: 'cp -R ../spec dist/spec && mkdir -p dist/fonts && cp ../editor/src/assets/fonts/NotoSansSC-Regular-subset.ttf ../editor/src/assets/fonts/OFL.txt dist/fonts/',
  },
  // Library entry — `import { ... } from 'bimdown-cli'`. Emits .d.ts for
  // consumers and no shebang.
  {
    ...base,
    entry: { lib: 'src/lib.ts' },
    dts: true,
  },
]);
