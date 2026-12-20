---
id: F-9
title: Sessions, not cookies
status: planned
needs:
  - F-7
  - F-7
replaces:
  - F-8
---

## Why

Short-lived session tokens avoid cookie rotation bugs.

## Requirements

- R-1 Active sessions expire after 30 days of inactivity
