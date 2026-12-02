import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { can } from "../../../shared/permissions.js";
import { CURRENCY_CODES, parseAmount, type Currency } from "../../../shared/money.js";
import { MARKETS, PRICE_LEVELS, PRODUCT_CATEGORIES, type MarketPriceRecord } from "../../../shared/sync.js";
import { formatDate } from "../lib/format.js";
import { median, money, useBrands, useMarketPrices, useProducts } from "../lib/numbers.js";
import { today } from "../lib/data.js";
import { LineChart } from "../components/LineChart.js";
import { DocThumb, PhotoInput, ProvenanceInputs, SourceBadge, StaleBadge, emptyProvenance, provenanceComplete } from "../components/numbers.js";

type Tab = "log" | "history" | "catalog";

/** Market price tracker (brief 8.5): log a shelf or garage price in seconds, offline, with photo and provenance. */
export function PricesPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("log");
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("numbers.prices.title")}</h1>
      </div>
      <div className="tabs" role="tablist">
        {(["log", "history", "catalog"] as Tab[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {t(`numbers.prices.tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "log" && <LogPrice />}
      {tab === "history" && <History />}
      {tab === "catalog" && <Catalog />}
    </div>
  );
}

function productLabel(p: { name: string; name_ar: string | null; pack_size: string | null } | undefined, lang: string) {
  if (!p) return "";
  return `${(lang === "ar" && p.name_ar) || p.name}${p.pack_size ? ` ${p.pack_size}` : ""}`;
}

function LogPrice() {
  const { t } = useTranslation();
  const { prefs, sync, toast, me } = useApp();
  const products = useProducts().filter((p) => p.active && !p.deleted_at);
  const prices = useMarketPrices();
  const [productId, setProductId] = useState<string>("");
  const [itemText, setItemText] = useState("");
  const [market, setMarket] = useState<string>("damascus_area");
  const [level, setLevel] = useState<string>("garage");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<Currency>("SYP");
  const [unit, setUnit] = useState("");
  const [outlet, setOutlet] = useState("");
  const [confidence, setConfidence] = useState<"low" | "medium" | "high">("medium");
  const [photo, setPhoto] = useState<string | null>(null);
  const [prov, setProv] = useState(emptyProvenance());
  const [where, setWhere] = useState<{ lat: number; lng: number } | null>(null);
  const minor = parseAmount(amount);
  const valid = (productId || itemText.trim()) && minor && minor > 0 && unit.trim() && provenanceComplete(prov);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await sync.save("market_prices", {
      product_id: productId || null,
      item_text: itemText.trim() || null,
      market: market as MarketPriceRecord["market"],
      price_level: level as MarketPriceRecord["price_level"],
      amount_minor: minor!,
      currency,
      unit: unit.trim(),
      outlet_text: outlet.trim() || null,
      photo_doc_id: photo,
      lat: where?.lat ?? null,
      lng: where?.lng ?? null,
      confidence,
      observed_on: today(),
      ...prov,
    });
    setAmount("");
    setPhoto(null);
    setWhere(null);
    toast(t("numbers.prices.saved"));
  };

  const recent = [...prices].filter((p) => !p.deleted_at).sort((a, b) => b.observed_on.localeCompare(a.observed_on) || b.created_at.localeCompare(a.created_at)).slice(0, 15);
  const pname = (p: MarketPriceRecord) => (p.product_id ? productLabel(products.find((x) => x.id === p.product_id), prefs.language) : (p.item_text ?? ""));

  return (
    <>
      {can(me?.role, "catalog", "create") && (
        <section className="card" aria-labelledby="log-h">
          <h2 id="log-h">{t("numbers.prices.logTitle")}</h2>
          <form className="stack" onSubmit={submit}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="p-product">{t("numbers.prices.product")}</label>
                <select id="p-product" className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">{t("numbers.prices.typeInstead")}</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {productLabel(p, prefs.language)}
                    </option>
                  ))}
                </select>
              </div>
              {!productId && (
                <div className="field">
                  <label htmlFor="p-item">{t("numbers.prices.item")}</label>
                  <input id="p-item" className="input" value={itemText} onChange={(e) => setItemText(e.target.value)} placeholder={t("numbers.prices.itemHint")} />
                </div>
              )}
              <div className="field">
                <label htmlFor="p-amount">{t("numbers.prices.price")}</label>
                <input id="p-amount" className="input num" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={amount !== "" && !minor} />
              </div>
              <div className="field">
                <label htmlFor="p-cur">{t("numbers.currency")}</label>
                <select id="p-cur" className="select" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                  {CURRENCY_CODES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="p-unit">{t("numbers.prices.unit")}</label>
                <input id="p-unit" className="input" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder={t("numbers.prices.unitHint")} />
              </div>
              <div className="field">
                <label htmlFor="p-market">{t("numbers.prices.market")}</label>
                <select id="p-market" className="select" value={market} onChange={(e) => setMarket(e.target.value)}>
                  {MARKETS.map((m) => (
                    <option key={m} value={m}>
                      {t(`numbers.markets.${m}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="p-level">{t("numbers.prices.level")}</label>
                <select id="p-level" className="select" value={level} onChange={(e) => setLevel(e.target.value)}>
                  {PRICE_LEVELS.map((m) => (
                    <option key={m} value={m}>
                      {t(`numbers.levels.${m}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="p-outlet">
                  {t("numbers.prices.outlet")} <span className="muted">({t("common.optional")})</span>
                </label>
                <input id="p-outlet" className="input" value={outlet} onChange={(e) => setOutlet(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="p-conf">{t("numbers.prices.confidence")}</label>
                <select id="p-conf" className="select" value={confidence} onChange={(e) => setConfidence(e.target.value as "low")}>
                  {(["low", "medium", "high"] as const).map((c) => (
                    <option key={c} value={c}>
                      {t(`numbers.confidence.${c}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <PhotoInput id="p-photo" label={t("numbers.prices.photo")} value={photo} onChange={setPhoto} />
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigator.geolocation?.getCurrentPosition((p) => setWhere({ lat: p.coords.latitude, lng: p.coords.longitude }), () => setWhere(null), { timeout: 8000 })}
              >
                {where ? t("numbers.prices.locationAdded") : t("numbers.prices.addLocation")}
              </button>
            </div>
            <ProvenanceInputs idPrefix="p" value={prov} onChange={setProv} />
            <button className="btn btn-primary" disabled={!valid}>
              {t("common.save")}
            </button>
          </form>
        </section>
      )}
      <section className="card" aria-labelledby="recent-h">
        <h2 id="recent-h">{t("numbers.prices.recent")}</h2>
        {recent.length === 0 ? (
          <p className="muted">{t("numbers.prices.none")}</p>
        ) : (
          <ul className="list" data-testid="recent-prices">
            {recent.map((p) => (
              <li key={p.id}>
                {p.photo_doc_id && <DocThumb id={p.photo_doc_id} />}
                <div className="grow">
                  <strong>{pname(p)}</strong> · {t(`numbers.markets.${p.market}`)} · {t(`numbers.levels.${p.price_level}`)}
                  <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                    {formatDate(p.observed_on, prefs)} {p.outlet_text ? `· ${p.outlet_text}` : ""} <SourceBadge type={p.source_type} /> <StaleBadge date={p.observed_on} />
                  </div>
                </div>
                <span className="num">
                  {money(p.amount_minor, p.currency, prefs)} / {p.unit}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function History() {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const products = useProducts();
  const prices = useMarketPrices().filter((p) => !p.deleted_at && p.source_type !== "ILLUSTRATIVE" && !p.is_demo);
  const items = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of prices) {
      const key = p.product_id ? `p:${p.product_id}` : `t:${(p.item_text ?? "").trim().toLowerCase()}`;
      if (!m.has(key)) m.set(key, p.product_id ? productLabel(products.find((x) => x.id === p.product_id), prefs.language) : (p.item_text ?? ""));
    }
    return [...m];
  }, [prices, products, prefs.language]);
  const [item, setItem] = useState<string>("");
  const key = item || items[0]?.[0] || "";
  const rows = prices.filter((p) => (p.product_id ? `p:${p.product_id}` : `t:${(p.item_text ?? "").trim().toLowerCase()}`) === key);
  // Series per market and currency and unit: prices in different currencies are never converted here.
  const groups = new Map<string, MarketPriceRecord[]>();
  for (const r of rows) groups.set(`${r.market}|${r.currency}|${r.unit}`, [...(groups.get(`${r.market}|${r.currency}|${r.unit}`) ?? []), r]);
  const byCurrency = new Map<string, [string, MarketPriceRecord[]][]>();
  for (const [g, rs] of groups) {
    const cur = g.split("|")[1]!;
    byCurrency.set(cur, [...(byCurrency.get(cur) ?? []), [g, rs]]);
  }

  if (items.length === 0) return <p className="muted card">{t("numbers.prices.none")}</p>;
  return (
    <section className="card stack">
      <div className="field">
        <label htmlFor="h-item">{t("numbers.prices.product")}</label>
        <select id="h-item" className="select" value={key} onChange={(e) => setItem(e.target.value)}>
          {items.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {t("numbers.prices.noConversion")}
      </p>
      {[...byCurrency].map(([cur, gs]) => (
        <div key={cur} className="stack">
          <div className="table-wrap" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t("numbers.prices.market")}</th>
                  <th scope="col">{t("numbers.prices.unit")}</th>
                  <th scope="col" className="num">
                    {t("numbers.prices.count")}
                  </th>
                  <th scope="col" className="num">
                    {t("numbers.prices.min")}
                  </th>
                  <th scope="col" className="num">
                    {t("numbers.prices.median")}
                  </th>
                  <th scope="col" className="num">
                    {t("numbers.prices.max")}
                  </th>
                  <th scope="col">{t("numbers.prices.latest")}</th>
                </tr>
              </thead>
              <tbody>
                {gs.map(([g, rs]) => {
                  const v = rs.map((r) => r.amount_minor);
                  const latest = [...rs].sort((a, b) => b.observed_on.localeCompare(a.observed_on))[0]!;
                  return (
                    <tr key={g}>
                      <td>{t(`numbers.markets.${rs[0]!.market}`)}</td>
                      <td>{rs[0]!.unit}</td>
                      <td className="num">{rs.length}</td>
                      <td className="num">{money(Math.min(...v), cur, prefs)}</td>
                      <td className="num">{money(median(v), cur, prefs)}</td>
                      <td className="num">{money(Math.max(...v), cur, prefs)}</td>
                      <td>
                        {formatDate(latest.observed_on, prefs)} <StaleBadge date={latest.observed_on} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {gs.some(([, rs]) => rs.length > 1) && (
            <LineChart
              title={t("numbers.prices.chartTitle", { currency: cur })}
              format={(n) => money(Math.round(n), cur, prefs)}
              formatX={(x) => formatDate(x, prefs)}
              series={gs.slice(0, 3).map(([g, rs], i) => {
                const daily = new Map<string, number[]>();
                for (const r of rs) daily.set(r.observed_on, [...(daily.get(r.observed_on) ?? []), r.amount_minor]);
                return { key: g, label: `${t(`numbers.markets.${rs[0]!.market}`)} (${rs[0]!.unit})`, slot: (i + 1) as 1 | 2 | 3, points: [...daily].map(([x, ys]) => ({ x, y: median(ys) })) };
              })}
            />
          )}
        </div>
      ))}
    </section>
  );
}

function Catalog() {
  const { t } = useTranslation();
  const { prefs, sync, toast, me } = useApp();
  const brands = useBrands().filter((b) => !b.deleted_at);
  const products = useProducts().filter((p) => !p.deleted_at);
  const [brandName, setBrandName] = useState("");
  const [pBrand, setPBrand] = useState("");
  const [pName, setPName] = useState("");
  const [pCat, setPCat] = useState<string>("engine_oil");
  const [pVisc, setPVisc] = useState("");
  const [pPack, setPPack] = useState("");
  const canEdit = can(me?.role, "catalog", "create");

  const addBrand = async (e: FormEvent) => {
    e.preventDefault();
    if (!brandName.trim()) return;
    await sync.save("brands", { name: brandName.trim() });
    setBrandName("");
    toast(t("numbers.catalog.brandAdded"));
  };
  const addProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    await sync.save("products", { brand_id: pBrand || null, name: pName.trim(), category: pCat as "engine_oil", viscosity: pVisc.trim() || null, pack_size: pPack.trim() || null, active: 1 });
    setPName("");
    setPVisc("");
    setPPack("");
    toast(t("numbers.catalog.productAdded"));
  };

  return (
    <>
      <section className="card stack" aria-labelledby="prod-h">
        <h2 id="prod-h">{t("numbers.catalog.products")}</h2>
        <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
          {t("numbers.catalog.noSeedProducts")}
        </p>
        {products.length > 0 && (
          <ul className="list">
            {products.map((p) => (
              <li key={p.id}>
                <span className="grow">
                  <strong>{productLabel(p, prefs.language)}</strong> <span className="muted">{brands.find((b) => b.id === p.brand_id)?.name ?? ""}</span>
                </span>
                <span className="badge badge-muted">{t(`numbers.categories.${p.category}`)}</span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form className="stack" onSubmit={addProduct}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="c-brand">{t("numbers.catalog.brand")}</label>
                <select id="c-brand" className="select" value={pBrand} onChange={(e) => setPBrand(e.target.value)}>
                  <option value="">{t("numbers.choose")}</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="c-name">{t("numbers.catalog.productName")}</label>
                <input id="c-name" className="input" value={pName} onChange={(e) => setPName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="c-cat">{t("numbers.catalog.category")}</label>
                <select id="c-cat" className="select" value={pCat} onChange={(e) => setPCat(e.target.value)}>
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`numbers.categories.${c}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="c-visc">{t("numbers.catalog.viscosity")}</label>
                <input id="c-visc" className="input" dir="ltr" value={pVisc} onChange={(e) => setPVisc(e.target.value)} placeholder="5W-30" />
              </div>
              <div className="field">
                <label htmlFor="c-pack">{t("numbers.catalog.pack")}</label>
                <input id="c-pack" className="input" value={pPack} onChange={(e) => setPPack(e.target.value)} placeholder="4 L" />
              </div>
            </div>
            <button className="btn" disabled={!pName.trim()}>
              {t("numbers.catalog.addProduct")}
            </button>
          </form>
        )}
      </section>
      <section className="card stack" aria-labelledby="brand-h">
        <h2 id="brand-h">{t("numbers.catalog.brands")}</h2>
        <ul className="list">
          {brands.map((b) => (
            <li key={b.id}>
              <span className="grow">{b.name}</span>
              {b.is_reference_competitor ? <span className="badge badge-info">{t("numbers.catalog.reference")}</span> : null}
            </li>
          ))}
        </ul>
        {canEdit && (
          <form className="row" onSubmit={addBrand}>
            <input className="input" style={{ flex: 1 }} value={brandName} onChange={(e) => setBrandName(e.target.value)} aria-label={t("numbers.catalog.brandName")} placeholder={t("numbers.catalog.brandName")} />
            <button className="btn" disabled={!brandName.trim()}>
              {t("numbers.catalog.addBrand")}
            </button>
          </form>
        )}
      </section>
    </>
  );
}
