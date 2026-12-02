# Go live checklist (Lean Release)

Version 2026-12-02. The real copy starts with an empty database. Nothing from the development copy on the Mac is carried over. Each step says who does it. Steps marked **Marc** create accounts in Marc's name or need his hands on the laptop, so Claude cannot do them.

## 1. Remote access, free route (ADR-005 option B, chosen by Marc on 2026-12-02)

Goal: Ihsan in Beirut and Marc anywhere reach the app at one fixed https address, with $0 spent and no card on file.

Setup:
- A free domain from eu.org.
- A free Cloudflare account, holding that domain's DNS.
- A Cloudflare Tunnel (`cloudflared`) running on the laptop. It opens no port on the laptop or the router.
- The app's own sign in (password plus authenticator code) stays the only lock. Cloudflare "Access" is left off because its signup may ask for a card (unverified, see risks).

| # | Step | Who | Notes |
|---|---|---|---|
| 1.1 | Create a free DNS zone at a free DNS host (for example ClouDNS) for the name you want, for example `sstrading-ops.eu.org` | Marc | eu.org only accepts a request when the name's nameservers already answer for it |
| 1.2 | Create an eu.org account at nic.eu.org and request the name, giving the step 1.1 nameservers | Marc | Uses your name and email. Approval: community reports range from days to months; one recent report says new requests are paused (unconfirmed) |
| 1.3 | When eu.org approves: create a free Cloudflare account, add the domain, and switch the eu.org nameservers to the two Cloudflare gives you | Marc | **Stop if Cloudflare asks for a card for the free plan**, and tell Claude: that breaks the $0 rule and needs your decision |
| 1.4 | Install `cloudflared` on the laptop, run `cloudflared tunnel login`, `cloudflared tunnel create sstos`, route `app.<your domain>` to `http://localhost:8080`, install it as a service | Claude, with Marc at the laptop | Claude writes the exact commands for the laptop's OS on the day |
| 1.5 | Set `SSTOS_PUBLIC_URL=https://app.<your domain>` in `.env`, restart | Claude | The app then uses secure cookies and HSTS automatically (tested) |
| 1.6 | Reachability test: Ihsan in Lebanon and Marc, each on mobile data and on home Wi Fi | Marc and Ihsan | Must pass before real data goes in (SPEC U1) |

Risks to know before relying on it:
- **eu.org approval time** is outside our control. Fallback (option A): buy a domain for about $10 to $15 a year (ASSUMPTION; check the price first). It needs your approval.
- **Cloudflare and Syria:** Cloudflare's published sanctions stance lists Syria under US sanctions and has not been updated for the 2025 changes. Reaching the app from Damascus is untested. Test 1.6 tells us. If it fails, the app still works on the laptop's local network in Damascus.
- **Shared address for rate limits:** behind the tunnel every visitor reaches the app from the laptop itself, so the sign in rate limit is shared by both partners. That is fine for two people; account lockout still works per person.

## 2. The real copy on the laptop

| # | Step | Who |
|---|---|---|
| 2.1 | Fresh install folder, `SSTOS_INSTANCE=live` (removes the yellow development banner), new field encryption key | Claude, with Marc at the laptop |
| 2.2 | Start on boot (launchd service from LAPTOP_SETUP.md) and check it restarts after a power cut | Claude, then Marc tests by restarting |
| 2.3 | Backups: create the two `age` keys (one each for Marc and Ihsan, kept off the laptop), set the two off laptop backup folders, run one backup, then a restore test on another machine | Claude and Marc |
| 2.4 | Owner account for Marc, then the Partner invite for Ihsan, sent privately once 1.6 passes | Claude creates the links; Marc sends Ihsan's |
| 2.5 | Both phones: install to home screen, sign in, log one offline test visit, confirm it syncs once, then delete it | Marc and Ihsan |

## 3. First real data (no invented numbers)

| # | Step | Who |
|---|---|---|
| 3.1 | Compliance: import the OFAC list, "Screen all due", decide every possible match with a written reason | Marc |
| 3.2 | Cash accounts that really exist (for example "Marc wallet USD", "Ihsan Beirut USD"), with opening balances entered as partner contributions on the day they are counted | Marc and Ihsan |
| 3.3 | Today's SYP and LBP parallel rates, QUOTED with the exchange office and date | Marc (Damascus), Ihsan (Beirut) |
| 3.4 | Supplier replies to the 2026-11-29 price requests, entered as market prices (QUOTED, who and when) | Ihsan |
| 3.5 | Partnership agreement: record status "draft" and the lawyer's name when chosen | Marc |

## 4. Four to six weeks of real use (gate G2), then review (gate G3)

Use it for every visit, price, rate and expense. Note what slows you down. At the review: keep building (Milestone 3: purchasing, shipments, stock, invoices), adjust, or stop.
