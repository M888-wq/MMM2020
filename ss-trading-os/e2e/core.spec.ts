import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { generate } from "otplib";

const PORT = 8097;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;
let dataDir: string;
let inviteUrl: string;
let totpSecret = "";
let recoveryCodes: string[] = [];
const MY_TASKS = ["زيارة كراج أبو أحمد في كفرسوسة", "Call HYPCO about Shell prices", "سعر زيت 5W-30 في البرامكة", "Follow up Mekaconsul"];
const env = () => ({
  ...process.env,
  SSTOS_DATA_DIR: dataDir,
  SSTOS_PORT: String(PORT),
  SSTOS_HOST: "127.0.0.1",
  SSTOS_INSTANCE: "e2e", SSTOS_SDN_AUTOFETCH: "0",
  SSTOS_PUBLIC_URL: BASE,
  SSTOS_FIELD_KEY: randomBytes(32).toString("base64"),
});

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "sstos-e2e-"));
  const e = env();
  const out = execFileSync(process.execPath, ["dist/server/cli/invite.js", "--name", "Marc Sakr", "--role", "owner"], { env: e }).toString();
  inviteUrl = out.split("\n").find((l) => l.includes("/invite/"))!.trim();
  server = spawn(process.execPath, ["dist/server/main.js"], { env: e, stdio: "inherit" });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health/live`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("server did not start");
});

test.afterAll(() => {
  server?.kill("SIGTERM");
  rmSync(dataDir, { recursive: true, force: true });
});

async function axe(page: Page) {
  const scan = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  const r = await Promise.race([
    scan,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`axe scan did not finish in 20 s on ${page.url()}`)), 20_000)),
  ]);
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("onboarding, Arabic RTL, offline tasks that sync exactly once", async ({ page, context }) => {
  // Invite and account creation in Arabic.
  await page.goto(inviteUrl);
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: "أهلاً Marc Sakr" })).toBeVisible();
  await axe(page);
  await page.getByLabel("اسم المستخدم").fill("marc");
  await page.getByLabel("كلمة المرور").fill("correct horse battery staple");
  await page.getByRole("button", { name: "إنشاء الحساب" }).click();

  // 2FA setup with a real TOTP code.
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  totpSecret = secret;
  await page.getByLabel("الرمز المؤلف من ٦ أرقام").fill(await generate({ secret }));
  await page.getByRole("button", { name: "تأكيد" }).click();
  await expect(page.getByTestId("recovery-codes").locator("li")).toHaveCount(10);
  recoveryCodes = (await page.getByTestId("recovery-codes").locator("li").allTextContents()).map((s) => s.trim());
  await page.getByRole("button", { name: "حفظت الرموز" }).click();

  // Command Center in Arabic.
  await expect(page.getByRole("heading", { name: "لوحة القيادة", level: 1 })).toBeVisible();
  await expect(page.getByText("اتفاقية الشراكة: غير موقّعة")).toBeVisible();
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-state", "synced");
  await axe(page);
  await page.evaluate(() => navigator.serviceWorker.ready);

  // Go offline and add two tasks from the bottom navigation.
  await context.setOffline(true);
  await page.getByRole("navigation", { name: "القائمة الرئيسية" }).last().getByRole("link", { name: "المهام" }).click();
  for (const title of ["زيارة كراج أبو أحمد في كفرسوسة", "Call HYPCO about Shell prices"]) {
    const started = Date.now();
    await page.getByLabel("شو المطلوب").fill(title);
    await page.getByRole("button", { name: "إضافة" }).click();
    await expect(page.getByTestId("task-list").getByText(title)).toBeVisible();
    expect(Date.now() - started).toBeLessThan(5000);
  }
  // Rapid entry: typing the next task straight after pressing Add must not lose any text.
  await page.getByLabel("شو المطلوب").fill("سعر زيت 5W-30 في البرامكة");
  await page.getByRole("button", { name: "إضافة" }).click();
  await page.getByLabel("شو المطلوب").fill("Follow up Mekaconsul");
  await page.getByRole("button", { name: "إضافة" }).click();
  await expect(page.getByTestId("task-list").getByText("Follow up Mekaconsul")).toBeVisible();
  await page.getByTestId("sync-indicator").click();
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-state", "offline");
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-pending", "4");

  // Reload while offline: the service worker serves the app and IndexedDB still has the tasks.
  await page.reload();
  // The 4 tasks entered offline are still there (besides the 6 seed tasks every new install starts with).
  for (const title of MY_TASKS) await expect(page.getByTestId("task-list").getByText(title)).toBeVisible();

  // Back online: one sync, no duplicates.
  await context.setOffline(false);
  await page.getByTestId("sync-indicator").click();
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-state", "synced", { timeout: 15_000 });
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-pending", "0");
  await page.reload();
  for (const title of MY_TASKS) await expect(page.getByTestId("task-list").getByText(title, { exact: true })).toHaveCount(1);
  const db = new Database(join(dataDir, "sstos.sqlite"), { readonly: true });
  expect((db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE created_by IS NOT NULL").get() as { n: number }).n).toBe(4);
  expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'tasks' AND action = 'create'").get() as { n: number }).n).toBe(4);
  db.close();

  // English, LTR, and the design system page in both themes.
  await page.goto(`${BASE}/settings`);
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await page.goto(`${BASE}/design`);
  await expect(page.getByTestId("design-rtl")).toHaveAttribute("dir", "rtl");
  await axe(page);
  await page.getByRole("button", { name: "Switch theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await axe(page);
});

test("signed out users are sent to sign in, and sign in needs the second factor", async ({ page }) => {
  await page.goto(`${BASE}/tasks`);
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "English" }).click();
  await page.getByLabel("Username").fill("marc");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/2fa\/verify$/);
  await axe(page);
});

async function signInWithRecovery(page: Page, code: string) {
  await page.goto(`${BASE}/login`);
  await page.getByRole("button", { name: "English" }).click();
  await page.getByLabel("Username").fill("marc");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Use a recovery code instead" }).click();
  await page.getByLabel("Recovery code").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("heading", { name: "Command Center", level: 1 })).toBeVisible();
  // A real first install caches itself in the background; tests wait for that before going offline.
  await page.evaluate(() => navigator.serviceWorker.ready);
}

const localTaskCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const req = indexedDB.open("sstos");
        req.onsuccess = () => {
          const tx = req.result.transaction("tasks", "readonly");
          const c = tx.objectStore("tasks").count();
          c.onsuccess = () => resolve(c.result);
        };
      }),
  );

test("a phone signed out remotely loses its cached data, even offline", async ({ browser }) => {
  expect(totpSecret).not.toBe("");
  const phone = await browser.newContext();
  const p = await phone.newPage();
  await signInWithRecovery(p, recoveryCodes[1]!);
  await expect.poll(() => localTaskCount(p)).toBeGreaterThan(0);

  // The owner signs that phone out from another device.
  const laptop = await browser.newContext();
  const l = await laptop.newPage();
  await signInWithRecovery(l, recoveryCodes[2]!);
  const devices = (await (await l.request.get(`${BASE}/api/me/devices`)).json()) as { devices: { id: string; revoked_at: string | null }[]; currentDeviceId: string };
  for (const d of devices.devices.filter((x) => x.id !== devices.currentDeviceId && !x.revoked_at)) {
    expect((await l.request.post(`${BASE}/api/devices/${d.id}/revoke`, { headers: { "x-sstos": "1" }, data: {} })).ok()).toBe(true);
  }

  // Next time the phone reaches the server it is wiped; going offline afterwards shows nothing.
  await p.reload();
  await expect(p).toHaveURL(/\/login$/);
  expect(await localTaskCount(p)).toBe(0);
  await phone.setOffline(true);
  await p.reload();
  await expect(p).toHaveURL(/\/login$/);
  await phone.close();
  await laptop.close();
});

test("signing out offline ends the server session at the next connection, and another person can then sign in", async ({ browser }) => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await signInWithRecovery(p, recoveryCodes[3]!);
  await ctx.setOffline(true);
  await p.goto(`${BASE}/settings`).catch(() => undefined);
  await p.getByRole("button", { name: "Sign out" }).first().click();
  await expect(p).toHaveURL(/\/login$/);
  // The HttpOnly cookie could not be cleared while offline: the session must still end once back online.
  await ctx.setOffline(false);
  await p.reload();
  await expect(p).toHaveURL(/\/login$/);
  await expect.poll(async () => (await p.request.get(`${BASE}/api/auth/me`)).status()).toBe(401);
  // Same phone, next sign in works (new device id, not refused as a revoked device).
  await signInWithRecovery(p, recoveryCodes[4]!);
  await ctx.close();
});
