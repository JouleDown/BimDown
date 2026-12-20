# BimDown CLI

Command-line tool for BimDown, an open, plain-text BIM format: a building is a folder of CSV attribute tables and GeoJSON geometry, one folder per level, that people, scripts and AI agents can read, edit, diff and query with SQL. The CLI validates and builds projects, renders floor plans to PNG or SVG, loads models into DuckDB for SQL queries, imports IFC, checks MEP connectivity and clashes, diffs and merges projects, and publishes share links. It is the toolchain behind the BimDown agent skill for Claude Code, Codex, Cursor and other coding agents.

Format spec, agent skill and examples: [NovaShang/BimDown](https://github.com/NovaShang/BimDown). Free web app (AI modeling from text, sketches or photos, browser editor, IFC export): [bim.jouledown.com](https://bim.jouledown.com).

```bash
npx bimdown-cli@latest init my-building
npx bimdown-cli@latest validate my-building
```

## Install

```bash
npm install -g bimdown-cli
```

On npm 11+ the install may end with an `npm warn install-scripts … sharp@…` notice. It is harmless: sharp (used only for `bimdown render` PNG output) ships prebuilt binaries, so its skipped install check isn't needed.

From source:

```bash
cd cli
npm install
npm run build
```

## Commands

### `bimdown publish <dir>`

Uploads the project anonymously and prints a public share link on bim.jouledown.com (default expiry 7 days, `--expires 24h`). Override the server with `--api <url>` or `BIMDOWN_API`.

### `bimdown init <dir>`

New project: metadata, a level, a grid and starter types (`--units m|mm|ft|in`, default m).

### `bimdown build <dir>` / `bimdown validate <dir>`

`build` checks the project (directory structure, CSV headers, required fields and enums, ID format and uniqueness, references, GeoJSON geometry, model and MEP checks), writes safe fixes and derives room boundaries (`space.geojson`). `validate` runs the same checks without writing anything.

```bash
node dist/index.js validate ../sample_data/rac_advanced
```

Output is one issue per line, prefixed with the file path:

```
lv-1/door.csv:3  id "x-1" has wrong format, expected "d-..."
global/level.csv:5  required field "elevation" is empty
lv-2/wall.geojson:feature[0]  missing properties.id
```

### `bimdown render <dir>`

Render a level's plan to PNG, or SVG when `-o` ends in `.svg` (`-l lv-2` for another level).

### `bimdown query <dir> <sql>`

Hydrate the project into an in-memory DuckDB instance and execute SQL. All CSV partitions are unioned into logical tables, and computed geometry columns (length, area, coordinates, bounding boxes) are injected from the GeoJSON files.

```bash
# Tabular output
node dist/index.js query ../sample_data/rac_advanced "SELECT id, material, length FROM wall WHERE length > 10 LIMIT 5"

# JSON output
node dist/index.js query ../sample_data/rac_advanced "SELECT id, width FROM door LIMIT 3" --json
```

### `bimdown sync <dir>`

Hydrate into DuckDB, then dehydrate back to files — strips computed columns, re-partitions rows by level, and writes CSVs.

```bash
node dist/index.js sync ../sample_data/rac_advanced
```

### `bimdown info <dir>`

Print project summary: levels with elevations, element counts per level, and totals.

```bash
node dist/index.js info ../sample_data/rac_advanced
```

### `bimdown schema [table]`

Print the resolved schema for a table, showing CSV fields, computed fields, types, and constraints. Without a table it prints a short index (one line per table with its key fields); `--all` prints every table in full.

```bash
node dist/index.js schema wall
node dist/index.js schema        # index of all tables
node dist/index.js schema --all  # every table in full
```

### `bimdown export <dir> <format>`

The web editor's exports, headless: `sheets-pdf` (the sheet set of `global/sheet.csv` + `sheet_viewport.csv`, one page per sheet), `sheets-dxf` (one DXF per sheet, paper mm), `pdf` (plans to scale with a title block, one page per level; `--scale`, `--paper`, `--discipline`, `-l`), `dxf` (one plan per level, model coordinates), `ifc` / `ifc4`, `glb`, `xlsx` (schedules). Files go to `<dir>/exports/` (`-o` to change); `--lang zh` for Chinese labels.

```bash
bimdown export ./house sheets-pdf
bimdown export ./house dxf -l lv-1
```

### `bimdown import-ifc <file.ifc> <outdir>`

Convert an IFC2x3 / IFC4 / IFC4x3 model (Revit, ArchiCAD, …) into a new BimDown project with web-ifc: storeys become levels; walls (with layered wall types), curtain walls, doors / windows / openings hosted on their walls, slabs, roofs, ceilings, spaces, columns, beams, footings, stairs, railings, grids and MEP runs / fittings / terminals / equipment with their systems become BimDown elements. Wall ends are joined and room separators added so rooms close; then `build` runs and the report lists what was skipped (with reasons) and any room problems. Elements with no BimDown table (proxies, site objects, skylights in roofs …) are kept as `mesh` rows with GLB files under `mesh/`, and glazed roofs keep their panes and frames as a `mesh_file`; `--no-meshes` leaves those out (text-only output). `--json <path>` also writes the report. The same converter runs in the browser (Import IFC in the web app).

```bash
bimdown import-ifc Duplex_A.ifc ./duplex
```

### MEP, diff and merge

- `bimdown resolve-topology <dir>`: join coincident MEP run ends, generate `mep_node`s, fill connectivity.
- `bimdown mep-check <dir>`: MEP connectivity report (open ends, unresolved ports, system mismatches, overloaded circuits …); exit code 1 on warnings.
- `bimdown clash <dir>`: MEP clash detection against structure, other MEP and unopened slabs / walls (`--tolerance`, `--clearance`).
- `bimdown diff <dirA> <dirB>`: element-level differences (+, -, ~).
- `bimdown merge <dirs...> -o <out>`: merge projects, resolving ID conflicts.

## Development

```bash
npm run dev          # watch mode
npm test             # run vitest
npm run test:watch   # vitest watch mode
```

## Architecture

```
src/
  index.ts              # CLI entry point (commander)
  schema/
    types.ts            # TypeScript types for schema definitions
    loader.ts           # Parse YAML schemas, resolve mixin inheritance
    registry.ts         # Table registry: name -> resolved fields, prefix
  validate/
    index.ts            # Orchestrate all validation checks
    structure.ts        # Directory structure validation
    csv.ts              # CSV header, required field, enum validation
    ids.ts              # ID format + uniqueness validation
    geojson.ts          # GeoJSON geometry validation
    references.ts       # Foreign key / reference validation
  duckdb/
    engine.ts           # DuckDB lifecycle and query execution
    hydrate.ts          # CSV partition union + GeoJSON geometry injection
    dehydrate.ts        # Strip computed columns, re-partition, write CSVs
  utils/
    csv.ts              # CSV read/write with BOM and quote handling
    geojson.ts          # GeoJSON parsing and geometry extraction
    fs.ts               # Directory traversal, level discovery
```
