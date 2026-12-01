import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { generate } from "otplib";

// Milestone 1 acceptance (PLAN.md): the 8 seed suppliers are in the supplier pipeline with screening records,
// and a garage visit is logged offline in under 30 seconds and syncs exactly once.
const PORT = 8098;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;
let dataDir: string;
let inviteUrl: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "sstos-e2e-m1-"));
  const env = { ...process.env, SSTOS_DATA_DIR: dataDir, SSTOS_PORT: String(PORT), SSTOS_HOST: "127.0.0.1", SSTOS_INSTANCE: "e2e", SSTOS_SDN_AUTOFETCH: "0", SSTOS_PUBLIC_URL: BASE, SSTOS_FIELD_KEY: randomBytes(32).toString("base64") };
  const out = execFileSync(process.execPath, ["dist/server/cli/invite.js", "--name", "Marc Sakr", "--role", "owner"], { env }).toString();
  inviteUrl = out.split("\n").find((l) => l.includes("/invite/"))!.trim();
  // The OFAC scheduler would try the network; tests upload a fixture list instead.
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
  const r = await Promise.race([
    scan,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`axe scan did not finish in 20 s on ${page.url()}`)), 20_000)),
  ]);
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

function fixtureList() {
  const rows: string[] = [];
  for (let i = 1; i <= 1200; i++) rows.push(`${i},"FILLER ENTITY NUMBER ${i} ${String.fromCharCode(65 + (i % 26))}ZQX",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `);
  rows.push(`5001,"AL-ASSAD, Maher","individual","PAARSSR-EO13894",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `);
  const alt = [`5001,2,"aka","ASSAD, Maher",-0- `];
  for (let i = 1; i <= 1200; i++) alt.push(`${i},${100 + i},"aka","FILLER ALIAS ${i} QZX",-0- `);
  return { sdn: rows.join("\r\n") + "\r\n", alt: alt.join("\r\n") };
}

test("M1 acceptance: seed suppliers screened, offline garage visit in under 30 seconds, synced once", async ({ page, context }) => {
  // Onboard in English for stable selectors; Arabic is checked further down.
  console.log(`[m1 step] onboarding at ${new Date().toISOString()}`);
  await page.goto(inviteUrl);
  await page.getByRole("button", { name: "English" }).click();
  await page.getByLabel("Username").fill("marc");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  await page.getByLabel("6 digit code").fill(await generate({ secret }));
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("button", { name: "I saved these codes" }).click();
  await expect(page.getByRole("heading", { name: /Hello/ })).toBeVisible();

  // Supplier pipeline: all 8 seed suppliers in "Contacted".
  console.log(`[m1 step] supplier pipeline at ${new Date().toISOString()}`);
  await page.goto(`${BASE}/pipeline/suppliers`);
  const contacted = page.locator('[data-stage="contacted"] .board-card');
  await expect(contacted).toHaveCount(8);
  await expect(page.locator('[data-stage="contacted"]')).toContainText("Rafic Bawab");
  await axe(page);

  // Import a list (file upload path) and screen everyone.
  console.log(`[m1 step] list upload and screen all at ${new Date().toISOString()}`);
  const list = fixtureList();
  const up = await page.request.post(`${BASE}/api/compliance/sdn/upload`, {
    headers: { "x-sstos": "1" },
    multipart: { sdn: { name: "SDN.CSV", mimeType: "text/csv", buffer: Buffer.from(list.sdn) }, alt: { name: "ALT.CSV", mimeType: "text/csv", buffer: Buffer.from(list.alt) }, publishDate: "2026-11-20" },
  });
  expect(up.ok()).toBe(true);
  await page.goto(`${BASE}/compliance`);
  await page.getByTestId("screen-all").click();
  await expect(page.getByText("Every contact has a current screening.")).toBeVisible();
  await axe(page);
  await page.goto(`${BASE}/pipeline/suppliers`);
  await expect(page.locator('[data-stage="contacted"] [data-testid="screening-badge"][data-status="clear"]')).toHaveCount(8);

  // Offline: log a visit to a new garage from the Visits screen. Timed from opening the screen to saved.
  console.log(`[m1 step] offline visit at ${new Date().toISOString()}`);
  await context.setOffline(true);
  await page.getByRole("navigation", { name: "Main menu" }).last().getByRole("link", { name: "Visits" }).click();
  const started = Date.now();
  await page.getByLabel("Search contacts").fill("Garage Al Amal");
  await page.getByRole("button", { name: 'Add "Garage Al Amal" as a new prospect' }).click();
  await page.getByLabel("Outcome").selectOption("interested");
  await page.getByLabel("What happened").fill("Owner uses 10W-40, wants proof of origin. Interested in a trial carton.");
  await page.getByLabel(/Next step/).fill("Bring a sample carton");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Visit saved.")).toBeVisible();
  const seconds = (Date.now() - started) / 1000;
  expect(seconds).toBeLessThan(30);
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-state", "offline");
  expect(Number(await page.getByTestId("sync-indicator").getAttribute("data-pending"))).toBe(4); // party, interaction, visit, task

  // Back online: syncs once.
  console.log(`[m1 step] sync back online at ${new Date().toISOString()}`);
  await context.setOffline(false);
  await page.getByTestId("sync-indicator").click();
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-state", "synced", { timeout: 15_000 });
  await page.getByTestId("sync-indicator").click();
  await expect(page.getByTestId("sync-indicator")).toHaveAttribute("data-pending", "0");
  const db = new Database(join(dataDir, "sstos.sqlite"), { readonly: true });
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  expect(count("SELECT COUNT(*) AS n FROM parties WHERE legal_name = 'Garage Al Amal'")).toBe(1);
  expect(count("SELECT COUNT(*) AS n FROM interactions WHERE channel = 'visit'")).toBe(1);
  expect(count("SELECT COUNT(*) AS n FROM visits WHERE status = 'done' AND outcome = 'interested'")).toBe(1);
  expect(count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Bring a sample carton' AND linked_table = 'parties'")).toBe(1);
  db.close();
  test.info().annotations.push({ type: "offline visit seconds", description: seconds.toFixed(1) });
  console.log(`Offline garage visit logged in ${seconds.toFixed(1)} s (automated; a person typing takes longer)`);

  // Party page: timeline, WhatsApp link with the international number, red flag notice.
  console.log(`[m1 step] party page at ${new Date().toISOString()}`);
  console.log(`[m1 party 1] ${new Date().toISOString()}`);
  await page.goto(`${BASE}/parties`);
  console.log(`[m1 party 2] ${new Date().toISOString()}`);
  await page.getByRole("link", { name: /Garage Al Amal/ }).click();
  console.log(`[m1 party 3] ${new Date().toISOString()}`);
  await expect(page.getByTestId("timeline")).toContainText("Owner uses 10W-40");
  console.log(`[m1 party 4] ${new Date().toISOString()}`);
  await page.getByRole("link", { name: "Edit" }).click();
  console.log(`[m1 party 5] ${new Date().toISOString()}`);
  await page.getByLabel("WhatsApp number").fill("+963 944 111 222");
  console.log(`[m1 party 6] ${new Date().toISOString()}`);
  await page.getByLabel("Notes").fill("He asked if we can sell without invoice");
  console.log(`[m1 party 7] ${new Date().toISOString()}`);
  await expect(page.getByTestId("red-flag")).toBeVisible();
  console.log(`[m1 party 8] ${new Date().toISOString()}`);
  await page.getByLabel("Notes").fill("Busy on weekends");
  console.log(`[m1 party 9] ${new Date().toISOString()}`);
  await page.getByRole("button", { name: "Save" }).first().click();
  console.log(`[m1 party 10] ${new Date().toISOString()}`);
  await page.getByRole("button", { name: "WhatsApp" }).click();
  console.log(`[m1 party 11] ${new Date().toISOString()}`);
  await expect(page.getByTestId("wa-open")).toHaveAttribute("href", /^https:\/\/wa\.me\/963944111222\?text=/);
  console.log(`[m1 party 12] ${new Date().toISOString()}`);
  await axe(page);

  // A possible match goes to a person: add a contact whose name is on the list, screen, review.
  console.log(`[m1 step] screening review at ${new Date().toISOString()}`);
  await page.getByRole("button", { name: "Add a person" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Maher al Assad");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByTestId("screen-now").click();
  await expect(page.locator('header [data-testid="screening-badge"]')).toHaveAttribute("data-status", "review");
  await page.goto(`${BASE}/compliance`);
  await page.getByRole("button", { name: "Review" }).click();
  const panel = page.getByTestId("review-panel");
  await expect(panel).toContainText("AL-ASSAD, Maher");
  await expect(panel.getByRole("button", { name: "Not a match: clear" })).toBeDisabled();
  await panel.getByLabel("Reason (required)").fill("Same person as SDN entry 5001. Do not trade.");
  await panel.getByRole("button", { name: "Confirmed match: block" }).click();
  await expect(page.getByText("Decision saved.")).toBeVisible();

  // Arabic layout of the sales pipeline and contacts list.
  console.log(`[m1 step] arabic pages at ${new Date().toISOString()}`);
  await page.goto(`${BASE}/settings`);
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.goto(`${BASE}/pipeline/sales`);
  await expect(page.getByRole("heading", { name: "مسار المبيعات" })).toBeVisible();
  await axe(page);
  await page.goto(`${BASE}/parties`);
  await expect(page.getByRole("heading", { name: "جهات الاتصال" })).toBeVisible();
  await axe(page);
});
