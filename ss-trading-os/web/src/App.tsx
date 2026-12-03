import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Redirect, Route, Router, Switch, useLocation } from "wouter";
import { useViewTransitionLocation } from "./lib/viewTransitionLocation.js";
import { AppProvider, useApp } from "./state/app.js";
import { AppShell } from "./components/AppShell.js";
import { InvitePage, LoginPage, TotpSetupPage, TotpVerifyPage } from "./pages/Auth.js";
import { HomePage } from "./pages/Home.js";
import { TasksPage } from "./pages/Tasks.js";
// Loaded on demand (still cached for offline use by the service worker).
const SettingsPage = lazy(() => import("./pages/Settings.js").then((m) => ({ default: m.SettingsPage })));
// Loaded on demand (still cached for offline use by the service worker).
const HealthPage = lazy(() => import("./pages/Health.js").then((m) => ({ default: m.HealthPage })));
// Loaded on demand (still cached for offline use by the service worker).
const DesignPage = lazy(() => import("./pages/Design.js").then((m) => ({ default: m.DesignPage })));
import { PartiesPage, PartyFormPage } from "./pages/Parties.js";
import { PartyDetailPage } from "./pages/PartyDetail.js";
// Loaded on demand (still cached for offline use by the service worker).
const PipelinePage = lazy(() => import("./pages/Pipeline.js").then((m) => ({ default: m.PipelinePage })));
import { VisitsPage } from "./pages/Visits.js";
// Loaded on demand (still cached for offline use by the service worker).
const CompliancePage = lazy(() => import("./pages/Compliance.js").then((m) => ({ default: m.CompliancePage })));
// Loaded on demand (still cached for offline use by the service worker).
const ResearchPage = lazy(() => import("./pages/Research.js").then((m) => ({ default: m.ResearchPage })));
// Loaded on demand (still cached for offline use by the service worker).
const TemplatesPage = lazy(() => import("./pages/Templates.js").then((m) => ({ default: m.TemplatesPage })));
import { MorePage } from "./pages/More.js";
// Loaded on demand (still cached for offline use by the service worker).
const PricesPage = lazy(() => import("./pages/Prices.js").then((m) => ({ default: m.PricesPage })));
const RatesPage = lazy(() => import("./pages/Rates.js").then((m) => ({ default: m.RatesPage })));
const MoneyPage = lazy(() => import("./pages/Money.js").then((m) => ({ default: m.MoneyPage })));
const BooksPage = lazy(() => import("./pages/Books.js").then((m) => ({ default: m.BooksPage })));
const PartnersPage = lazy(() => import("./pages/Partners.js").then((m) => ({ default: m.PartnersPage })));
import { can } from "../../shared/permissions.js";

/** If an on demand page cannot load (offline before the app finished caching), say so instead of waiting forever. */
class PageLoadBoundary extends Component<{ children: ReactNode; message: string; retry: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="empty" role="alert">
        <p>{this.props.message}</p>
        <button className="btn" onClick={() => window.location.reload()}>
          {this.props.retry}
        </button>
      </div>
    );
  }
}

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
      <PageLoadBoundary key={location} message={t("errors.pageOffline")} retry={t("common.retry")}>
      <Suspense fallback={<div className="skeleton" style={{ height: 160 }} aria-busy="true" />}>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/tasks" component={TasksPage} />
        <Route path="/parties">{can(me?.role, "parties", "read") ? <PartiesPage /> : <NotFound />}</Route>
        <Route path="/parties/new">{can(me?.role, "parties", "create") ? <PartyFormPage /> : <NotFound />}</Route>
        <Route path="/parties/:id/edit">{(p) => (can(me?.role, "parties", "update") ? <PartyFormPage id={p.id} /> : <NotFound />)}</Route>
        <Route path="/parties/:id">{(p) => <PartyDetailPage id={p.id} />}</Route>
        <Route path="/pipeline/sales">{<PipelinePage kind="sales" />}</Route>
        <Route path="/pipeline/suppliers">{<PipelinePage kind="suppliers" />}</Route>
        <Route path="/visits" component={VisitsPage} />
        <Route path="/compliance">{can(me?.role, "screenings", "read") ? <CompliancePage /> : <NotFound />}</Route>
        <Route path="/research">{can(me?.role, "research", "read") ? <ResearchPage /> : <NotFound />}</Route>
        <Route path="/templates" component={TemplatesPage} />
        <Route path="/prices">{can(me?.role, "catalog", "read") ? <PricesPage /> : <NotFound />}</Route>
        <Route path="/rates">{can(me?.role, "rates", "read") ? <RatesPage /> : <NotFound />}</Route>
        <Route path="/money">{can(me?.role, "expenses", "read") ? <MoneyPage /> : <NotFound />}</Route>
        <Route path="/books">{can(me?.role, "ledger", "read") ? <BooksPage /> : <NotFound />}</Route>
        <Route path="/partners">{can(me?.role, "partners", "read") ? <PartnersPage /> : <NotFound />}</Route>
        <Route path="/more" component={MorePage} />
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
      </Suspense>
      </PageLoadBoundary>
    </AppShell>
  );
}

export function App() {
  return (
    <AppProvider>
      <Router hook={useViewTransitionLocation}>
        <Routes />
      </Router>
    </AppProvider>
  );
}
