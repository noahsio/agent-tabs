import type { BackgroundGroup, BackgroundItem } from "../src/chat/model";
import type { StateMessage } from "../src/panel/protocol";
import { button, el, type Post } from "./dom";
import type { PopoverContent } from "./popover";

const TITLES: Record<string, string> = {
  "senpi-task": "Субагенты",
  "senpi-codemode": "Ячейки кода",
  "terminal-monitors": "Наблюдатели",
  "terminal-background-sessions": "Фоновые команды",
};
/** What a row can do, by its source: stop it here (OmO has a request for it), or ask the agent to stop it. */
const STOPPABLE = new Set(["senpi-task", "senpi-codemode"]);
const TERMINAL = new Set(["terminal-monitors", "terminal-background-sessions"]);
const SHELLS = "terminal-background-sessions";
const MONITORS = "terminal-monitors";
/** A stop that changed nothing in this long shows its buttons again. */
const PENDING_MS = 20_000;

/** «меньше минуты», «5 мин», «2 ч 13 мин» since `startedAt`. */
export function runningFor(startedAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - startedAt) / 60_000);
  if (minutes < 1) return "меньше минуты";
  if (minutes < 60) return `${minutes} мин`;
  return minutes % 60 === 0 ? `${minutes / 60} ч` : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}

/**
 * «Фоновые задачи»: what works in the session's background, opened from the composer's «Ход завершён · фоновых задач»
 * line. Each source is a group (subagents, eval cells, monitors, background shells); a row stops its item, or asks the
 * agent to; «Остановить всё» stops everything after the host's confirmation.
 */
export class BackgroundPopover implements PopoverContent {
  readonly element: HTMLElement;
  private groups: BackgroundGroup[] = [];
  /** Items a stop was sent for, until they leave the list (or PENDING_MS pass): their buttons wait. */
  private readonly pending = new Map<string, number>();
  private renderedKey = "";

  constructor(private readonly post: Post) {
    this.element = el("div", { class: "pop pop-background", "data-popover": "background", role: "dialog", "aria-label": "Фоновые задачи" });
    this.render();
  }

  update(message: StateMessage): void {
    this.groups = message.state.background?.groups ?? [];
    const present = new Set(this.groups.flatMap((group) => group.items.map((item) => key(group.source, item.id))));
    for (const id of this.pending.keys()) if (!present.has(id)) this.pending.delete(id);
    const next = JSON.stringify(this.groups);
    if (next !== this.renderedKey) this.render();
  }

  opened(): void {
    this.render(); // the elapsed times are as of now
  }

  private render(now: number = Date.now()): void {
    this.renderedKey = JSON.stringify(this.groups);
    for (const [id, at] of this.pending) if (now - at > PENDING_MS) this.pending.delete(id);
    const total = this.groups.reduce((sum, group) => sum + group.count, 0);
    const body = this.groups.length === 0
      ? [el("p", { class: "bg-empty" }, "Фоновых задач нет")]
      : this.groups.map((group) => this.group(group, now));
    this.element.replaceChildren(
      el("div", { class: "bg-head" }, el("h2", {}, "Фоновые задачи"), el("span", { class: "bg-count" }, total > 0 ? String(total) : "")),
      ...body,
      ...(this.groups.length > 0
        ? [el("div", { class: "bg-foot" }, button("Остановить всё", { class: "secondary", "data-role": "background-stop-all" }, () => this.post({ type: "stop" })))]
        : []),
    );
  }

  private group(group: BackgroundGroup, now: number): HTMLElement {
    const unnamed = Math.max(0, group.count - group.items.length);
    return el(
      "section",
      { class: "bg-group", "data-source": group.source },
      el("h3", {}, `${TITLES[group.source] ?? group.source} · ${group.count}`),
      ...group.items.map((item) => this.row(group.source, item, now)),
      ...(unnamed > 0 ? [el("p", { class: "bg-more" }, `и ещё ${unnamed} без названия`)] : []),
      ...(group.source === SHELLS
        ? [button("Остановить все команды", { class: "link", "data-role": "background-stop-shells" }, () => this.post({ type: "backgroundStop", source: SHELLS, id: "*" }))]
        : []),
      ...(group.source === MONITORS
        ? [button("Попросить агента остановить все", { class: "link", "data-role": "background-ask-all" }, () => this.post({ type: "backgroundAsk", source: MONITORS, id: "*" }))]
        : []),
    );
  }

  private row(source: string, item: BackgroundItem, now: number): HTMLElement {
    const id = key(source, item.id);
    const waiting = this.pending.has(id);
    const actions: HTMLElement[] = [];
    if (waiting) actions.push(el("span", { class: "bg-pending" }, "Останавливаю…"));
    else {
      if (STOPPABLE.has(source)) {
        actions.push(button("Остановить", { class: "secondary", "data-role": "background-stop" }, () => {
          this.pending.set(id, Date.now());
          this.post({ type: "backgroundStop", source, id: item.id });
          this.render();
        }));
      }
      if (TERMINAL.has(source)) {
        actions.push(button("Попросить агента", { class: "link", "data-role": "background-ask" }, () => {
          this.pending.set(id, Date.now());
          this.post({ type: "backgroundAsk", source, id: item.id, ...(item.label !== undefined ? { label: item.label } : {}) });
          this.render();
        }));
      }
    }
    const meta = [item.id, item.startedAt !== undefined ? `идёт ${runningFor(item.startedAt, now)}` : undefined].filter((part) => part !== undefined).join(" · ");
    return el(
      "div",
      { class: "bg-row", "data-item": item.id },
      el("div", { class: "bg-main" }, el("span", { class: "bg-label" }, item.label ?? item.id), el("span", { class: "bg-meta" }, meta)),
      el("div", { class: "bg-actions" }, ...actions),
    );
  }
}

function key(source: string, id: string): string {
  return `${source}\u0000${id}`;
}
