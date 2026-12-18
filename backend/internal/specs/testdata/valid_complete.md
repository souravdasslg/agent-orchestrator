---
id: F-12
title: CSV export
status: building
owner: pm
part_of: F-3
needs: [F-14]
replaces: [F-2]
---

## Why

People copy report tables into spreadsheets by hand, and big reports break the copy.

## Requirements

- R-1 Any report exports as CSV with the columns in docs/csv-columns.md
- R-2 A 50k-row report exports in under 3 seconds on CI
  Goal: under 2 seconds on a developer machine
- R-3 An empty report exports the header row only

## Not in this feature

Excel files (see D-4). Scheduled exports belong to F-13.

## Rollout notes

Ship behind the reports toolbar flag first.
