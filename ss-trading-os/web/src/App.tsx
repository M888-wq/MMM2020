import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Redirect, Route, Switch, useLocation } from "wouter";
import { AppProvider, useApp } from "./state/app.js";
import { AppShell } from "./components/AppShell.js";
import { InvitePage, LoginPage, TotpSetupPage, TotpVerifyPage } from "./pages/Auth.js";
import { HomePage } from "./pages/Home.js";
import { TasksPage } from "./pages/Tasks.js";
import { SettingsPage } from "./pages/Settings.js";
import { HealthPage } from "./pages/Health.js";
import { DesignPage } from "./pages/Design.js";
import { can } from "../../shared/permissions.js";

function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="empty">
      <p>{t("errors.notFound")}</p>
      <Link href="/" className="btn">
        {t("errors.goHome")}
      </Link>
    </div>
  );
}

function Routes() {
  const { status, me } = useApp();
  const { t } = useTranslation();
  const [location] = useLocation();

  useEffect(() => {
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [location]);

  if (status === "loading") {
    return (
      <main className="auth-wrap" aria-busy="true">
        <span className="visually-hidden">{t("common.loading")}</span>
        <div className="skeleton" style={{ width: 240, height: 24 }} />
      </main>
    );
  }

  if (status !== "full") {
    return (
      <Switch>
        <Route path="/invite/:token">{(p) => <InvitePage token={p.token} />}</Route>
        <Route path="/2fa/setup">{status === "pending_2fa_setup" ? <TotpSetupPage /> : <Redirect to="/login" />}</Route>
        <Route path="/2fa/verify">{status === "pending_2fa" ? <TotpVerifyPage /> : <Redirect to="/login" />}</Route>
        <Route path="/login">
          {status === "pending_2fa_setup" ? <Redirect to="/2fa/setup" /> : status === "pending_2fa" ? <Redirect to="/2fa/verify" /> : <LoginPage />}
        </Route>
        <Route>
          <Redirect to={status === "pending_2fa_setup" ? "/2fa/setup" : status === "pending_2fa" ? "/2fa/verify" : "/login"} />
        </Route>
      </Switch>
    );
  }

  return (
    <AppShell>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/tasks" component={TasksPage} />
        <Route path="/settings" component={SettingsPage} />
        <Route path="/health">{can(me?.role, "health", "read") ? <HealthPage /> : <NotFound />}</Route>
        <Route path="/design" component={DesignPage} />
        <Route path="/login">
          <Redirect to="/" />
        </Route>
        <Route path="/2fa/:rest">
          <Redirect to="/" />
        </Route>
        <Route path="/invite/:token">
          <Redirect to="/" />
        </Route>
        <Route component={NotFound} />
      </Switch>
    </AppShell>
  );
}

export function App() {
  return (
    <AppProvider>
      <Routes />
    </AppProvider>
  );
}
