import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp } from "../state/app.js";
import { SALES_STAGES, SUPPLIER_STAGES, type PartyRecord } from "../../../shared/sync.js";
import { partyName, useParties, useScreeningIndex } from "../lib/data.js";
import { ScreeningBadge } from "../components/crm.js";

/**
 * Kanban boards (brief 8.2). Moving a card is a stage select on each card, which works the same with a
 * finger on a phone, a mouse, or a keyboard, and offline.
 */
export function PipelinePage({ kind }: { kind: "sales" | "suppliers" }) {
  const { t } = useTranslation();
  const { prefs, sync } = useApp();
  const parties = useParties();
  const screens = useScreeningIndex();
  const stages = kind === "sales" ? SALES_STAGES : SUPPLIER_STAGES;
  const field = kind === "sales" ? "sales_stage" : "supplier_stage";
  const inBoard = parties.filter((p) => p.status !== "archived" && p[field] !== null && (kind === "sales" ? p.types.some((x) => x === "prospect" || x === "customer") : p.types.includes("supplier")));
  const unstaged = parties.filter((p) => p.status !== "archived" && p[field] === null && (kind === "sales" ? p.types.some((x) => x === "prospect" || x === "customer") : p.types.includes("supplier")));

  const move = (p: PartyRecord, stage: string) => void sync.save("parties", { [field]: stage || null } as Partial<PartyRecord>, p.id);
  const label = (s: string) => t(kind === "sales" ? `crm.salesStages.${s}` : `crm.supplierStages.${s}`);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{kind === "sales" ? t("pipeline.sales") : t("pipeline.suppliers")}</h1>
        <div className="segmented" role="group" aria-label={t("pipeline.title")}>
          <Link href="/pipeline/sales" className="btn btn-ghost btn-sm" aria-current={kind === "sales" ? "page" : undefined}>
            {t("pipeline.sales")}
          </Link>
          <Link href="/pipeline/suppliers" className="btn btn-ghost btn-sm" aria-current={kind === "suppliers" ? "page" : undefined}>
            {t("pipeline.suppliers")}
          </Link>
        </div>
      </div>
      <div className="board" data-testid={`board-${kind}`}>
        {stages.map((s) => {
          const cards = inBoard.filter((p) => p[field] === s);
          return (
            <section key={s} className="board-col" aria-label={label(s)} data-stage={s}>
              <h2 className="board-head">
                {label(s)} <span className="badge badge-muted num">{cards.length}</span>
              </h2>
              {cards.map((p) => (
                <article key={p.id} className="board-card">
                  <Link href={`/parties/${p.id}`} style={{ fontWeight: 500 }}>
                    {partyName(p, prefs.language)}
                  </Link>
                  <div className="row" style={{ gap: "var(--sp-1)" }}>
                    {p.tags.slice(0, 3).map((x) => (
                      <span key={x} className="badge badge-muted">
                        {x}
                      </span>
                    ))}
                    <ScreeningBadge status={screens.get(p.id)?.status ?? "unscreened"} />
                  </div>
                  <select className="select" value={s} onChange={(e) => move(p, e.target.value)} aria-label={`${t("pipeline.moveTo")}: ${partyName(p, prefs.language)}`}>
                    {stages.map((x) => (
                      <option key={x} value={x}>
                        {label(x)}
                      </option>
                    ))}
                  </select>
                </article>
              ))}
            </section>
          );
        })}
      </div>
      {unstaged.length > 0 && (
        <section className="card">
          <h2>{t("pipeline.noStage")}</h2>
          <ul className="list">
            {unstaged.map((p) => (
              <li key={p.id}>
                <Link href={`/parties/${p.id}`} className="grow">
                  {partyName(p, prefs.language)}
                </Link>
                <select className="select" style={{ width: "auto" }} value="" onChange={(e) => move(p, e.target.value)} aria-label={`${t("pipeline.moveTo")}: ${partyName(p, prefs.language)}`}>
                  <option value="">{t("pipeline.addToBoard")}</option>
                  {stages.map((x) => (
                    <option key={x} value={x}>
                      {label(x)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
