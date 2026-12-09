# Gemini first, behind a small interface

Status: accepted.

## Context
One model provider was enough for the first version.

## Decision
The API talks to the model through the Llm interface in apps/api/src/llm.ts, implemented for Gemini.

## Consequences
Another provider means one new implementation. Gemini quirks (tool calls written as text) are handled in the worker and llm.ts.
