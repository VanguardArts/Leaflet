// Leaflet — reminders. They appear while the app is running; anything that
// came due while it was closed is shown on the next start.

import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { isTauri } from "./backend";
import { allBookmarks, nowSeconds, type Node } from "./model";
import { state, updateNode } from "./store";
import { h, openModal, toast } from "./ui";

const SHOWN_KEY = "leaflet.remindersShown";

export function dueReminders(nodes: Node[], shown: Set<string>, now: number): Node[] {
  return nodes.filter((n) => n.remindAt && n.remindAt <= now && !shown.has(`${n.id}@${n.remindAt}`));
}

function readShown(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

async function systemNotification(title: string, body: string): Promise<void> {
  if (!isTauri()) return;
  try {
    if ((await isPermissionGranted()) || (await requestPermission()) === "granted") sendNotification({ title, body });
  } catch {
    /* the in-app message is enough */
  }
}

export function initReminders(show: (view: "reminders" | { id: string }) => void): void {
  const tick = () => {
    const all = allBookmarks(state.lib.forest).map((i) => i.node);
    const shown = readShown();
    const due = dueReminders(all, shown, nowSeconds());
    if (!due.length) return;
    for (const n of due) shown.add(`${n.id}@${n.remindAt}`);
    const current = new Set(all.filter((n) => n.remindAt).map((n) => `${n.id}@${n.remindAt}`));
    localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown].filter((k) => current.has(k))));
    const one = due.length === 1;
    const text = one ? due[0].title : `${due.length} bookmarks to come back to`;
    toast(`⏰ ${text}`, { label: "Show", run: () => show(one ? { id: due[0].id } : "reminders") }, 60_000);
    void systemNotification("Leaflet reminder", text);
  };
  window.setTimeout(tick, 3000);
  window.setInterval(tick, 30_000);
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(secs: number): string {
  const d = new Date(secs * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function reminderPresets(now = new Date()): { label: string; at: number }[] {
  const at = (days: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return Math.floor(d.getTime() / 1000);
  };
  const toMonday = ((8 - now.getDay()) % 7 || 7) as number;
  const presets = [
    { label: "Tomorrow morning", at: at(1, 9) },
    { label: "Next Monday", at: at(toMonday, 9) },
    { label: "In a month", at: at(30, 9) },
  ];
  if (now.getHours() < 18) presets.unshift({ label: "This evening", at: at(0, 19) });
  return presets;
}

export function reminderDialog(ids: string[]): void {
  const m = openModal("Remind me");
  const set = (at: number | undefined) => {
    for (const id of ids) updateNode(id, { remindAt: at }, at ? "Set reminder" : "Remove reminder");
    m.close();
    toast(at ? `Reminder set for ${new Date(at * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Reminder removed");
  };
  const input = h("input", { type: "datetime-local", min: toLocalInput(nowSeconds()), value: toLocalInput(reminderPresets()[0].at) });
  m.body.append(
    h("div.preset-row", {}, ...reminderPresets().map((p) => h("button.btn.secondary", { type: "button", textContent: p.label, onclick: () => set(p.at) }))),
    h("label.field", {}, h("span.field-label", { textContent: "Or pick a time" }), input),
    h("p.muted.small", { textContent: "Leaflet shows reminders while it is running. Missed ones appear the next time you open it." }),
  );
  m.footer.append(
    h("button.btn.danger", { type: "button", textContent: "Remove reminder", onclick: () => set(undefined) }),
    h("button.btn.primary", {
      type: "button",
      textContent: "Set reminder",
      onclick: () => {
        const t = new Date(input.value).getTime();
        if (Number.isFinite(t)) set(Math.floor(t / 1000));
      },
    }),
  );
}
