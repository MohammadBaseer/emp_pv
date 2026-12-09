# Coolify instead of AWS and Terraform

Status: accepted.

## Context
Early design pointed at AWS with Terraform.

## Decision
Deploy two apps to Coolify from main; CI calls its API.

## Consequences
Little to operate, no infrastructure code. Fewer scaling options. See docs/architecture/deployment.md.
