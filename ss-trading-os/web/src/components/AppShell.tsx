import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "wouter";
import { useApp } from "../state/app.js";
import { can } from "../../../shared/permissions.js";
import { Icon, type IconName } from "./Icon.js";
import { SyncIndicator } from "./SyncIndicator.js";
import { CommandPalette } from "./CommandPalette.js";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [location] = useLocation();
  const { me, instance } = useApp();
  const items: NavItem[] = [
    { href: "/", label: t("nav.home"), icon: "home" },
    { href: "/tasks", label: t("nav.tasks"), icon: "tasks" },
    ...(can(me?.role, "health", "read") ? [{ href: "/health", label: t("nav.health"), icon: "health" as const }] : []),
    { href: "/settings", label: t("nav.settings"), icon: "settings" },
    { href: "/design", label: t("nav.design"), icon: "design" },
  ];
  const mobile = items.filter((i) => i.href !== "/design").slice(0, 4);
  const current = (href: string) => (href === "/" ? location === "/" : location.startsWith(href)) ? "page" : undefined;

  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      {instance && instance !== "live" && <div className="dev-banner">{t("app.instanceDev")}</div>}
      <div className="shell">
        <nav className="sidebar" aria-label={t("nav.menu")}>
          <Link href="/" className="brand" style={{ marginBottom: "var(--sp-4)", paddingInline: "var(--sp-3)" }}>
            <span className="brand-mark" aria-hidden>
              SS
            </span>
            <span>SS Trading</span>
          </Link>
          {items.map((i) => (
            <Link key={i.href} href={i.href} aria-current={current(i.href)}>
              <Icon name={i.icon} />
              {i.label}
            </Link>
          ))}
        </nav>
        <div>
          <header className="topbar">
            <Link href="/" className="brand" aria-label={t("app.name")}>
              <span className="brand-mark" aria-hidden>
                SS
              </span>
            </Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.dispatchEvent(new Event("sstos:palette"))} aria-label={t("palette.open")}>
              <Icon name="search" />
              <span className="muted kbd-hint" aria-hidden>
                {t("palette.open")}
              </span>
            </button>
            <span className="spacer" />
            <SyncIndicator />
          </header>
          <main id="main" className="main" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
      <nav className="bottombar" aria-label={t("nav.menu")}>
        {mobile.map((i) => (
          <Link key={i.href} href={i.href} aria-current={current(i.href)}>
            <Icon name={i.icon} />
            <span>{i.label}</span>
          </Link>
        ))}
      </nav>
      <CommandPalette />
    </>
  );
}
