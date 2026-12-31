import { afterEach, describe, expect, it, vi } from "vitest";
import { quickAddUrls } from "../src/actions";
import { state } from "../src/store";
import { indexFiles } from "../src/file-text";
import { makeBookmark } from "../src/model";
import { findUrl } from "../src/urls";
import { reminderNumber } from "../src/reminders";

describe("links shared from other apps", () => {
  it("finds the address in the text around it", () => {
    expect(findUrl("https://example.com/a?b=c#d")).toBe("https://example.com/a?b=c#d");
    expect(findUrl("Look at this: https://example.com/page. Nice!")).toBe("https://example.com/page");
    expect(findUrl("Title\nhttps://example.com/x\n\nSent from my phone")).toBe("https://example.com/x");
    expect(findUrl("“https://example.com/q”")).toBe("https://example.com/q");
  });
  it("keeps brackets that belong to the address", () => {
    expect(findUrl("https://en.wikipedia.org/wiki/Leaf_(disambiguation)")).toBe("https://en.wikipedia.org/wiki/Leaf_(disambiguation)");
    expect(findUrl("(see https://example.com/a)")).toBe("https://example.com/a");
  });
  it("takes nothing but web links", () => {
    expect(findUrl("no link here")).toBeNull();
    expect(findUrl("javascript:alert(1) file:///etc/passwd")).toBeNull();
  });
});

describe("reminders handed to Android", () => {
  it("have stable numbers that change with the time", () => {
    const a = reminderNumber("abc@1000");
    expect(reminderNumber("abc@1000")).toBe(a);
    expect(reminderNumber("abc@1001")).not.toBe(a);
    for (const key of ["", "zzzzzzzzzzzzzzzz@99999999", "é@1"]) {
      const n = reminderNumber(key);
      expect(Number.isInteger(n) && n >= 0 && n <= 0x7fffffff).toBe(true);
    }
  });
});

describe("links added in the app", () => {
  const saved: string[] = [];
  const fake = async (command: string): Promise<unknown> => {
    if (command === "fetch_page") {
      return { status: 200, finalUrl: "https://example.com/", contentType: "text/html", body: `<title>A</title><article><p>${"Plenty of readable words here. ".repeat(20)}</p></article>` };
    }
    if (command === "save_page") saved.push(command);
    return command === "fetch_images" ? {} : null;
  };
  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    state.settings.autoArchive = true;
    saved.length = 0;
  });
  it("get a saved copy when the setting is on", async () => {
    (window as any).__TAURI_INTERNALS__ = { invoke: fake };
    quickAddUrls(["https://example.com/"], null);
    await vi.waitFor(() => expect(saved).toHaveLength(1));
  });
  it("get none when it is off", async () => {
    (window as any).__TAURI_INTERNALS__ = { invoke: fake };
    state.settings.autoArchive = false;
    quickAddUrls(["https://example.com/"], null);
    await new Promise((r) => setTimeout(r, 200));
    expect(saved).toHaveLength(0);
  });
});

describe("a file this device can't read", () => {
  it("is not shared as having no text, and not tried again", async () => {
    const calls: string[] = [];
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        calls.push(command);
        if (command === "missing_pages") return ["f1"];
        if (command === "read_file") return new TextEncoder().encode("not a zip").buffer;
        return null;
      },
    };
    state.lib.forest = [{ ...makeBookmark("Broken", "file:///broken.docx"), id: "f1", file: "broken.docx" }];
    await indexFiles();
    await indexFiles();
    expect(calls.filter((c) => c === "read_file")).toHaveLength(1);
    expect(calls).not.toContain("save_page");
    delete (window as any).__TAURI_INTERNALS__;
    localStorage.removeItem("leaflet.unreadableFiles");
  });
});
