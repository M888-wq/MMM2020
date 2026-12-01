import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp } from "../state/app.js";
import { navItems } from "../components/AppShell.js";
import { Icon } from "../components/Icon.js";

/** Phone menu: everything that does not fit in the bottom bar. */
export function MorePage() {
  const { t } = useTranslation();
  const { me } = useApp();
  return (
    <div className="stack">
      <h1>{t("nav.more")}</h1>
      <ul className="list card">
        {navItems(t, me?.role).map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="row grow" style={{ color: "inherit", textDecoration: "none", minHeight: 48 }}>
              <Icon name={i.icon} /> {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
