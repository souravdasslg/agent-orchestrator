# About this fork

This is an independent fork of [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator). It is not the official app and is not made or supported by Orchestrator.inc.

## What it adds

**Crew.** Each project gets a small team of named agents: a Captain, a Designer, a Builder, QA and a Reviewer to start with, plus any you write yourself. Every member is a full agent with its own session and a clean context. They know who else is on the team, talk to each other in a shared room for each job, and you can watch that room live and join in. Paste a Figma link and the Designer is pulled in; the Captain plans the job and waits for your yes before anyone writes code.

Work in progress. The first piece is the Crew page and room, running on sample data in the browser preview.

## How it stays current

`main` is this fork's own line. Upstream's `main` is merged into it every few days, so its bug fixes keep arriving. New features go in new files where possible, and upstream's files get one-line hooks, so those merges stay small.

## Licence

Apache License 2.0, the same as upstream. Files we changed are marked by the git history of `main`. The Orchestrator.inc name and logo belong to their owners; nothing this fork ships uses them as its own.
