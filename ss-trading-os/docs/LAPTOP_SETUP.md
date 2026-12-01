# Laptop Setup

How to install SS Trading OS on Marc's laptop, LAN only (ADR-005). Written 2026-12-01. The laptop's operating system is not known yet (ADR-003), so each OS has its own section. Do the steps in order. Expect about 1 to 2 hours the first time.

**What you need:** the laptop, admin rights, a USB drive or external disk for backups, Ihsan's and your phones on the same Wi Fi for testing, and about 2 GB of free disk.

---

## 1. Protect the laptop first (all systems)

1. **Full disk encryption on.** macOS: System Settings, Privacy and Security, FileVault. Windows: Settings, Privacy and security, Device encryption (or BitLocker on Pro). Linux: encryption is chosen at install time (LUKS); if the disk is not encrypted, reinstall or keep business data on an encrypted partition.
2. **Automatic OS updates on.**
3. **No sleep while plugged in.** macOS: System Settings, Battery, Options, "Prevent automatic sleeping on power adapter when the display is off". Windows: Settings, System, Power, "When plugged in, put my device to sleep after: Never". Linux: your desktop's power settings, or `sudo systemctl mask sleep.target suspend.target`.
4. **Firewall on.** Allow only the app's port (below) on the private (home or office) network. Never on public networks.
5. **Start after a power cut.** If the laptop's firmware has "Power on AC restore" or "Wake on AC", turn it on. Most laptops start again only when you press the power button; after a power cut, press it.

## 2. Install Node.js 22 LTS

Download the LTS installer from nodejs.org (verify the version is 22.x or newer). Check:

```bash
node -v
```

## 3. Create a dedicated user and folders

The app runs as its own OS user so it cannot read your personal files, and your personal apps cannot casually read its data.

**Linux:**

```bash
sudo useradd --system --create-home --home-dir /opt/ss-trading-os --shell /usr/sbin/nologin sstos
```

```bash
sudo mkdir -p /opt/ss-trading-os/{app,env,data,logs} && sudo chown -R sstos:sstos /opt/ss-trading-os && sudo chmod 700 /opt/ss-trading-os/data /opt/ss-trading-os/env
```

**macOS:** System Settings, Users and Groups, add a Standard user named `sstos`. Then:

```bash
sudo mkdir -p /Users/Shared/ss-trading-os/{app,env,data,logs} && sudo chown -R sstos /Users/Shared/ss-trading-os && sudo chmod 700 /Users/Shared/ss-trading-os/data /Users/Shared/ss-trading-os/env
```

**Windows:** create a local Standard account `sstos` (Settings, Accounts, Other users). Create `C:\SSTradingOS\app`, `env`, `data`, `logs`. Right click `data` and `env`, Properties, Security: give full control to `sstos` and your admin account only.

## 4. Get the code and build it

As the `sstos` user (or as admin, then give the folder to `sstos`):

```bash
git clone https://github.com/M888-wq/MMM2020.git /opt/ss-trading-os/repo
```

Use the `ss-trading-os` folder inside it as the app folder (link or copy it to `app`). Then in that folder:

```bash
npm ci
```

```bash
npm run build
```

## 5. Configuration (one file per instance)

There are two instances on the same laptop, each with its own data folder and port, so testing never touches real records:

| Instance | Port | Data folder | Header banner |
|---|---|---|---|
| live | 8443 | `.../data/live` | none |
| dev | 8444 | `.../data/dev` | "Development copy" |

Copy `.env.example` to `env/live.env` and `env/dev.env`, then fill in:

- `SSTOS_DATA_DIR`: the instance's data folder.
- `SSTOS_PORT`, `SSTOS_INSTANCE`.
- `SSTOS_FIELD_KEY`: a new random key per instance. Generate it with the command shown in the file. **Store a copy of the live key in your password manager.** Without it, 2FA secrets in a restored backup cannot be read and everyone must set up 2FA again.
- `SSTOS_PUBLIC_URL`: `https://<laptop LAN address>:8443` (see section 6).
- `SSTOS_BACKUP_RECIPIENTS` and `SSTOS_BACKUP_DIRS`: see [RUNBOOK_RESTORE.md](RUNBOOK_RESTORE.md) section 1.

Make env files private: Linux and macOS `chmod 600 env/*.env`; Windows: same permissions as `data`.

## 6. HTTPS on the LAN (needed for the phone app)

Phones only install the app and keep working offline over HTTPS. On a LAN we make our own small certificate authority with **mkcert** (open source; check its current release on GitHub before installing).

1. Give the laptop a fixed LAN address in the router (DHCP reservation), for example `192.168.1.20`.
2. Install mkcert, then:

```bash
mkcert -install
```

```bash
mkcert -cert-file env/lan-cert.pem -key-file env/lan-key.pem 192.168.1.20 localhost 127.0.0.1
```

3. Set `SSTOS_TLS_CERT` and `SSTOS_TLS_KEY` in the env file to those two files.
4. Install the root certificate on each phone: run `mkcert -CAROOT` to find `rootCA.pem`, send it to the phone, then on Android: Settings, Security, Encryption and credentials, Install a certificate, CA certificate. On iPhone: open the file, install the profile, then Settings, General, About, Certificate Trust Settings, turn it on.
5. Keep `rootCA-key.pem` private. Anyone with it can impersonate any site to your devices. Do not copy it anywhere else.

## 7. Start automatically on boot

**Linux:** copy `deploy/linux/ss-trading-os@.service` to `/etc/systemd/system/`, add your backup folders to `ReadWritePaths`, then:

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now ss-trading-os@live ss-trading-os@dev
```

**macOS:** copy `deploy/macos/com.sstrading.os.live.plist` to `/Library/LaunchDaemons/` (make a second copy for dev with the label, env file and log changed), then:

```bash
sudo launchctl bootstrap system /Library/LaunchDaemons/com.sstrading.os.live.plist
```

**Windows:** in an Administrator PowerShell, from the app folder:

```bash
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 -Instance live -EnvFile C:\SSTradingOS\env\live.env
```

## 8. Create the first account

```bash
SSTOS_ENV_FILE=/opt/ss-trading-os/env/live.env npm run invite -- --name "Marc Sakr" --role owner
```

Open the printed link on your phone, create the account, set up 2FA with an authenticator app, and **write the 10 recovery codes on paper**. Then invite Ihsan from Settings, Invite someone, role Partner, and send him the link privately.

## 9. Check it works

- Open `https://<LAN address>:8443` on a phone, sign in, and choose "Install app" / "Add to Home screen".
- Settings, System health: backups show "OK" after the first hour; off laptop copies show OK after the first day.
- Turn on airplane mode, add a task, turn airplane mode off: the sync pill goes from "Offline, 1 change waiting" to "Synced".

## After a power cut

1. Press the power button. The app starts by itself.
2. On start up it runs a database integrity check. If the check fails, the app refuses to start and the log says so: follow [RUNBOOK_RESTORE.md](RUNBOOK_RESTORE.md).
3. Phones kept working offline. Open the app on each phone and tap the sync pill once.
4. Open System health and confirm the last snapshot time is recent.

## Measured footprint

Server memory after 60 seconds idle, measured on 2026-12-01 in a Linux test container: about **75 MB** (budget: 500 MB). Disk: about 300 MB for dependencies, about 1 MB for the built app, plus data and backups. Re-measure on the real laptop and record the result in ADR-002.
