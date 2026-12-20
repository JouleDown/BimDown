# BimDown (format spec, CLI, editor, Revit add-in)

## Structure
- `spec/` — BimDown format spec (YAML schemas)
- `cli/` — BimDown CLI (commands registered in `cli/src/index.ts`):
  - `init` new project with starter types; `build` validate + derive room boundaries (writes); `validate` same checks, read-only
  - `query` SQL via DuckDB; `sync` hydrate then write back to files; `info` summary; `schema` table fields
  - `render` level plan to PNG/SVG; `export` editor exports headless (sheets PDF/DXF, plans, IFC, glTF, xlsx)
  - `import-ifc` IFC2x3/IFC4/IFC4x3 → project; `publish` share link on bim.jouledown.com
  - `resolve-topology` generate mep_nodes; `mep-check` MEP connectivity; `clash` MEP clashes
  - `diff` compare two projects; `merge` combine projects, resolving ID conflicts
- `editor/` — 2D/3D editor component (npm workspace `bimdown-editor`, React + Three.js + Vite), consumed as source by the hosted web app
- `revit-addin/` — Revit plugin (C#) for import/export
- `sample_data/` — CSV/GeoJSON exports from Revit models
- `scripts/` — Migration and utility scripts

## Development
- Package manager: npm workspaces
- CLI build: `cd cli && npm run build`
- CLI dev: source is in `cli/src/`, uses tsup for bundling
- `bimdown export` bundles the editor's exporters (`editor/src/export/headless.ts`) into a lazy CLI chunk; tsup.config.ts stubs Vite-only imports. Keep that file free of DOM / React use
- Editor: `cd editor && npm run dev` (Vite, port 5174, serves `../sample_data`), `npm run build` (`tsc -b && vite build`)
- Editor src: `model/` (parse/serialize, tableRegistry), `renderers/` (2D SVG), `three/` (3D), `tools/`, `state/` (reducer), `i18n/`
- Shared with the CLI: roofSolver, stairCore, steelSections, mep clash/mepCheck, curtainEmbed, modelChecks, furnitureLibrary, verticalSpan, meshCheck in `editor/src` re-export `cli/src` files; keep those import-free (`editor/src/test/sharedWithCli.test.ts`). Spec columns are generated (`node editor/scripts/gen-spec-columns.mjs`)

## Format Key Concepts
- CSV for attributes; geometry layer is GeoJSON (2D/3D, `format_version` ≥ 2). SVG projects (`format_version: 1`) are no longer read (`scripts/svg-to-geojson.ts` converts them)
- Hosted elements (door, window, opening) are CSV-only with `position` (distance in project units from host wall start)
- Spaces are CSV-only seed points (x, y) — boundary auto-derived from walls
- IDs are level-scoped (unique within each lv-N/ directory)
- Materials use a fixed enum: concrete, steel, wood, clt, glass, aluminum, brick, stone, gypsum, insulation, copper, pvc, ceramic, fiber_cement, composite
- Any element can have optional `mesh_file` (GLB) for precise 3D visualization fallback

## Code Style
- TypeScript for CLI
- Prefer modern C# for revit-addin (primary constructors, collection expressions, pattern matching, records, file-scoped namespaces)

## Testing
- CLI tests: `cd cli && npm test` (vitest)
- Editor tests: `cd editor && npm test` (vitest), `node --test editor/scripts/*.test.mjs`
- Tests use `sample_data/rac_advanced/` for fixture data

### Revit Tests
- Test framework: TUnit with `Nice3point.TUnit.Revit` (integration tests inside Revit process)
- Test project: `revit-addin/Tests/BimDown.RevitTests.csproj`
- Build tests: `dotnet build revit-addin/Tests/BimDown.RevitTests.csproj`
- Run tests: requires Revit 2026 running
- Run non-SampleProject tests: `dotnet run --project revit-addin/Tests/BimDown.RevitTests.csproj -- --treenode-filter "/*/*/*/*[Category!=SampleProject]"`
- **Killing stuck test processes**: Find the parent dotnet process and kill it:
  1. `powershell -Command "(Get-Process -Id <PID>).Parent.Id"`
  2. `powershell -Command "Stop-Process -Id <parent_PID> -Force"`

## Sample Data
- `sample_data/rac_advanced/` is the reference CSV/GeoJSON dataset exported from Revit (5 levels, includes doors/windows hosted on global walls / curtain walls without base_level_id — exercises global hosts (editor `model/globalHosts.ts`, CLI `standsOnLevel` in vertical-span.ts) and hydrate's lowest-level base fallback). Repaired by `scripts/fix-rac-advanced.mjs`; keep `bimdown validate` at 0 issues
- Source Revit projects: `SourceRevitModels/*.rvt` (gitignored)

## Git Commits
- Do NOT add `Co-Authored-By` lines or any Claude/Anthropic signature to commit messages
- Commit messages: conventional commit style, no model attribution
