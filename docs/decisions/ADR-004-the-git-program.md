# ADR-004: Git through the git program

## Status
Accepted

## Date
2026-12-23

## Context
The Git page shows changes and commits, and talks to servers such as GitHub. A repository can hold settings and hooks that start
programs, and the owner may open a repository that came from someone else.

## Decision
SilentFiles starts the installed `git`. It refuses repositories with settings outside a list of harmless ones, points hooks to an
empty folder and allows only https, http and ssh. The GitHub token goes to git through the environment, only for github.com.

## Alternatives considered
- **A Git library.** It would remove the need for an installed program, and could behave differently from the git that the owner
  uses on the command line.

## Consequences
- Without `git`, the Git page can't work; everything else does. The Docker image brings git along.
- A repository with, for example, a custom merge driver has to be used on the command line.
