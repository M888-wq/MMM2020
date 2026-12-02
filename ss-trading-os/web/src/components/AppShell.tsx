import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "wouter";
import { useApp } from "../state/app.js";
import { can, type Role } from "../../../shared/permissions.js";
import { Icon, type IconName } from "./Icon.js";
import { SyncIndicator } from "./SyncIndicator.js";
import { CommandPalette } from "./CommandPalette.js";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}

/** Every page in the menu, filtered by role. The phone bottom bar shows the first four plus "More". */
export function navItems(t: TFunction, role: Role | undefined): NavItem[] {
  const items: (NavItem & { show?: boolean })[] = [
    { href: "/", label: t("nav.home"), icon: "home" },
    { href: "/parties", label: t("nav.parties"), icon: "parties", show: can(role, "parties", "read") },
    { href: "/visits", label: t("nav.visits"), icon: "visits", show: can(role, "interactions", "create") },
    { href: "/tasks", label: t("nav.tasks"), icon: "tasks", show: can(role, "tasks", "read") },
    { href: "/money", label: t("nav.money"), icon: "money", show: can(role, "expenses", "read") },
    { href: "/pipeline/sales", label: t("nav.pipeline"), icon: "pipeline", show: can(role, "parties", "read") },
    { href: "/prices", label: t("nav.prices"), icon: "prices", show: can(role, "catalog", "read") },
    { href: "/rates", label: t("nav.rates"), icon: "rates", show: can(role, "rates", "read") },
    { href: "/books", label: t("nav.books"), icon: "books", show: can(role, "ledger", "read") },
    { href: "/partners", label: t("nav.partners"), icon: "partners", show: can(role, "partners", "read") },
    { href: "/compliance", label: t("nav.compliance"), icon: "compliance", show: can(role, "screenings", "read") },
    { href: "/research", label: t("nav.research"), icon: "research", show: can(role, "research", "read") },
    { href: "/templates", label: t("nav.templates"), icon: "templates", show: can(role, "templates", "read") },
    { href: "/health", label: t("nav.health"), icon: "health", show: can(role, "health", "read") },
    { href: "/settings", label: t("nav.settings"), icon: "settings" },
    { href: "/design", label: t("nav.design"), icon: "design" },
  ];
  return items.filter((i) => i.show !== false);
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [location] = useLocation();
  const { me, instance } = useApp();
  const items = navItems(t, me?.role);
  const mobile = [...items.slice(0, 4), { href: "/more", label: t("nav.more"), icon: "more" as const }];
  const current = (href: string) => {
    if (href === "/") return location === "/" ? "page" : undefined;
    const base = href.split("/").slice(0, 2).join("/");
    return location.startsWith(base) ? "page" : undefined;
  };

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
