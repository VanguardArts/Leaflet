// Leaflet — reminders. They appear while the app is running; anything that
// came due while it was closed is shown on the next start.

import { cancel, isPermissionGranted, pending, requestPermission, Schedule, sendNotification } from "@tauri-apps/plugin-notification";
import { isAndroid, isTauri, native } from "./backend";
import { allBookmarks, nowSeconds, type Node } from "./model";
import { state, subscribe, updateNode } from "./store";
import { h, openModal, toast } from "./ui";
import { locale, tr } from "./i18n";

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

/** A stable notification number for one reminder at one time. */
export function reminderNumber(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0;
  return hash & 0x7fffffff;
}

/** Hand coming reminders to Android, which shows them with Leaflet closed. */
async function scheduleReminders(): Promise<void> {
  const now = nowSeconds();
  const wanted = new Map<number, Node>();
  for (const { node } of allBookmarks(state.lib.forest)) {
    if (node.remindAt && node.remindAt > now) wanted.set(reminderNumber(`${node.id}@${node.remindAt}`), node);
  }
  const waiting = new Set((await pending()).map((n) => n.id));
  const gone = [...waiting].filter((id) => !wanted.has(id));
  if (gone.length) await cancel(gone);
  const fresh = [...wanted].filter(([id]) => !waiting.has(id));
  if (!fresh.length) return;
  if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return;
  // `sendNotification` would not store them: they would be lost when the phone
  // restarts, and `pending` would not list them. `batch` stores `sourceJson`.
  const notifications = fresh.map(([id, node]) => {
    const one = {
      id,
      title: tr("Leaflet reminder"),
      body: node.title,
      inboxLines: [node.title], // without it Android shows an empty list in place of the text
      icon: "ic_notification",
      iconColor: "#3c9c1f",
      schedule: Schedule.at(new Date(node.remindAt! * 1000), false, true),
    };
    return { ...one, sourceJson: JSON.stringify(one) };
  });
  await native("plugin:notification|batch", { notifications });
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
    const text = one ? due[0].title : tr("{0} bookmarks to come back to", due.length);
    toast(`⏰ ${text}`, { label: tr("Show"), run: () => show(one ? { id: due[0].id } : "reminders") }, isAndroid() ? 10_000 : 60_000);
    if (!isAndroid()) void systemNotification(tr("Leaflet reminder"), text);
  };
  window.setTimeout(tick, 3000);
  window.setInterval(tick, 30_000);
  if (isAndroid()) {
    let timer: number | undefined;
    let last = "";
    const plan = () => {
      const key = allBookmarks(state.lib.forest).flatMap(({ node }) => (node.remindAt ? [`${node.id}@${node.remindAt}`] : [])).join();
      if (key === last) return;
      last = key;
      scheduleReminders().catch(() => (last = ""));
    };
    subscribe(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(plan, 1000);
    });
    plan();
  }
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
    { label: tr("Tomorrow morning"), at: at(1, 9) },
    { label: tr("Next Monday"), at: at(toMonday, 9) },
    { label: tr("In a month"), at: at(30, 9) },
  ];
  if (now.getHours() < 18) presets.unshift({ label: tr("This evening"), at: at(0, 19) });
  return presets;
}

export function reminderDialog(ids: string[]): void {
  const m = openModal(tr("Remind me"));
  const set = (at: number | undefined) => {
    for (const id of ids) updateNode(id, { remindAt: at }, at ? tr("Set reminder") : tr("Remove reminder"));
    m.close();
    toast(at ? tr("Reminder set for {0}", new Date(at * 1000).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" })) : tr("Reminder removed"));
  };
  const input = h("input", { type: "datetime-local", min: toLocalInput(nowSeconds()), value: toLocalInput(reminderPresets()[0].at) });
  m.body.append(
    h("div.preset-row", {}, ...reminderPresets().map((p) => h("button.btn.secondary", { type: "button", textContent: p.label, onclick: () => set(p.at) }))),
    h("label.field", {}, h("span.field-label", { textContent: tr("Or pick a time") }), input),
    h("p.muted.small", { textContent: isAndroid() ? tr("Your phone notifies you, even when Leaflet is closed.") : tr("Leaflet shows reminders while it is running. Missed ones appear the next time you open it.") }),
  );
  m.footer.append(
    h("button.btn.danger", { type: "button", textContent: tr("Remove reminder"), onclick: () => set(undefined) }),
    h("button.btn.primary", {
      type: "button",
      textContent: tr("Set reminder"),
      onclick: () => {
        const t = new Date(input.value).getTime();
        if (Number.isFinite(t)) set(Math.floor(t / 1000));
      },
    }),
  );
}
