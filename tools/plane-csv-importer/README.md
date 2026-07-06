# Plane CSV Importer

Local CSV-to-Plane issue importer for the self-hosted Intelligensi.OS Plane instance.

The importer reads a CSV file, checks for duplicate issue titles in the target project, and creates missing issues through the Plane API. It is intentionally script-first so the parsing and API logic can later be reused by a small internal upload UI.

## CSV Columns

Supported columns:

- `Title`
- `Description`
- `Priority`
- `Labels`

Accepted priority values are mapped to Plane priorities:

- `urgent`: `urgent`, `critical`, `blocker`
- `high`: `high`
- `medium`: `medium`, `normal`
- `low`: `low`, `lowest`
- `none`: `none`, `no`

Recognized but currently unsupported columns are logged and ignored:

- `State`
- `Assignee`
- `Module`
- `Epic`
- `Estimate`
- `Due Date`

## Configuration

Copy the example environment file if you want local defaults:

```bash
cp tools/plane-csv-importer/.env.example .env
```

Required environment variables:

```bash
PLANE_BASE_URL=https://plane.intelligensi.ai
PLANE_API_TOKEN=your_token_here
PLANE_WORKSPACE_SLUG=intelligensi-ai
PLANE_PROJECT_ID=deploy-studio
```

`PLANE_PROJECT_ID` may be a Plane project ID or a project identifier. The script tries to resolve identifiers by listing workspace projects before creating issues.

## Usage

Start the drag-and-drop UI:

```bash
npm run plane-importer:ui
```

Then open:

```text
http://127.0.0.1:4177
```

The UI keeps `PLANE_API_TOKEN` server-side. Users can upload a `.csv`, choose dry run, check, import, undo preview, or confirmed undo, and review the summary/log output in the browser.

The project dropdown is populated from Plane for the selected workspace. The project field remains editable so an operator can paste a project UUID directly if needed.

Dry run:

```bash
PLANE_BASE_URL=https://plane.intelligensi.ai \
PLANE_API_TOKEN=your_token_here \
PLANE_WORKSPACE_SLUG=intelligensi-ai \
PLANE_PROJECT_ID=deploy-studio \
npm run import:plane -- ./deploy_studio_plane_import.csv --dry-run
```

Read-only API check:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv --check
```

Real import:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv
```

Undo preview:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv --undo
```

Confirmed undo:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv --undo --confirm
```

Undo deletes only existing issues whose titles exactly match CSV `Title` values in the target project. It skips rows that do not match an existing issue. Use the preview command first.

CLI flags can override environment variables:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv \
  --base-url https://plane.intelligensi.ai \
  --workspace intelligensi \
  --project deploy-studio \
  --token your_token_here
```

## Safety

- `--dry-run` prints the issues that would be created without calling the Plane API.
- `--undo` previews matching issues that would be deleted.
- `--undo --confirm` deletes matching issues.
- Before creating issues, the script fetches existing project issues and skips rows with duplicate titles.
- Unsupported fields are warnings, not hard failures.
- API validation and network errors are logged per issue; the import continues with later rows.
