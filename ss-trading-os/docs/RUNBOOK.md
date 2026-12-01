# Operations Runbook

Written 2026-12-01. Commands assume Linux paths from LAPTOP_SETUP.md; on macOS use `launchctl`, on Windows use Task Scheduler (`SSTradingOS-live`).

| Task | How |
|---|---|
| Start, stop, restart | `sudo systemctl start ss-trading-os@live` (or `stop`, `restart`) |
| Is it running? | `systemctl status ss-trading-os@live`, or open `/api/health/live` |
| Logs | `journalctl -u ss-trading-os@live -n 200` (JSON lines; errors have `"level":"error"` and a `requestId`) |
| Update to a new version | From the app folder: `SSTOS_ENV_FILE=/opt/ss-trading-os/env/live.env SSTOS_RESTART_CMD="sudo systemctl restart ss-trading-os@live" node scripts/update.mjs`. It snapshots, pulls, installs, builds, restarts, checks health and rolls back by itself on failure. **Update `dev` first, check it, then `live`.** |
| Roll back by hand | `git checkout <previous commit>`, `npm ci`, `npm run build`, restart. If a migration was added: `npm run migrate -- --down 1` **before** checking out the old code |
| Back up now | `SSTOS_ENV_FILE=... npm run backup:now` or System health, "Back up now" |
| Restore | [RUNBOOK_RESTORE.md](RUNBOOK_RESTORE.md) |
| Add a user | Owner: Settings, Invite someone. The link works once and expires in 72 hours |
| A phone is lost or stolen | Any device can be signed out from Settings, Signed in devices, "Sign out this device" (the Owner can do it for anyone's device). Its session ends immediately. Unsynced changes on that phone are lost |
| Someone lost their 2FA phone | They sign in with a recovery code, then set up 2FA again. Fewer than 3 codes left raises an alert |
| Rebuild on a new laptop | LAPTOP_SETUP.md, then RUNBOOK_RESTORE.md section 3 |
| Rotate keys | Backup keys: generate new pairs, replace `SSTOS_BACKUP_RECIPIENTS`, keep old private keys for old backups. Field key: only with a 2FA re-enrollment for everyone (planned tool) |
| After a power cut | LAPTOP_SETUP.md, "After a power cut" |
| Disk nearly full | System health shows free space. Old snapshots are pruned automatically; move or delete old documents only after an archive succeeded |

## Go live checklist (LAN only, for now)

Run with both partners present on the same network. Tick each in a shared note with the date.

1. Both partners sign in on a phone, in Arabic and in English.
2. Both install the app to the home screen.
3. Airplane mode on: add 3 tasks; airplane mode off: sync pill shows "Synced", the other partner sees the tasks after tapping sync.
4. Unplug the laptop's power and hold the power button to force it off. Start it again: the app is back, nothing synced before the cut is missing.
5. System health: local snapshot OK, both off laptop copies OK.
6. Restore the newest `.age` backup onto a second machine (RUNBOOK_RESTORE.md section 3) and sign in there.
7. Sign out a device remotely and confirm it is refused.

Remote access for Ihsan from Lebanon is **not** part of this checklist until ADR-005 is decided.
