import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { generate } from "otplib";

// Milestone 2 acceptance (PLAN.md, Lean criteria 3 and 4): accounting invariants hold, and an expense paid in SYP
// at the parallel rate (entered offline on a phone) shows correctly in USD reports with its rate label.
const PORT = 8097;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SSTOS_SCREENSHOTS ? (process.env.SSTOS_DESKTOP ? "docs/screenshots/desktop" : "docs/screenshots/m2") : null;
let server: ChildProcess;
let dataDir: string;
let inviteUrl: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "sstos-e2e-m2-"));
  const env = { ...process.env, SSTOS_DATA_DIR: dataDir, SSTOS_PORT: String(PORT), SSTOS_HOST: "127.0.0.1", SSTOS_INSTANCE: "e2e", SSTOS_SDN_AUTOFETCH: "0", SSTOS_PUBLIC_URL: BASE, SSTOS_FIELD_KEY: randomBytes(32).toString("base64") };
  const out = execFileSync(process.execPath, ["dist/server/cli/invite.js", "--name", "Marc Sakr", "--role", "owner"], { env }).toString();
  inviteUrl = out.split("\n").find((l) => l.includes("/invite/"))!.trim();
  server = spawn(process.execPath, ["dist/server/main.js"], { env, stdio: "ignore" });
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
  const r = await Promise.race([scan, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`axe scan did not finish in 20 s on ${page.url()}`)), 20_000))]);
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: !process.env.SSTOS_DESKTOP });
}

const step = (s: string) => console.log(`[m2 step] ${s} at ${new Date().toISOString()}`);

test("M2 acceptance: offline SYP expense at the parallel rate shows correctly in USD reports", async ({ page, context }) => {
  step("onboarding");
  await page.goto(inviteUrl);
  await page.getByRole("button", { name: "English" }).click();
  await page.getByLabel("Username").fill("marc");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  await page.getByLabel("6 digit code").fill(await generate({ secret }));
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("button", { name: "I saved these codes" }).click();
  await expect(page.getByRole("heading", { name: "Command Center", level: 1 })).toBeVisible();
  await expect(page.locator('[data-code="agreement_unsigned"]')).toBeVisible();

  step("exchange rate");
  await page.goto(`${BASE}/rates`);
  await page.getByLabel("Rate type").selectOption("parallel");
  await page.getByLabel("Buy (SYP per 1 USD)").fill("11000");
  await page.getByLabel(/Who said it/).fill("Exchange office, Hamidiyeh (test)");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("rates-table")).toContainText("11,000");
  await page.getByLabel("Rate type").selectOption("official_cbs");
  await page.getByLabel("Buy (SYP per 1 USD)").fill("10000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("rate-gap")).toHaveText("+10%");
  await axe(page);
  await shot(page, "rates-en");

  step("cash account");
  await page.goto(`${BASE}/money`);
  await page.getByRole("button", { name: "New cash account" }).click();
  await page.getByLabel("Account name").fill("Damascus cash");
  await page.getByLabel("Kind").selectOption("cash_syp");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(page.getByTestId("cash-table")).toContainText("Damascus cash");

  step("offline expense");
  // Let the cash account and rate reach this device, then cut the connection.
  await expect(page.getByLabel("Paid from")).toContainText("Damascus cash");
  await context.setOffline(true);
  const t0 = Date.now();
  await page.getByLabel("Paid from").selectOption({ label: "Damascus cash (SYP)" });
  await page.getByLabel("Amount (SYP)").fill("550000");
  await page.getByLabel("Category").selectOption({ label: "Border and crossing fees" });
  await page.getByLabel("What for").fill("Border fee, Jdeidet Yabous");
  // The picker defaults to the latest parallel rate; choose it explicitly anyway, as a person would check it.
  const parallel = await page.getByLabel("Exchange rate used").locator("option", { hasText: "Parallel market" }).first().getAttribute("value");
  await expect(page.getByLabel("Exchange rate used")).toHaveValue(parallel!);
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByTestId("expenses")).toContainText("Border fee, Jdeidet Yabous");
  expect(Date.now() - t0).toBeLessThan(30_000);
  await expect(page.getByTestId("expenses")).toContainText("waiting to sync");
  await context.setOffline(false);
  await expect(page.getByTestId("expenses")).toContainText("in the books", { timeout: 20_000 });
  await page.reload();
  await expect(page.getByTestId("cash-table")).toContainText("-550,000.00 SYP");
  await expect(page.getByTestId("cash-table")).toContainText("-50.00 USD");
  await axe(page);
  await shot(page, "money-en");

  step("reports");
  await page.goto(`${BASE}/books`);
  await expect(page.getByText("Books balance")).toBeVisible();
  await expect(page.getByTestId("pnl")).toContainText("6110 Border and crossing fees");
  await expect(page.getByTestId("pnl")).toContainText("550,000.00 SYP");
  await expect(page.getByTestId("net-income")).toHaveText("-50.00 USD");
  await axe(page);
  await shot(page, "books-pnl-en");
  await page.getByRole("tab", { name: "Journal" }).click();
  const entry = page.getByTestId("journal-entry").first();
  await expect(entry).toContainText("Parallel market");
  await expect(entry).toContainText("11,000");
  await expect(entry).toContainText("50.00 USD");
  await page.getByRole("tab", { name: "Balance sheet" }).click();
  await expect(page.getByText("Assets equal liabilities plus equity")).toBeVisible();

  step("market price");
  await page.goto(`${BASE}/prices`);
  await page.getByLabel("What is it").fill("Shell Helix HX7 10W-40 4L (test)");
  await page.getByLabel("Price", { exact: true }).fill("320000");
  await page.getByLabel("Per", { exact: true }).fill("4 L can");
  await page.getByLabel(/Who said it/).fill("Garage owner, Kafr Sousa (test)");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("recent-prices")).toContainText("Shell Helix HX7");
  await axe(page);
  await shot(page, "prices-en");

  step("partners");
  await page.goto(`${BASE}/partners`);
  await expect(page.getByTestId("agreement-badge")).toBeVisible();
  await axe(page);
  await shot(page, "partners-en");

  step("arabic");
  await page.goto(`${BASE}/settings`);
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  // The preference is saved on the server; wait for it before reloading other pages.
  await page.waitForTimeout(800);
  for (const [path, name] of [
    ["/", "home"],
    ["/money", "money"],
    ["/rates", "rates"],
    ["/books", "books"],
    ["/prices", "prices"],
    ["/partners", "partners"],
  ] as const) {
    await page.goto(`${BASE}${path}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("h1")).toBeVisible();
    await page.waitForTimeout(400);
    await axe(page);
    await shot(page, `${name}-ar`);
  }

  if (process.env.SSTOS_DESKTOP) {
    step("light theme review");
    await page.goto(`${BASE}/settings`);
    await page.getByRole("button", { name: "English" }).click();
    await page.getByRole("button", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.waitForTimeout(800);
    for (const [path, name] of [
      ["/", "home"],
      ["/money", "money"],
      ["/books", "books"],
    ] as const) {
      await page.goto(`${BASE}${path}`);
      await page.waitForTimeout(400);
      await axe(page);
      await shot(page, `${name}-light-en`);
    }

    step("hover motion review");
    await page.goto(`${BASE}/settings`);
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.goto(`${BASE}/`);
    await page.locator(".sidebar").getByRole("link", { name: "Exchange rates" }).hover();
    await page.waitForTimeout(700);
    await shot(page, "hover-sidebar-en");
    await page.locator(".quick-grid").getByRole("link", { name: "Market prices" }).hover();
    await page.waitForTimeout(700);
    await shot(page, "hover-tile-en");
  }
});
