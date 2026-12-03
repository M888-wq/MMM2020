# Costs

Target: $0 per month. Checked 2026-12-01. Every line must be re-checked before an account is created; no account is created without Marc's approval in chat.

| Component | Plan | Cost now | Limits and terms to watch | If we outgrow it |
|---|---|---|---|---|
| Marc's laptop | Existing | $0 | Electricity and wear; must stay on during work hours | Small VPS or managed hosting, see MIGRATION_TO_CLOUD (later) |
| Open source libraries | MIT and Apache-2.0 (see TOOLING.md) | $0 | License changes on upgrade | n/a |
| Cloudflare Tunnel + Access | Zero Trust Free, up to 50 users ([source](https://www.cloudflare.com/plans/sase-zero-trust.md)) | $0 | Needs a domain for a stable hostname; business use wording in the Self-Serve Subscription Agreement still to be read; Syria availability to be tested | Paid seats per user (check current price) |
| mkcert (local HTTPS on the LAN) | Open source tool | $0 | none | n/a |
| Domain name | Not bought | $0 now; about $10 to $15 per year if Option A in ADR-005 (ASSUMPTION, check registrar before buying) | **Only expected cash cost. Needs Marc's decision.** | n/a |
| Tailscale | Not used | $0 | Personal plan is for non-commercial use only ([source](https://tailscale.com/pricing?plan=personal)) | n/a |
| GitHub private repo and Actions | Existing account | $0 | Private repo Actions minutes are capped on free accounts (check the current monthly allowance before relying on it). The workflow runs only when `ss-trading-os/` changes; one run is mostly install, tests and a headless browser (ASSUMPTION: a few minutes, measure on the first run) | Self hosted runner on the laptop |
| OFAC SDN data | Public download from sanctionslistservice.ofac.treas.gov (redirects to a US government AWS storage host) | $0 | URL and format can change; reachability from Syria and Lebanon unknown, file upload is the fallback | n/a |
| Map tiles (OpenStreetMap) | Public tiles under the OSM tile usage policy | $0 | Heavy use not allowed; cache only what we view; reachability from Syria to be tested | Self hosted tiles or a paid provider |
| Cloud backup copy | An account the partners already own | $0 | Storage cap and terms for business files to be checked | Paid storage tier |
| Claude | Marc's existing subscription (Claude Code and Claude Desktop with local MCP) | $0 extra | Subscription usage limits | API mode stays off while the AI budget setting is $0 |
| Web push | Browser vendors' free push services | $0 | Delivery on Android in Syria and Lebanon to be tested | n/a |
| Email digest | Off | $0 | Built only if a free business option exists | n/a |
