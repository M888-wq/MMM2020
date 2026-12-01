# Tooling Inventory

Taken on 2026-12-01 in a Claude Code cloud session. This session has hundreds of plugins installed, most unrelated to SS Trading. Only the relevant ones are listed. Many connectors failed to connect from this session because the network proxy blocks their hosts (noted below).

## Skills and agents we will use

| Area | Skill or agent | How it is used |
|---|---|---|
| Spec and planning | `agent-protocols:spec-driven-development`, `agent-protocols:planning-and-task-breakdown`, `agentic-council:strategist-mvp-scoping` | SPEC.md, PLAN.md, Lean scope |
| ADRs | `agent-protocols:documentation-and-adrs`, `agentic-council:chronicler-adr-template` | DECISIONS.md |
| Engineering discipline | `superpowers:test-driven-development`, `agent-protocols:incremental-implementation`, `superpowers:verification-before-completion`, `superpowers:systematic-debugging` | Every milestone; TDD on ledger, FX, sync |
| Accounting correctness | `finance:journal-entry`, `finance:reconciliation`, `finance:close-management`, `finance:financial-statements`, `agentic-council:finance-council` (Controller, Auditor, Treasurer lenses), `agentic-council:guardian-audit-trail-design` | Design and review of the ledger engine, invariants, close checklist |
| Small business workflows | `small-business:cash-flow-snapshot`, `small-business:invoice-chase`, `small-business:inventory-planner`, `small-business:month-end-prep`, `small-business:crm-autopilot` | Mined for workflow ideas in later milestones |
| Design | `frontend-design:frontend-design`, `agentic-council:artisan-design-system-architecture`, `design:accessibility-review`, `dataink:dashboard-design`, `dataink:data-visualization`, `dataink:table-design`, `dataviz` | Tokens, app shell, charts, tables, a11y |
| i18n | `agent-protocols:internationalization-and-localization`, `agentic-council:advocate-i18n-review` | Arabic, RTL, digits |
| Security | `agent-protocols:security-and-hardening`, `agentic-council:skeptic-threat-model`, `security-review`, agent `agent-protocols:security-auditor` | STRIDE model, milestone security reviews |
| Offline and mobile | `agentic-council:pathfinder-platform-audit`, `modern-web-guidance:modern-web-guidance` | PWA, service worker, low end Android |
| Testing | `agent-protocols:test-driven-development`, `agentic-council:craftsman-e2e-testing`, agent `agent-protocols:test-engineer` | Vitest, fast-check, Playwright |
| AI analyst | `claude-api`, `anthropic-skills:mcp-builder`, `agentic-council:oracle-ai-evaluation`, `agentic-council:oracle-prompt-engineering` | Milestone 5: MCP server, prompt, evaluation set |
| Reviews before each milestone | agents `agent-protocols:code-reviewer`, `agent-protocols:security-auditor`, `agentic-council:Controller`, `agent-protocols:accessibility-specialist` | Independent review passes |
| Research | `WebSearch` (standard), `web-fetch` agent | Live verification of versions, terms and regulations |

## Expected but not available from this session

| Tool | Status | Workaround |
|---|---|---|
| Cloudflare MCP connector | Failed to connect (proxy blocked) | Use Cloudflare docs and `cloudflared` CLI on Marc's laptop |
| Figma connector | Failed to connect (proxy blocked) | Design in code with the `/design` living style guide; screenshots for Marc's approval |
| GitHub MCP connector | Failed to connect | `git` and the session's GitHub access |
| Marc's laptop | Not attached | Laptop steps are written as runbooks for Marc to run |

## Not used (and why)

- Carta, investment banking, equity research, legal practice management, ads, SEO plugins: unrelated to this project.
- QuickBooks connector: SS Trading OS is the system of record; we only produce a QuickBooks compatible CSV export later.
- Hosted databases (CockroachDB, PlanetScale, Snowflake, BigQuery), Docker Desktop: conflict with the $0 and light footprint rules.

## Open source dependencies (planned, versions from npm on 2026-12-01)

| Package | Version | License |
|---|---|---|
| hono | 4.13.23 | MIT |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 | Apache-2.0 / MIT |
| better-sqlite3 | 13.2.0 | MIT |
| vite / vite-plugin-pwa | 8.4.0 / 2.0.0 | MIT |
| react | 19.3.1 | MIT |
| dexie | 4.4.7 | Apache-2.0 |
| i18next / react-i18next | 27.2.10 / 18.0.3 | MIT |
| @node-rs/argon2 | 2.2.2 | MIT |
| otplib | 13.6.0 | MIT |
| @simplewebauthn/server | 14.1.0 | MIT |
| zod | 4.6.7 | MIT |
| echarts | 6.1.0 | Apache-2.0 |
| vitest | 5.1.2 | MIT |
| fast-check | 4.11.0 | MIT |
| @playwright/test | 1.65.2 | Apache-2.0 |
| @modelcontextprotocol/sdk | 1.32.2 | MIT |
| @anthropic-ai/sdk | 1.16.0 | Apache-2.0 (API mode only, off) |
| typescript | 6.0.3 (pinned; 7.x not yet supported by typescript-eslint, ADR-001) | Apache-2.0 |
| age-encryption (backups, replaces the age CLI) | 0.3.1 | BSD-3-Clause |
| @hono/node-server | 2.1.11 | MIT |
| wouter (routing) | 3.13.0 | Unlicense |
| qrcode (2FA QR code) | 1.5.4 | MIT |
| tar (backup archives) | 8.0.4 | BlueOak-1.0.0 (permissive) |
| uuid | 14.0.3 | MIT |
| tsx, esbuild (dev and build) | 4.23.15, 0.28.2 | MIT |
| eslint, typescript-eslint | 10.16.0, 8.74.0 | MIT |
| fake-indexeddb (tests) | 6.2.8 | Apache-2.0 |
| @axe-core/playwright (accessibility tests) | 4.14.1 | MPL-2.0 (test only, not shipped) |
| Fonts via @fontsource: Space Grotesk, IBM Plex Sans, IBM Plex Sans Arabic, IBM Plex Mono | 5.3.0 | SIL OFL 1.1, self hosted |
| mkcert (LAN HTTPS, installed on the laptop, not a dependency) | check current release | BSD-3-Clause |

## Milestone 0 notes

- Drizzle ORM is deferred to Lean task L.12 (ADR-004 amendment); not installed.
- The design review used the `/design` page, automated axe checks and screenshots instead of Figma (the Figma connector could not connect from this session).
- A hook flagged the icon component as a data visualization; it is an icon set, so the visualization review does not apply yet. It will apply to the charts in later milestones.
