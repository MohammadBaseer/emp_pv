# PostgreSQL as the job queue

Status: accepted.

## Context
The older design used BullMQ and Redis. The platform is small and already needs PostgreSQL.

## Decision
Runs are rows in PostgreSQL and the worker takes them in the same database.

## Consequences
One system to run and back up, and queue state is in the same transactions as the data. Throughput is limited; revisit if runs grow far beyond one worker.
