# Polling instead of Socket.IO

Status: accepted.

## Context
The design documents mention Socket.IO.

## Decision
The web app polls the API for changes.

## Consequences
Simple, works behind any proxy. Updates can lag by seconds.
