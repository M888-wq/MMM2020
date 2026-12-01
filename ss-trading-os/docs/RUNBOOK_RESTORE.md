# Backup and Restore Runbook

Written 2026-12-01. Covers ADR-013. Tested in CI by `test/server/backup.test.ts` (encrypt to two partner keys, restore with each key, refuse a stranger's key). **Still required before launch:** a full restore onto a second, physical machine (PLAN Milestone 6).

## How backups work

| Copy | Where | When | Encrypted | Kept |
|---|---|---|---|---|
| 1. Local snapshot | `<data>/backups/snapshots/` | Every hour, and before every migration (`pre-migration/`) | By the laptop's disk encryption | Last 48 hourly, last 10 pre migration |
| 2. External drive | A folder on the drive (`SSTOS_BACKUP_DIRS`) | Daily (any time the last good copy is older than 24 hours) | Yes, `age`, to both partners' keys | Last 30 |
| 3. Cloud folder | A sync folder of a cloud account you already own (`SSTOS_BACKUP_DIRS`) | Daily | Yes, same file | Last 30 |

Each copy holds the database (`sstos.sqlite`), the `documents` folder and a `manifest.json`. A failure of any copy shows as an alert on the Command Center and in System health. A missing drive is reported as "Is the drive plugged in?".

## 1. One time setup: keys

Each partner makes their own key pair. The private key never goes near the backups.

```bash
npm run backup:keygen
```

- Save the **PRIVATE** key (`AGE-SECRET-KEY-...`) in your password manager **and** on paper in a safe place. If both partners lose their private keys, the off laptop backups cannot be opened by anyone.
- Send the **PUBLIC** key (`age1...`) to Marc. Put both public keys in `SSTOS_BACKUP_RECIPIENTS`, separated by a comma.
- Put the two destination folders in `SSTOS_BACKUP_DIRS`, separated by a comma, for example `/media/sstos-drive/backups,/home/sstos/CloudDrive/sstos-backups`.
- Check the cloud provider's terms allow storing business files on your plan (COSTS.md).
- Keep the external drive physically apart from the laptop (different bag or room). Plug it in at least once a day.

## 2. Take a backup now

From the app folder:

```bash
SSTOS_ENV_FILE=/path/to/live.env npm run backup:now
```

Or in the app: System health, "Back up now".

## 3. Restore (laptop broken, stolen, or database damaged)

1. **Get a working machine** with Node.js 22 and the app installed (LAPTOP_SETUP.md sections 2 to 4). Do not start the service yet.
2. **Pick the newest good backup.** Local snapshots if the laptop disk still works; otherwise the newest `.age` file from the external drive or the cloud folder.
3. **Restore into an empty folder** (the tool refuses a non empty folder, so it can never overwrite live data):

```bash
npm run restore -- --file /path/to/sstos-live-YYYYMMDDTHHMMSSZ.tar.gz.age --identity /path/to/your-private-key.txt --target /opt/ss-trading-os/data/restored
```

   The identity file is a text file containing your `AGE-SECRET-KEY-...` line. Delete it after the restore. The tool decrypts, unpacks, runs the database integrity check and prints a row count per table.
   For a **local snapshot** (not encrypted), copy the snapshot folder's `sstos.sqlite` and `documents` into an empty data folder instead.
4. **Point the app at it:** set `SSTOS_DATA_DIR` in `live.env` to the restored folder. Use the **same** `SSTOS_FIELD_KEY` as before (from your password manager). If it is lost, the restore still works but everyone must set up 2FA again: an Owner must reset 2FA (manual step in the database, to be added as a tool in a later milestone).
5. **Start the service** and sign in. Check System health and the Command Center.
6. **Tell the partner** which backup time you restored to. Anything entered on the server after that time is gone, but changes still waiting in phones' outboxes will sync in when the phones reconnect.
7. **If the laptop was lost or stolen:** sign out all devices from Settings, rotate `SSTOS_FIELD_KEY` only after every user has re-enrolled 2FA, and change passwords.

## 4. Rollback of a failed update

`scripts/update.mjs` takes a snapshot first, and on a failed health check it reverts new migrations and returns to the previous code automatically. If it prints "ROLLBACK DID NOT RESTORE HEALTH", restore the snapshot it printed at the start (section 3, local snapshot).
