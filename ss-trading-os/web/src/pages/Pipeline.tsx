import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp } from "../state/app.js";
import { SALES_STAGES, STAGES_NEEDING_CLEAR_SCREENING, SUPPLIER_STAGES, type PartyRecord, type ScreeningStatus } from "../../../shared/sync.js";
import { can } from "../../../shared/permissions.js";
import { partyName, useParties, useScreeningIndex } from "../lib/data.js";
import { Icon } from "../components/Icon.js";

type Kind = "sales" | "suppliers";
/** How a stage reads on the board: still in progress, a win, or a loss. */
type Tone = "progress" | "won" | "lost";
const TONE: Record<string, Tone> = { first_order: "won", repeat_customer: "won", lost: "lost", approved: "won", active: "won", rejected: "lost" };
const SCREEN_DOT: Record<ScreeningStatus, string> = { unscreened: "warn", due: "warn", clear: "ok", review: "danger", blocked: "danger" };
const COL_STEP = 284;

/**
 * Pipeline boards (brief 8.2). Every stage is visible at once in the stage strip; the columns scroll sideways.
 * A card moves by dragging it to another column (mouse, trackpad) or with its stage menu (keyboard, touch, screen
 * readers), and every move can be undone from the confirmation. Supplier stages that need a clear OFAC screening
 * are shown as locked for suppliers that are not clear, so the server never has to refuse the move.
 */
export function PipelinePage({ kind }: { kind: Kind }) {
  const { t } = useTranslation();
  const { prefs, sync, me, toast } = useApp();
  const parties = useParties();
  const screens = useScreeningIndex();
  const stages: readonly string[] = kind === "sales" ? SALES_STAGES : SUPPLIER_STAGES;
  const field = kind === "sales" ? "sales_stage" : "supplier_stage";
  const belongs = (p: PartyRecord) => p.status !== "archived" && (kind === "sales" ? p.types.some((x) => x === "prospect" || x === "customer") : p.types.includes("supplier"));
  const inBoard = parties.filter((p) => belongs(p) && p[field] !== null);
  const unstaged = parties.filter((p) => belongs(p) && p[field] === null);
  const label = (s: string) => t(kind === "sales" ? `crm.salesStages.${s}` : `crm.supplierStages.${s}`);
  const canGate = can(me?.role, "screenings", "update");
  const statusOf = (p: PartyRecord): ScreeningStatus => screens.get(p.id)?.status ?? "unscreened";

  /** Why a party cannot go to a stage, or null when it can. Mirrors the server rule for supplier stages. */
  const blockedReason = (p: PartyRecord, stage: string): string | null => {
    if (kind !== "suppliers" || !STAGES_NEEDING_CLEAR_SCREENING.has(stage)) return null;
    if (!canGate) return t("pipeline.ownerOnly");
    if (statusOf(p) !== "clear") return t("pipeline.screenFirst");
    return null;
  };

  const move = (p: PartyRecord, target: string | null) => {
    const stage = target === "__off" ? null : target;
    if (stage === p[field]) return;
    const reason = stage ? blockedReason(p, stage) : null;
    if (reason) {
      toast(t("pipeline.cannotMove", { stage: label(stage!), reason }));
      return;
    }
    const before = p[field];
    void sync.save("parties", { [field]: stage } as Partial<PartyRecord>, p.id);
    toast(stage ? t("pipeline.moved", { name: partyName(p, prefs.language), stage: label(stage) }) : t("pipeline.removed"), {
      label: t("pipeline.undo"),
      run: () => void sync.save("parties", { [field]: before } as Partial<PartyRecord>, p.id),
    });
  };

  // Drag and drop (pointer devices). The stage menu on each card does the same for everyone else.
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragged = dragId ? inBoard.find((p) => p.id === dragId) : undefined;
  const onDrop = (e: DragEvent, stage: string) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/x-sstos-party") || dragId;
    const p = inBoard.find((x) => x.id === id);
    setOver(null);
    setDragId(null);
    if (p) move(p, stage);
  };

  // Sideways scrolling: arrows, edge fades, and jumping to a stage from the strip.
  const board = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const readEdges = () => {
    const el = board.current;
    if (!el) return;
    const x = Math.abs(el.scrollLeft);
    setEdges({ start: x < 4, end: x + el.clientWidth >= el.scrollWidth - 4 });
  };
  useEffect(() => {
    readEdges();
    window.addEventListener("resize", readEdges);
    return () => window.removeEventListener("resize", readEdges);
  }, [kind, inBoard.length]);
  const smooth = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
  const scrollBy = (dir: 1 | -1) => {
    const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
    board.current?.scrollBy({ left: dir * rtl * COL_STEP * 2, behavior: smooth() });
  };
  const jumpTo = (stage: string) => document.getElementById(`col-${kind}-${stage}`)?.scrollIntoView({ inline: "start", block: "nearest", behavior: smooth() });

  const count = (s: string) => inBoard.filter((p) => p[field] === s).length;
  const won = stages.filter((s) => TONE[s] === "won").reduce((n, s) => n + count(s), 0);
  const lost = stages.filter((s) => TONE[s] === "lost").reduce((n, s) => n + count(s), 0);

  return (
    <div className="stack pipeline">
      <div className="page-head">
        <div>
          <h1>{kind === "sales" ? t("pipeline.sales") : t("pipeline.suppliers")}</h1>
          <p className="page-sub" data-testid="pipeline-summary">
            {t(kind === "sales" ? "pipeline.summarySales" : "pipeline.summarySuppliers", { onBoard: inBoard.length, won, lost })}
          </p>
        </div>
        <nav className="switch" aria-label={t("pipeline.title")}>
          <Link href="/pipeline/sales" aria-current={kind === "sales" ? "page" : undefined}>
            {t("pipeline.salesShort")}
          </Link>
          <Link href="/pipeline/suppliers" aria-current={kind === "suppliers" ? "page" : undefined}>
            {t("pipeline.suppliersShort")}
          </Link>
        </nav>
      </div>

      <nav className="stage-strip" aria-label={t("pipeline.stages")}>
        <ol>
          {stages.map((s, i) => (
            <li key={s} data-tone={TONE[s] ?? "progress"} style={{ "--step": stages.length > 1 ? i / (stages.length - 1) : 0 } as CSSProperties}>
              <button type="button" onClick={() => jumpTo(s)}>
                <span className="stage-count num">{count(s)}</span>
                <span className="stage-name">{label(s)}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="board-frame" data-start={edges.start} data-end={edges.end}>
        <div className="board-arrows">
          <button type="button" className="btn btn-sm btn-icon" onClick={() => scrollBy(-1)} disabled={edges.start} aria-label={t("pipeline.scrollBack")}>
            <Icon name="chevStart" />
          </button>
          <button type="button" className="btn btn-sm btn-icon" onClick={() => scrollBy(1)} disabled={edges.end} aria-label={t("pipeline.scrollForward")}>
            <Icon name="chevEnd" />
          </button>
        </div>
        <div className="board" ref={board} onScroll={readEdges} data-testid={`board-${kind}`}>
          {stages.map((s, i) => {
            const cards = inBoard.filter((p) => p[field] === s);
            const lockedForDrag = dragged ? blockedReason(dragged, s) : null;
            return (
              <section
                key={s}
                id={`col-${kind}-${s}`}
                className="board-col"
                aria-label={label(s)}
                data-stage={s}
                data-tone={TONE[s] ?? "progress"}
                data-over={over === s && !lockedForDrag ? "yes" : over === s ? "locked" : undefined}
                style={{ "--step": stages.length > 1 ? i / (stages.length - 1) : 0 } as CSSProperties}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = lockedForDrag ? "none" : "move";
                  if (over !== s) setOver(s);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === s ? null : o));
                }}
                onDrop={(e) => onDrop(e, s)}
              >
                <h2 className="board-head">
                  <span className="stage-dot" aria-hidden />
                  <span className="grow">{label(s)}</span>
                  <span className="board-count num">{cards.length}</span>
                </h2>
                {kind === "suppliers" && STAGES_NEEDING_CLEAR_SCREENING.has(s) && (
                  <p className="board-rule">
                    <Icon name="compliance" /> {t("pipeline.needsClear")}
                  </p>
                )}
                {cards.length === 0 && <p className="board-empty">{dragged ? (lockedForDrag ?? t("pipeline.dropHere")) : t("pipeline.emptyStage")}</p>}
                {cards.map((p) => {
                  const st = statusOf(p);
                  return (
                    <article
                      key={p.id}
                      className="board-card"
                      draggable
                      data-dragging={dragId === p.id || undefined}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/x-sstos-party", p.id);
                        e.dataTransfer.effectAllowed = "move";
                        setDragId(p.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOver(null);
                      }}
                    >
                      <Link href={`/parties/${p.id}`} className="board-name" draggable={false}>
                        {partyName(p, prefs.language)}
                      </Link>
                      {p.tags.length > 0 && <p className="board-tags">{p.tags.slice(0, 3).join(", ")}</p>}
                      <div className="board-foot">
                        <span className="screen-state" data-tone={SCREEN_DOT[st]} data-testid="screening-badge" data-status={st}>
                          <span className="dot" aria-hidden />
                          {t(`screening.status.${st}`)}
                        </span>
                        <select className="stage-select" value="" onChange={(e) => e.target.value && move(p, e.target.value)} aria-label={`${t("pipeline.moveTo")}: ${partyName(p, prefs.language)}`}>
                          <option value="" disabled>
                            {t("pipeline.moveMenu")}
                          </option>
                          {stages
                            .filter((x) => x !== s)
                            .map((x) => {
                              const why = blockedReason(p, x);
                              return (
                                <option key={x} value={x} disabled={Boolean(why)}>
                                  {why ? `${label(x)} (${why})` : label(x)}
                                </option>
                              );
                            })}
                          <option value="__off">{t("pipeline.takeOff")}</option>
                        </select>
                      </div>
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      </div>
      <p className="muted board-hint">{t("pipeline.dragHint")}</p>

      {unstaged.length > 0 && (
        <section className="card" aria-labelledby="unstaged-h">
          <h2 id="unstaged-h">
            {t("pipeline.noStage")} <span className="board-count num">{unstaged.length}</span>
          </h2>
          <ul className="list">
            {unstaged.map((p) => (
              <li key={p.id}>
                <Link href={`/parties/${p.id}`} className="grow board-name">
                  {partyName(p, prefs.language)}
                </Link>
                <select className="stage-select" value="" onChange={(e) => move(p, e.target.value)} aria-label={`${t("pipeline.moveTo")}: ${partyName(p, prefs.language)}`}>
                  <option value="">{t("pipeline.addToBoard")}</option>
                  {stages.map((x) => (
                    <option key={x} value={x} disabled={Boolean(blockedReason(p, x))}>
                      {blockedReason(p, x) ? `${label(x)} (${blockedReason(p, x)})` : label(x)}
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
