import { afterEach, describe, expect, it, vi } from "vitest";
import { getPid } from "../public/js/common.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

class FakeClassList {
  private set = new Set<string>();
  add(...names: string[]) {
    for (const n of names) this.set.add(n);
  }
  remove(...names: string[]) {
    for (const n of names) this.set.delete(n);
  }
  toggle(name: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(name)) {
        this.set.delete(name);
        return false;
      }
      this.set.add(name);
      return true;
    }
    if (force) this.set.add(name);
    else this.set.delete(name);
    return force;
  }
  contains(name: string) {
    return this.set.has(name);
  }
}

class FakeElement {
  tagName: string;
  id = "";
  className = "";
  textContent = "";
  value = "";
  href = "";
  disabled = false;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  classList = new FakeClassList();
  listeners = new Map<string, Array<{ fn: (e: any) => void; once: boolean }>>();

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  append(...nodes: Array<FakeElement | string>) {
    for (const n of nodes) {
      if (n instanceof FakeElement) {
        n.parent = this;
        this.children.push(n);
      }
    }
  }
  replaceChildren(...nodes: Array<FakeElement | string>) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  addEventListener(type: string, fn: (e: any) => void, opts?: { once?: boolean }) {
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, once: Boolean(opts?.once) });
    this.listeners.set(type, list);
  }
  dispatch(type: string, event: any = {}) {
    const list = [...(this.listeners.get(type) ?? [])];
    for (const entry of list) {
      if (entry.once) {
        const cur = this.listeners.get(type) ?? [];
        this.listeners.set(
          type,
          cur.filter((x) => x !== entry),
        );
      }
      entry.fn(event);
    }
  }
  closest(selector: string) {
    if (selector === "button[data-vote]" && this.tagName === "BUTTON" && "vote" in this.dataset) {
      return this;
    }
    return null;
  }
  querySelectorAll() {
    return [];
  }
}

function flushMicrotasks(rounds = 8) {
  let p = Promise.resolve();
  for (let i = 0; i < rounds; i++) {
    p = p.then(() => new Promise((r) => setTimeout(r, 0)));
  }
  return p;
}

describe("in-app browser & Turnstile resilience", () => {
  const origDescriptors = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
    location: Object.getOwnPropertyDescriptor(globalThis, "location"),
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    sessionStorage: Object.getOwnPropertyDescriptor(globalThis, "sessionStorage"),
    fetch: Object.getOwnPropertyDescriptor(globalThis, "fetch"),
    crypto: Object.getOwnPropertyDescriptor(globalThis, "crypto"),
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    for (const [key, desc] of Object.entries(origDescriptors)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete (globalThis as any)[key];
    }
  });

  it("getPid recovers cleanly when localStorage throws SecurityError, stores corrupted values, or lacks crypto.randomUUID", () => {
    const throwingStorage = {
      getItem: () => {
        throw new DOMException("Blocked in in-app browser", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Blocked in in-app browser", "SecurityError");
      },
    };
    Object.defineProperty(globalThis, "window", { value: {}, configurable: true, writable: true });
    Object.defineProperty(globalThis, "localStorage", { value: throwingStorage, configurable: true, writable: true });

    const pid1 = getPid("mmjan4nhog");
    const pid2 = getPid("mmjan4nhog");
    expect(pid1).toMatch(UUID_RE);
    expect(pid2).toBe(pid1);

    // Corrupted stored value should be replaced with a valid UUID
    const mem = new Map<string, string>([["polis-serverless:pid:mmjan4nhog", "not-a-uuid"]]);
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => mem.set(k, v),
      },
      configurable: true,
      writable: true,
    });
    const repaired = getPid("mmjan4nhog");
    expect(repaired).toMatch(UUID_RE);
    expect(mem.get("polis-serverless:pid:mmjan4nhog")).toBe(repaired);

    // Older WebView without crypto.randomUUID falls back to crypto.getRandomValues UUID v4
    const origCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", {
      value: { getRandomValues: (arr: Uint8Array) => origCrypto.getRandomValues(arr) },
      configurable: true,
      writable: true,
    });
    mem.clear();
    const fallbackUuid = getPid("mmjan4nhog");
    expect(fallbackUuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("participate.js survives Storage SecurityError, removes failed Turnstile script for clean retry, and handles expired/timeout reset failures without hanging", async () => {
    const elementsById = new Map<string, FakeElement>();
    const ids = [
      "conv-title",
      "conv-description",
      "alt-banner",
      "alt-link",
      "open-data-banner",
      "admission-section",
      "admission-message",
      "turnstile-container",
      "clear-local-votes",
      "clear-local-votes-status",
      "load-error",
      "vote-section",
      "done-section",
      "submit-section",
      "statement-text",
      "translation-bar",
      "translated-from",
      "toggle-original",
      "progress-fill",
      "progress-text",
      "sync-status",
      "submissions-paused-note",
      "submit-message",
      "submit-statement",
      "live-map-section",
      "live-map-container",
      "live-map-legend",
      "live-map-inspector",
      "live-you-status",
      "live-map-downsampled-note",
      "closed-note",
      "report-link",
      "footer-report",
      "live-map-report-link",
      "lang-switch",
      "check-again",
      "new-statement",
    ];
    for (const id of ids) {
      const el = new FakeElement(id === "submit-statement" ? "button" : "div");
      el.id = id;
      elementsById.set(id, el);
    }

    const head = new FakeElement("head");
    const voteButtons = new FakeElement("div");
    const docListeners = new Map<string, Array<(e: any) => void>>();
    const winListeners = new Map<string, Array<(e: any) => void>>();
    const winObj: any = {
      addEventListener: (type: string, fn: (e: any) => void) => {
        const list = winListeners.get(type) ?? [];
        list.push(fn);
        winListeners.set(type, list);
      },
      matchMedia: () => ({ addEventListener: () => {} }),
    };

    const docObj: any = {
      title: "",
      hidden: false,
      head,
      documentElement: { lang: "en", dir: "ltr" },
      getElementById: (id: string) => elementsById.get(id) ?? null,
      createElement: (tag: string) => new FakeElement(tag),
      querySelector: (selector: string) => {
        if (selector === ".vote-buttons") return voteButtons;
        const m = selector.match(/^script\[src="(.+)"\]$/);
        if (m) {
          return head.children.find((c) => c.tagName === "SCRIPT" && c.attrs.src === m[1]) ?? null;
        }
        return null;
      },
      querySelectorAll: () => [],
      addEventListener: (type: string, fn: (e: any) => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
    };

    const throwingStorage = {
      getItem: () => {
        throw new DOMException("Storage disabled in WebView", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Storage disabled in WebView", "SecurityError");
      },
      removeItem: () => {
        throw new DOMException("Storage disabled in WebView", "SecurityError");
      },
    };

    const postedVotes: Array<{ body: any; admission: string | null }> = [];
    const fetchMock = vi.fn().mockImplementation(async (path: string, opts: any = {}) => {
      if (path.startsWith("/api/conversations/mmjan4nhog?lang=")) {
        return new Response(
          JSON.stringify({
            id: "mmjan4nhog",
            title: "Webinar Poll",
            description: "Desc",
            originalLang: "en",
            status: "open",
            allowSubmissions: false,
            openData: true,
            turnstileSiteKey: "0x4AAAAAAGnsb4ftY8ZqZmb5",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (path.startsWith("/api/conversations/mmjan4nhog/statements-public")) {
        return new Response(
          JSON.stringify({
            statements: [
              { sid: 1, text: "Statement 1", originalText: "Statement 1", originalLang: "en", translated: false, voteCount: 5 },
              { sid: 2, text: "Statement 2", originalText: "Statement 2", originalLang: "en", translated: false, voteCount: 5 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (path === "/api/conversations/mmjan4nhog/results") {
        return new Response(JSON.stringify({ result: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (path.startsWith("/api/conversations/mmjan4nhog/synthesis")) {
        return new Response(JSON.stringify({ status: "insufficient" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (path === "/api/conversations/mmjan4nhog/admit") {
        const body = JSON.parse(opts.body);
        expect(body.turnstileToken).toBe("ts-fresh-token");
        return new Response(
          JSON.stringify({
            pid: body.pid,
            admissionToken: "v1.mmjan4nhog.tok",
            expiresAt: Date.now() + 3600_000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (path === "/api/conversations/mmjan4nhog/votes") {
        postedVotes.push({
          body: JSON.parse(opts.body),
          admission: opts.headers?.["X-Polis-Admission"] ?? null,
        });
        return new Response(JSON.stringify({ ok: true, sharded: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    Object.defineProperty(globalThis, "window", { value: winObj, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", { value: docObj, configurable: true, writable: true });
    Object.defineProperty(globalThis, "location", {
      value: { pathname: "/c/mmjan4nhog", search: "?lang=en", origin: "https://polis.tw", href: "https://polis.tw/c/mmjan4nhog?lang=en" },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"] }, configurable: true, writable: true });
    Object.defineProperty(globalThis, "localStorage", { value: throwingStorage, configurable: true, writable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: throwingStorage, configurable: true, writable: true });
    Object.defineProperty(globalThis, "fetch", { value: fetchMock, configurable: true, writable: true });

    // Import real participate.js (runs IIFE with throwing localStorage/sessionStorage)
    await import("../public/js/participate.js");
    await flushMicrotasks();

    // Step 1: Initial Turnstile script injection fails with network error -> dead <script> MUST be removed!
    expect(head.children).toHaveLength(1);
    const firstScript = head.children[0]!;
    firstScript.dispatch("error");
    await flushMicrotasks();
    expect(head.children).toHaveLength(0);

    // Step 2: User clicks Agree -> flushes vote queue -> injects a FRESH Turnstile script!
    const voteBtn = new FakeElement("button");
    voteBtn.dataset.vote = "1";
    voteButtons.dispatch("click", { target: voteBtn });
    await flushMicrotasks();
    expect(head.children).toHaveLength(1);
    const secondScript = head.children[0]!;
    expect(secondScript).not.toBe(firstScript);

    // Script loads and exposes window.turnstile
    const renderCallbacks: Array<any> = [];
    let widgetSeq = 0;
    let shouldResetThrow = true;
    const resetCalls: Array<string> = [];
    const removeCalls: Array<string> = [];
    winObj.turnstile = {
      render: (_container: any, opts: any) => {
        const wid = `wid-${++widgetSeq}`;
        renderCallbacks.push(opts);
        return wid;
      },
      reset: (wid: string) => {
        resetCalls.push(wid);
        if (shouldResetThrow) throw new Error("webview iframe destroyed");
      },
      remove: (wid: string) => {
        removeCalls.push(wid);
      },
    };
    secondScript.dispatch("load");
    await flushMicrotasks();
    expect(renderCallbacks).toHaveLength(1);

    // Step 3: Widget times out and turnstile.reset() throws -> MUST reject cleanly (no hang!)
    renderCallbacks[0]["timeout-callback"]();
    await flushMicrotasks();
    expect(resetCalls).toEqual(["wid-1"]);
    expect(postedVotes).toHaveLength(0);

    // Step 4: App returns to foreground (visibilitychange) -> retries cleanly, renders fresh widget,
    // handles expired-callback via turnstile.reset(), then resolves callback and syncs vote!
    shouldResetThrow = false;
    for (const fn of docListeners.get("visibilitychange") ?? []) fn({});
    await flushMicrotasks();
    expect(removeCalls).toEqual(["wid-1"]);
    expect(renderCallbacks).toHaveLength(2);

    // Expired callback resets widget cleanly without rejecting
    renderCallbacks[1]["expired-callback"]();
    expect(resetCalls).toEqual(["wid-1", "wid-2"]);
    // User completes refreshed challenge -> callback fires -> POST /admit -> POST /votes succeeds!
    renderCallbacks[1].callback("ts-fresh-token");
    await flushMicrotasks();

    expect(postedVotes).toHaveLength(1);
    expect(postedVotes[0]!.admission).toBe("v1.mmjan4nhog.tok");
    expect(postedVotes[0]!.body.value).toBe(1);
  });
});
