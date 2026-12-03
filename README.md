# RCA Workbench (v05)

Local-first root cause analysis app built with plain HTML, CSS and JavaScript. It needs no backend and no build step.

## Run

- **GitHub Pages:** deploy the folder contents as they are (`index.html` sits at the root).
- **Local:** open `index.html` in a browser, or serve the folder (`python3 -m http.server`) and open `http://localhost:8000`.
- First start: use **Load example project…** and pick one of four demos with synthetic data: pump bearing failures, skin rash food & supplement diary, afternoon headaches (compact checklist counters), body shape & fitness (sports checklist, calorie tracker, weekly check-in).

## Modules

| Module | Main features |
|---|---|
| Dashboard | Counts, confirmed causes and open hypotheses, open questions, recent checklist runs, analysis results and activity |
| RCA Tree | SVG organic tree (causes as roots, problem as trunk, effects as branches, symptoms as leaves) on a directed causal graph. Add, edit, delete, connect, drag, zoom and pan. Auto layout keeps manual positions until you re-run it. Collapse branches, search, filter, highlight connected nodes, cycle detection and flagging, evidence links, SVG export |
| Data Collector | Variables (8 data types), activity observations, journal templates (daily, weekdays or weekly) with missing-entry calendar, filters, timeline charts, CSV export |
| Checklists | Several checklists per project. Compact mode (default; one line per item: No / N/A / Yes; each Yes tap adds a count or an amount step such as 100 g, saved as a count/amount variable) or verbose mode. Calorie tracking: standard food table (kcal per step) via "+ Add standard foods", live total saved as a "Calories" variable. Template builder (8 question types, mandatory flag, variables, thresholds, conditional display), runs, abnormal flags, de-duplicated observation generation, CSV export |
| Analysis | Correlation (Pearson and Spearman with scatter plot; category variables use a group comparison) and time series (trend and moving average). Saves results and links them to nodes |
| AI Assistant | Compact prompt (short keys, observation table, minified JSON) export for Expand, Challenge and Analyze with a selectable data scope. The prompt contains the real project data and the full response schema. Import validates syntax, schema version, project ID, schema, types, references, duplicate IDs and cycles, then shows a preview where you accept or reject each change. History of every exchange |
| Project Settings | Create, duplicate, archive, export, import and delete projects. Full backup and restore, integrity check, persistent-storage request, **Clear collected data** (removes observations, checklist runs and optionally analysis results / AI history, keeps tree, variables and templates) |

## Tree rule

Causes (root causes, contributing and external factors) reach consequences (intermediate effects, symptoms) only through the central problem. A direct cause → effect link is automatically split into cause → central problem → effect, in the editor, in AI imports, and with the "Route via central problem" fix for older data.

## Phone use

Dark mode (Settings → Appearance: Auto / Light / Dark). One-tap ▶ buttons per checklist, compact checklist mode by default on phones, collapsible filters, slimmer list cards. Bottom navigation, a full-screen tree with pinch zoom and a slide-up details sheet, full-screen dialogs, tables shown as cards, and larger touch targets. Use "Add to Home Screen" to run it like an app.

## Data

- Stored in **IndexedDB** (`rca-workbench` database). Clearing browser data deletes it, so export backups regularly.
- Project export and full backup are JSON files with a versioned schema (`schemaVersion`), and the app migrates older files on import.
- A Content Security Policy blocks all network connections. No data leaves the browser unless you export it.

## Structure

```
index.html
css/        main.css, components.css, tree.css
js/         theme-boot, utilities, food-data, data-model, database, project-manager, tree-editor, collector,
            checklist, correlation (stats + charts + analysis view), ai-export, ai-import,
            sample-data, app
assets/     icon.svg, vendor/chart.umd.js (Chart.js 4.4.1, MIT)
```
