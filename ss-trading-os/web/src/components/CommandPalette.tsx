import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { useApp } from "../state/app.js";
import { matches } from "../../../shared/text.js";
import { can } from "../../../shared/permissions.js";

interface Command {
  id: string;
  label: string;
  run: () => void;
}

/** Ctrl K / Cmd K: global search over pages and actions. Arabic aware matching. */
export function CommandPalette() {
  const { t } = useTranslation();
  const [, navigate] = useLocation();
  const { me, updatePrefs, sync, prefs } = useApp();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("sstos:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("sstos:palette", onOpen);
    };
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setQ("");
      setActive(0);
    }
    if (!open && d.open) d.close();
  }, [open]);

  const commands: Command[] = useMemo(() => {
    const go = (path: string) => () => navigate(path);
    const list: Command[] = [
      { id: "home", label: t("nav.home"), run: go("/") },
      { id: "tasks", label: t("nav.tasks"), run: go("/tasks") },
      { id: "new-task", label: t("palette.newTask"), run: go("/tasks?new=1") },
      { id: "settings", label: t("nav.settings"), run: go("/settings") },
      { id: "design", label: t("nav.design"), run: go("/design") },
      { id: "lang", label: t("palette.switchLanguage"), run: () => void updatePrefs({ language: prefs.language === "ar" ? "en" : "ar" }) },
      { id: "theme", label: t("palette.toggleTheme"), run: () => void updatePrefs({ theme: (me?.theme ?? "dark") === "dark" ? "light" : "dark" }) },
      { id: "sync", label: t("palette.syncNow"), run: () => void sync.sync() },
    ];
    if (can(me?.role, "health", "read")) list.splice(4, 0, { id: "health", label: t("nav.health"), run: go("/health") });
    return list;
  }, [t, navigate, updatePrefs, prefs.language, me, sync]);

  const results = commands.filter((c) => matches(c.label, q));

  const choose = (c: Command | undefined) => {
    if (!c) return;
    setOpen(false);
    c.run();
  };

  return (
    <dialog ref={ref} aria-label={t("palette.label")} onClose={() => setOpen(false)} onClick={(e) => e.target === ref.current && setOpen(false)}>
      <input
        className="input"
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={results[active] ? `cmd-${results[active]!.id}` : undefined}
        placeholder={t("palette.placeholder")}
        aria-label={t("palette.placeholder")}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(results[active]);
          }
        }}
      />
      <ul className="list palette-list" id="palette-list" role="listbox">
        {results.length === 0 && <li className="muted">{t("palette.noResults")}</li>}
        {results.map((c, i) => (
          <li key={c.id} role="presentation" style={{ border: 0, minHeight: 0, padding: 0 }}>
            <button id={`cmd-${c.id}`} role="option" aria-selected={i === active} onClick={() => choose(c)} onMouseEnter={() => setActive(i)}>
              {c.label}
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
