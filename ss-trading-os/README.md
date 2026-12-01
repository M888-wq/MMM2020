# SS Trading OS

Private operating system for SS Trading LLC: CRM, compliance screening, double entry accounting with dated multi currency rates, market price tracking, and later purchasing, landed cost, inventory, invoicing and an AI analyst. Bilingual (Arabic and English), offline first, self hosted for $0 on Marc's laptop.

**Status (2026-12-01): specification stage. No application code yet.** Waiting for approval of the documents below (gate G0 in the plan).

| Document | What it covers |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Scope, Lean Release, rules, acceptance criteria, open questions |
| [docs/PLAN.md](docs/PLAN.md) | Milestones, tasks, gates, what is needed from Marc |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Tables, ERD, accounting invariants |
| [docs/DECISIONS.md](docs/DECISIONS.md) | ADRs for stack, remote access, sync, money math, backups |
| [docs/COSTS.md](docs/COSTS.md) | Every component and its free tier terms |
| [docs/TOOLING.md](docs/TOOLING.md) | Skills, agents, connectors, dependencies |

This folder lives inside the `MMM2020` repository for now; it is independent of the LinkedIn extension in the repository root.

Writing rule check (no en dashes or em dashes):

```bash
node ss-trading-os/scripts/check-dashes.mjs
```
