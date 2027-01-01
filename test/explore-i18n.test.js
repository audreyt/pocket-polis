// not Bend: Vitest DOM/fetch integration fixture for the browser entry module.
import { afterEach, expect, it, vi } from "vitest";

// Exercise the real card builder, language selection and API adapter without a browser dependency.
function element(tag) {
  return {
    tag, children: [], isConnected: true,
    classList: { toggle() {} },
    addEventListener() {},
    setAttribute(key, value) { this[key] = value; },
    append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("translates directory titles and descriptions, preserving source text on fallback or failure", async () => {
  const list = element("div");
  vi.stubGlobal("localStorage", undefined);
  vi.stubGlobal("location", { search: "?lang=zh-TW", pathname: "/explore" });
  vi.stubGlobal("document", {
    documentElement: {}, querySelectorAll: () => [], createElement: element,
    getElementById: (id) => id === "directory-list" ? list : element("div"),
  });
  const conversations = ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"].map((id) => ({
    id, title: "Topic", description: "Details", status: "open", createdAt: 1,
  }));
  const fetch = vi.fn(async (url) => {
    if (url.startsWith("/api/conversations?")) return Response.json({ conversations });
    if (url.includes("aaaaaaaaaa")) return Response.json({ translated: true, lang: "zh-TW", title: "議題", description: "說明" });
    if (url.includes("bbbbbbbbbb")) return Response.json({ translated: false, title: "ignored", description: "ignored" });
    return Response.json({}, { status: 429 });
  });
  vi.stubGlobal("fetch", fetch);
  await import("../public/js/explore.js");
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
  expect(fetch.mock.calls.slice(1).map(([url]) => url).sort()).toEqual(
    conversations.map(({ id }) => `/api/conversations/${id}/meta/translate?lang=zh-TW`),
  );
  await vi.waitFor(() => expect(list.children.map(({ children: [header, body] }) => [
    header.children[0].children[0].textContent, body.textContent,
  ])).toEqual([["議題", "說明"], ["Topic", "Details"], ["Topic", "Details"]]));
});
