# Frontend Style Guide

This guide keeps the workbench visually coherent and implementation-friendly as
the UI grows.

## Product Feel

The workbench should feel like a compact engineering studio:

- calm, technical, and legible
- dense without feeling cramped
- expressive through structure, not decoration
- immersive when editing, efficient when reviewing

## Visual Rules

### Color

- default to soft neutrals and cool technical tones
- use warm accent color for active operations, selection emphasis, and warnings
- use cool accent color for navigation, mode, and structural emphasis
- avoid large saturated fills unless they encode an important state

### Typography

- headers should be strong and fast to scan
- body text should stay quiet and readable
- labels and metadata should use muted contrast, not tiny unreadable text
- monospace is for data, logs, coordinates, IDs, and scripted content

### Surfaces

- separate persistent tools with flush docks and dividers; reserve floating layers for temporary prompts
- keep radius, spacing, and shadow language consistent
- panels inside editing workspaces should feel lighter than app-shell chrome
- if a panel competes with the viewport, move it into a drawer or tab

## Layout Rules

### Workbench

- viewport is the primary surface
- inspectors, object trees, libraries, and reports are secondary surfaces
- secondary surfaces should be docked, tabbed, or collapsible
- avoid whole-page scrolling when panel scrolling will do

### Desktop Editor Chrome

- Use the shared sizing, focus and color rules in `apps/desktop-shared/ui/editor-chrome.css`. Keep adjacent actions at a consistent height and preserve larger touch targets on compact screens.
- Keep navigation and model controls within reach without covering the inspector. Put project actions first in Hub and align deployment choices in Installer.
- In Workbench, give the scene any space released by hidden docks. Keep edits intact, update picking geometry on resize and reveal the relevant dock when a task needs it.
- Treat the dock layout as a view preference, not a command. Restore only the arrangement and sizes, never navigation, a solve, installation or an automatic connection. Every drag must have a keyboard-accessible menu alternative.
- Keep dock identities and controls built into Workbench. Store packages contribute operators and templates through the project catalog, not scripts that mount panels or replace navigation. GUI and scripted navigation should reveal the same built-in surface, even when its tab was hidden.

### Immersive Modes

- immersive mode should remove non-essential chrome
- tools/help should live outside the scene when possible
- scene overlays should only remain when they directly support editing

### Large Data

- use virtualization for long lists and histories
- use chunked browsing for large result sets
- keep rendering scoped to what the user can currently see or meaningfully use

## Interaction Rules

### One Task Per View

Name the user's immediate goal with a verb before adding controls. A task view
keeps its inputs, next action, result and recovery together. Persistent navigation
switches tasks; it is not a second toolbar of everything the product can do.
Keep blocking problems visible in the task where they can be fixed.

Use **1 / 2 / 3** as a design budget, not a law about human attention:

- **1** activation for the usual next action once its prerequisites are met.
- **2** navigation choices from an unobstructed shell to a main functional page
  (for example, Home > Library). A sibling page needs only its own tab.
- **3** choices to reveal an occasional task or detail (Home > Library > Manage library).

Count actual menu opens, choices and disclosure toggles, not screen URLs. Data
entry, file pickers, authentication and destructive confirmations are part of
doing the work, not reaching it; never bypass them to meet the budget. If reaching
a task requires a fourth choice, first reconsider the grouping rather than adding
a permanent button. Test with real navigation, keyboard access and narrow panels.
Keep drafts and selection when switching tasks. Where automation is available,
compare its reported destination with what is actually visible.

### Editing

- direct manipulation should be preferred for geometry edits
- parameter editing should remain available alongside dragging
- selection should be visible, reversible, and multi-select friendly

### Controls

- frequent actions should have both click and shortcut paths when practical
- advanced controls should group by task, not implementation detail
- buttons near the viewport should justify their presence; otherwise dock them

### Feedback

- loading, error, and success states should be explicit
- failures should explain what the user can do next
- long-running actions should surface progress or heartbeat information

## Implementation Rules

### React/Next

- keep domain/state transforms in `src/lib` or focused hooks/helpers, not buried
  in render blocks
- components should prefer composition over giant condition-heavy files
- split workbench surfaces by responsibility so one interaction does not force
  a full-page rerender

### Styling

- use the shared tokens in `globals.css` first
- introduce new tokens when a pattern repeats, not for one-off tweaks
- avoid local color drift; new colors should map back to the established theme

### Performance

- viewport and large lists get first-class performance attention
- prefer incremental rendering, memoized structure boundaries, and coarse-grain
  rerender isolation where it materially helps
- do not pay complexity costs before profiling suggests a real bottleneck

## Avoid

- marketing-style hero layouts inside tooling surfaces
- oversized controls that waste viewport area
- deeply nested modal flows for common editing actions
- mixing transport/API logic directly into presentational components
- introducing new visual motifs without aligning them to existing tokens
