import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "wouter";
import { useApp } from "../state/app.js";
import { matches, normalizePhone, searchKey } from "../../../shared/text.js";
import { ADVISOR_KINDS, PARTY_TYPES, SALES_STAGES, SUPPLIER_STAGES, type PartyRecord, type PartyType } from "../../../shared/sync.js";
import { partyName, useLastContact, useParties, useParty, useScreeningIndex } from "../lib/data.js";
import { formatDate } from "../lib/format.js";
import { ScreeningBadge, RedFlagNotice } from "../components/crm.js";
import { Icon } from "../components/Icon.js";

export function PartiesPage() {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const parties = useParties();
  const screens = useScreeningIndex();
  const last = useLastContact();
  const [q, setQ] = useState("");
  const [type, setType] = useState<PartyType | "all">("all");
  const [screen, setScreen] = useState<"all" | "needs">("all");

  const list = useMemo(() => {
    const digits = normalizePhone(q);
    return parties
      .filter((p) => p.status !== "archived")
      .filter((p) => type === "all" || p.types.includes(type))
      .filter((p) => screen === "all" || ["unscreened", "due", "review"].includes(screens.get(p.id)?.status ?? "unscreened"))
      .filter((p) => !q.trim() || matches([p.legal_name, p.trade_name, p.name_ar, p.area, p.city, ...(p.tags ?? [])].filter(Boolean).join(" "), q) || (digits.length >= 4 && p.phone_keys?.some((k) => k.includes(digits))))
      .sort((a, b) => (last.get(b.id) ?? b.updated_at).localeCompare(last.get(a.id) ?? a.updated_at));
  }, [parties, q, type, screen, screens, last]);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("crm.parties")}</h1>
        <Link href="/parties/new" className="btn btn-primary">
          <Icon name="plus" /> {t("crm.newParty")}
        </Link>
      </div>
      <div className="card stack" style={{ gap: "var(--sp-3)" }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("crm.searchPlaceholder")} aria-label={t("crm.searchParty")} type="search" />
        <div className="row" style={{ gap: "var(--sp-2)" }}>
          <select className="select" style={{ width: "auto", minWidth: 160 }} value={type} onChange={(e) => setType(e.target.value as PartyType | "all")} aria-label={t("crm.type")}>
            <option value="all">{t("crm.allTypes")}</option>
            {PARTY_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`crm.types.${x}`)}
              </option>
            ))}
          </select>
          <div className="segmented" role="group" aria-label={t("screening.title")}>
            <button type="button" aria-pressed={screen === "all"} onClick={() => setScreen("all")}>
              {t("tasks.filterAll")}
            </button>
            <button type="button" aria-pressed={screen === "needs"} onClick={() => setScreen("needs")}>
              {t("crm.needsScreening")}
            </button>
          </div>
        </div>
      </div>
      <section className="card">
        {list.length === 0 ? (
          <p className="empty">{parties.length ? t("crm.noMatches") : t("crm.emptyParties")}</p>
        ) : (
          <ul className="list" data-testid="party-list">
            {list.map((p) => (
              <li key={p.id}>
                <Link href={`/parties/${p.id}`} className="grow" style={{ color: "inherit", textDecoration: "none", minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{partyName(p, prefs.language)}</div>
                  <div className="row" style={{ gap: "var(--sp-2)", marginTop: 2 }}>
                    {p.types.map((x) => (
                      <span key={x} className="badge badge-muted">
                        {t(`crm.types.${x}`)}
                      </span>
                    ))}
                    {p.area && <span className="muted" style={{ fontSize: "var(--fs-sm)" }}>{p.area}</span>}
                    {last.get(p.id) && <span className="muted" style={{ fontSize: "var(--fs-sm)" }}>{t("crm.lastContact", { when: formatDate(last.get(p.id)!.slice(0, 10), prefs) })}</span>}
                  </div>
                </Link>
                <ScreeningBadge status={screens.get(p.id)?.status ?? "unscreened"} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

type FormState = {
  legal_name: string;
  trade_name: string;
  name_ar: string;
  types: PartyType[];
  advisor_kind: string;
  country: string;
  city: string;
  area: string;
  phones: string;
  whatsapp: string;
  email: string;
  website: string;
  preferred_language: string;
  preferred_channel: string;
  how_met: string;
  referred_by_party_id: string;
  tags: string;
  sales_stage: string;
  supplier_stage: string;
  notes: string;
};

function toForm(p?: PartyRecord | null): FormState {
  return {
    legal_name: p?.legal_name ?? "",
    trade_name: p?.trade_name ?? "",
    name_ar: p?.name_ar ?? "",
    types: p?.types ?? ["prospect"],
    advisor_kind: p?.advisor_kind ?? "",
    country: p?.country ?? "SY",
    city: p?.city ?? "",
    area: p?.area ?? "",
    phones: (p?.phones ?? []).join(", "),
    whatsapp: p?.whatsapp ?? "",
    email: p?.email ?? "",
    website: p?.website ?? "",
    preferred_language: p?.preferred_language ?? "",
    preferred_channel: p?.preferred_channel ?? "",
    how_met: p?.how_met ?? "",
    referred_by_party_id: p?.referred_by_party_id ?? "",
    tags: (p?.tags ?? []).join(", "),
    sales_stage: p?.sales_stage ?? "",
    supplier_stage: p?.supplier_stage ?? "",
    notes: p?.notes ?? "",
  };
}

const nul = (v: string) => (v.trim() ? v.trim() : null);

export function PartyFormPage({ id }: { id?: string }) {
  const existing = useParty(id);
  const { t } = useTranslation();
  if (id && existing === undefined) return <div className="skeleton" style={{ height: 320 }} aria-busy="true" />;
  if (id && existing === null) return <p className="empty">{t("errors.notFound")}</p>;
  // Rendered only once the record is loaded, so typing can never start from an empty form.
  return <PartyForm key={id ?? "new"} id={id} existing={existing ?? undefined} />;
}

function PartyForm({ id, existing }: { id?: string; existing?: PartyRecord }) {
  const { t } = useTranslation();
  const [, navigate] = useLocation();
  const { sync, prefs } = useApp();
  const parties = useParties();
  const [form, setF] = useState<FormState>(() => toForm(existing));
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF({ ...form, [k]: v });

  // Duplicate check on names and phone numbers, against parties stored on this device.
  const dupes = useMemo(() => {
    const key = searchKey(form.legal_name);
    const phones = [...form.phones.split(","), form.whatsapp].map(normalizePhone).filter((x) => x.length >= 8);
    return parties.filter(
      (p) =>
        p.id !== id &&
        ((key.length >= 4 && (p.name_key === key || (form.name_ar && p.name_ar && searchKey(p.name_ar) === searchKey(form.name_ar)))) ||
          phones.some((ph) => p.phone_keys?.some((k) => k.slice(-8) === ph.slice(-8)))),
    );
  }, [form.legal_name, form.name_ar, form.phones, form.whatsapp, parties, id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.legal_name.trim() || !form.types.length) return;
    const data: Partial<PartyRecord> = {
      legal_name: form.legal_name.trim(),
      trade_name: nul(form.trade_name),
      name_ar: nul(form.name_ar),
      types: form.types,
      advisor_kind: form.types.includes("advisor") ? ((nul(form.advisor_kind) as PartyRecord["advisor_kind"]) ?? "other") : null,
      country: nul(form.country),
      city: nul(form.city),
      area: nul(form.area),
      phones: form.phones.split(",").map((x) => x.trim()).filter((x) => x.length >= 3),
      whatsapp: nul(form.whatsapp),
      email: nul(form.email),
      website: nul(form.website),
      preferred_language: (nul(form.preferred_language) as PartyRecord["preferred_language"]) ?? null,
      preferred_channel: (nul(form.preferred_channel) as PartyRecord["preferred_channel"]) ?? null,
      how_met: nul(form.how_met),
      referred_by_party_id: nul(form.referred_by_party_id),
      tags: form.tags.split(",").map((x) => x.trim()).filter(Boolean),
      sales_stage: (nul(form.sales_stage) as PartyRecord["sales_stage"]) ?? null,
      supplier_stage: (nul(form.supplier_stage) as PartyRecord["supplier_stage"]) ?? null,
      notes: nul(form.notes),
    };
    const newId = await sync.save("parties", data, id);
    navigate(`/parties/${newId}`);
  };

  const isSales = form.types.some((x) => x === "prospect" || x === "customer");
  const isSupplier = form.types.includes("supplier");

  return (
    <form className="stack" onSubmit={submit} aria-label={id ? t("crm.editParty") : t("crm.newParty")}>
      <div className="page-head">
        <h1>{id ? t("crm.editParty") : t("crm.newParty")}</h1>
        <button className="btn btn-primary" disabled={!form.legal_name.trim() || !form.types.length}>
          {t("common.save")}
        </button>
      </div>
      {dupes.length > 0 && (
        <div className="alert alert-warn" data-testid="duplicate-warning">
          <Icon name="alert" />
          <p>
            {t("crm.possibleDuplicate")}{" "}
            {dupes.slice(0, 3).map((d) => (
              <Link key={d.id} href={`/parties/${d.id}`} style={{ marginInlineEnd: "var(--sp-2)" }}>
                {partyName(d, prefs.language)}
              </Link>
            ))}
          </p>
        </div>
      )}
      <section className="card stack">
        <div className="field">
          <label htmlFor="pf-legal">{t("crm.legalName")}</label>
          <input id="pf-legal" className="input" value={form.legal_name} onChange={(e) => set("legal_name", e.target.value)} required />
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="pf-ar">{t("crm.nameAr")}</label>
            <input id="pf-ar" className="input" dir="rtl" lang="ar" value={form.name_ar} onChange={(e) => set("name_ar", e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="pf-trade">{t("crm.tradeName")}</label>
            <input id="pf-trade" className="input" value={form.trade_name} onChange={(e) => set("trade_name", e.target.value)} />
          </div>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 500, fontSize: "var(--fs-sm)", marginBottom: "var(--sp-1)" }}>{t("crm.type")}</legend>
          <div className="row" style={{ gap: "var(--sp-2)" }}>
            {PARTY_TYPES.map((x) => (
              <label key={x} className="badge badge-muted" style={{ cursor: "pointer", padding: "var(--sp-2) var(--sp-3)", minHeight: 36 }}>
                <input type="checkbox" checked={form.types.includes(x)} onChange={(e) => set("types", e.target.checked ? [...form.types, x] : form.types.filter((y) => y !== x))} />
                {t(`crm.types.${x}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {form.types.includes("advisor") && (
          <div className="field">
            <label htmlFor="pf-adv">{t("crm.advisorKind")}</label>
            <select id="pf-adv" className="select" value={form.advisor_kind} onChange={(e) => set("advisor_kind", e.target.value)}>
              {ADVISOR_KINDS.map((x) => (
                <option key={x} value={x}>
                  {t(`crm.advisorKinds.${x}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="row">
          {isSales && (
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label htmlFor="pf-ss">{t("crm.salesStage")}</label>
              <select id="pf-ss" className="select" value={form.sales_stage} onChange={(e) => set("sales_stage", e.target.value)}>
                <option value="">{t("crm.none")}</option>
                {SALES_STAGES.map((x) => (
                  <option key={x} value={x}>
                    {t(`crm.salesStages.${x}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {isSupplier && (
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label htmlFor="pf-sup">{t("crm.supplierStage")}</label>
              <select id="pf-sup" className="select" value={form.supplier_stage} onChange={(e) => set("supplier_stage", e.target.value)}>
                <option value="">{t("crm.none")}</option>
                {SUPPLIER_STAGES.map((x) => (
                  <option key={x} value={x}>
                    {t(`crm.supplierStages.${x}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>
      <section className="card stack">
        <h2>{t("crm.contactDetails")}</h2>
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="pf-wa">{t("crm.whatsapp")}</label>
            <input id="pf-wa" className="input" dir="ltr" inputMode="tel" placeholder="+963 9xx xxx xxx" value={form.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="pf-ph">{t("crm.phones")}</label>
            <input id="pf-ph" className="input" dir="ltr" inputMode="tel" value={form.phones} onChange={(e) => set("phones", e.target.value)} />
            <span className="hint">{t("crm.phonesHint")}</span>
          </div>
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 120 }}>
            <label htmlFor="pf-country">{t("crm.country")}</label>
            <select id="pf-country" className="select" value={form.country} onChange={(e) => set("country", e.target.value)}>
              <option value="SY">{t("crm.countries.SY")}</option>
              <option value="LB">{t("crm.countries.LB")}</option>
              <option value="">{t("crm.countries.other")}</option>
            </select>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 140 }}>
            <label htmlFor="pf-city">{t("crm.city")}</label>
            <input id="pf-city" className="input" value={form.city} onChange={(e) => set("city", e.target.value)} />
          </div>
          <div className="field" style={{ flex: 2, minWidth: 180 }}>
            <label htmlFor="pf-area">{t("crm.area")}</label>
            <input id="pf-area" className="input" value={form.area} onChange={(e) => set("area", e.target.value)} />
          </div>
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="pf-email">{t("crm.email")}</label>
            <input id="pf-email" className="input" dir="ltr" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="pf-web">{t("crm.website")}</label>
            <input id="pf-web" className="input" dir="ltr" value={form.website} onChange={(e) => set("website", e.target.value)} />
          </div>
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 160 }}>
            <label htmlFor="pf-lang">{t("crm.preferredLanguage")}</label>
            <select id="pf-lang" className="select" value={form.preferred_language} onChange={(e) => set("preferred_language", e.target.value)}>
              <option value="">{t("crm.none")}</option>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 160 }}>
            <label htmlFor="pf-chan">{t("crm.preferredChannel")}</label>
            <select id="pf-chan" className="select" value={form.preferred_channel} onChange={(e) => set("preferred_channel", e.target.value)}>
              <option value="">{t("crm.none")}</option>
              {(["whatsapp", "call", "visit", "email"] as const).map((x) => (
                <option key={x} value={x}>
                  {t(`crm.channels.${x}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>
      <section className="card stack">
        <h2>{t("crm.relationship")}</h2>
        <div className="field">
          <label htmlFor="pf-how">{t("crm.howMet")}</label>
          <input id="pf-how" className="input" value={form.how_met} onChange={(e) => set("how_met", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pf-ref">{t("crm.referredBy")}</label>
          <select id="pf-ref" className="select" value={form.referred_by_party_id} onChange={(e) => set("referred_by_party_id", e.target.value)}>
            <option value="">{t("crm.none")}</option>
            {parties
              .filter((p) => p.id !== id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {partyName(p, prefs.language)}
                </option>
              ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pf-tags">{t("crm.tags")}</label>
          <input id="pf-tags" className="input" value={form.tags} onChange={(e) => set("tags", e.target.value)} />
          <span className="hint">{t("crm.tagsHint")}</span>
        </div>
        <div className="field">
          <label htmlFor="pf-notes">{t("crm.notes")}</label>
          <textarea id="pf-notes" className="input" rows={4} value={form.notes} onChange={(e) => set("notes", e.target.value)} style={{ paddingBlock: "var(--sp-2)" }} />
        </div>
        <RedFlagNotice text={form.notes} />
      </section>
      <button className="btn btn-primary" disabled={!form.legal_name.trim() || !form.types.length}>
        {t("common.save")}
      </button>
    </form>
  );
}
