import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useSearch } from "wouter";
import { useApp, useLive } from "../state/app.js";
import { formatDate } from "../lib/format.js";
import { Icon } from "../components/Icon.js";
import type { TaskRecord } from "../../../shared/sync.js";
import type { OutboxRow } from "../lib/db.js";

type Filter = "open" | "done" | "all";

export function TasksPage() {
  const { t } = useTranslation();
  const { localDb, sync, prefs, toast } = useApp();
  const search = useSearch();
  const [filter, setFilter] = useState<Filter>("open");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState<TaskRecord["priority"]>("normal");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (new URLSearchParams(search).get("new") === "1") inputRef.current?.focus();
  }, [search]);

  const tasks = useLive(() => localDb.tasks.toArray(), [], [] as TaskRecord[]);
  const pendingIds = useLive(async () => new Set((await localDb.outbox.toArray()).map((o: OutboxRow) => o.id)), [], new Set<string>());

  const visible = tasks
    .filter((x) => (filter === "all" ? x.status !== "cancelled" : x.status === filter))
    .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || b.created_at.localeCompare(a.created_at));

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const draft = { title: title.trim(), due_date: due || null, priority };
    // Clear first: anything typed while the save is in progress belongs to the next task and must not be wiped.
    setTitle("");
    setDue("");
    setPriority("normal");
    inputRef.current?.focus();
    await sync.saveTask(draft);
  };

  const toggle = (task: TaskRecord) => void sync.saveTask({ ...task, status: task.status === "done" ? "open" : "done" }, task.id);

  const remove = async (task: TaskRecord) => {
    await sync.deleteTask(task.id);
    toast(t("tasks.deleted"), { label: t("tasks.undo"), run: () => void sync.saveTask({ title: task.title, notes: task.notes, due_date: task.due_date, priority: task.priority, status: task.status }) });
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("tasks.title")}</h1>
        <div className="segmented" role="group" aria-label={t("tasks.title")}>
          {(["open", "done", "all"] as Filter[]).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {t(f === "open" ? "tasks.filterOpen" : f === "done" ? "tasks.filterDone" : "tasks.filterAll")}
            </button>
          ))}
        </div>
      </div>

      <form className="card stack" onSubmit={add} aria-label={t("tasks.new")}>
        <div className="field">
          <label htmlFor="task-title">{t("tasks.titleLabel")}</label>
          <input id="task-title" ref={inputRef} className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("tasks.titlePlaceholder")} maxLength={500} />
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 150 }}>
            <label htmlFor="task-due">{t("tasks.due")}</label>
            <input id="task-due" className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1, minWidth: 150 }}>
            <label htmlFor="task-priority">{t("tasks.priority")}</label>
            <select id="task-priority" className="select" value={priority} onChange={(e) => setPriority(e.target.value as TaskRecord["priority"])}>
              <option value="low">{t("tasks.priorities.low")}</option>
              <option value="normal">{t("tasks.priorities.normal")}</option>
              <option value="high">{t("tasks.priorities.high")}</option>
            </select>
          </div>
        </div>
        <button className="btn btn-primary" disabled={!title.trim()}>
          <Icon name="plus" /> {t("common.add")}
        </button>
      </form>

      <section className="card">
        {visible.length === 0 ? (
          <p className="empty">{t("tasks.empty")}</p>
        ) : (
          <ul className="list" data-testid="task-list">
            {visible.map((task) => (
              <li key={task.id} className={task.status === "done" ? "task-done" : undefined}>
                <button type="button" className="check" aria-pressed={task.status === "done"} aria-label={task.status === "done" ? t("tasks.reopen") : t("tasks.markDone")} onClick={() => toggle(task)}>
                  <Icon name={task.status === "done" ? "check" : "circle"} />
                </button>
                <div className="grow">
                  <div className="task-title">{task.title}</div>
                  <div className="row" style={{ gap: "var(--sp-2)", marginTop: 2 }}>
                    {task.due_date && <span className="badge badge-muted">{formatDate(task.due_date, prefs)}</span>}
                    {task.priority === "high" && <span className="badge badge-warn">{t("tasks.priorities.high")}</span>}
                    {pendingIds.has(task.id) && <span className="badge badge-info">{t("tasks.notSynced")}</span>}
                  </div>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`${t("common.delete")}: ${task.title}`} onClick={() => void remove(task)}>
                  <Icon name="trash" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
