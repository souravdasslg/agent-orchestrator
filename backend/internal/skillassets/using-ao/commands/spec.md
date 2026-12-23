# ao spec

Feature specs say what each feature of a project does, rule by rule. They live in
Orchestrator, not in the repository: spec files in a `specs/` folder are out of date.
Features are named `F-3`, rules `R-2`, and together `F-3 R-2`. In Orchestrator Chat,
prefer the tools `spec_list`, `spec_show`, `spec_propose` and `spec_generate`: they
take the same input as these commands.

## Before you change how something behaves

```bash
ao spec list --file src/chat/history.ts --file src/chat/send.ts   # rules that name these files
ao spec list --query "failed uploads"                             # rules about these words
```

Each match is one short sentence. Read the exact text of the rules you touch:

```bash
ao spec show F-3 --rules R-2,R-7
```

## To learn how a feature works

```bash
ao spec list             # every feature in one line
ao spec show F-3         # the short version: read this first
ao spec show F-3 --full  # everything, only when the short version is not enough
```

The short version says which rules may be out of date because their code changed.
Check the code before you rely on those.

## When a rule should change

Send the whole new text. The user sees what changed and decides.

```bash
ao spec show F-3 --full > spec.md
# edit spec.md
ao spec propose --feature F-3 --file spec.md --summary "Keep drafts for a week"
ao spec propose --feature new --file spec.md
```

- Keep the ids of rules that stay. Give a new rule the next free number.
- Start with `## Summary`, one or two plain sentences. `## Outline` lists each rule
  once as a short sentence, like `- Drafts stay for a week (R-4)`.
- Put the file that does it at the end of a rule, in backticks. That is how others find it.

## Specs for code that has none

Only when the user asks:

```bash
ao spec generate              # agents read the code and write the specs
ao spec generate --readable   # add a short version to long specs
```

It starts read-only agents and returns at once. The user watches them in the Specs tab
and decides there what is saved.

In chat, link a feature as `[F-3 Drafts](ao://projects/{project-id}/specs/F-3)`.
