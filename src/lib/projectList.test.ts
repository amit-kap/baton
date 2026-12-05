import { describe, expect, it } from "vitest";
import type { Mode, Project, ProjectState } from "./api";
import { GROUPS, arrange, groupOf, matches } from "./projectList";
import type { ProjectStats } from "./useProjectStats";

const p = (name: string, o: Partial<Project> = {}): Project => ({
  name,
  folder: name.toLowerCase(),
  path: `/${name}`,
  kind: null,
  phase: null,
  version: null,
  next: null,
  open: null,
  updated: null,
  pushed: null,
  branch: "main",
  backlogChanged: null,
  added: false,
  ...o,
});
const st = (mode: Mode, o: Partial<ProjectState> = {}): ProjectState => ({
  path: "",
  mode,
  current: null,
  running: [],
  maxItems: 1,
  blockedItem: null,
  message: null,
  resumeOffer: false,
  waitUntil: null,
  ...o,
});
const stat = (o: Partial<ProjectStats> = {}): ProjectStats => ({ inbox: 0, open: 0, wip: 0, needs: 0, ...o });
const ALL = [...GROUPS];
const names = (r: ReturnType<typeof arrange>) => r.flatMap((g) => g.projects.map((x) => x.name));

describe("groupOf", () => {
  const a = p("a");
  it.each(["running", "pausing", "waitingLimit", "waitingSlot"] as Mode[])("%s is running", (m) =>
    expect(groupOf(a, st(m), stat({ needs: 2 }))).toBe("running"));
  it("blocked needs you", () => expect(groupOf(a, st("blocked"), stat())).toBe("needs"));
  it("resume offer needs you", () => expect(groupOf(a, st("stopped", { resumeOffer: true }), stat())).toBe("needs"));
  it("cards needing input need you", () => expect(groupOf(a, st("stopped"), stat({ needs: 1 }))).toBe("needs"));
  it("otherwise idle", () => expect(groupOf(a, st("stopped"), stat({ open: 5 }))).toBe("idle"));
  it("missing state and stats is idle", () => expect(groupOf(a, undefined, undefined)).toBe("idle"));
});

describe("matches", () => {
  it("empty matches all", () => expect(matches(p("a"), "")).toBe(true));
  it("name, ignoring case", () => expect(matches(p("Baton"), "BAT")).toBe(true));
  it("folder", () => expect(matches(p("x", { folder: "my-folder" }), "folder")).toBe(true));
  it("branch", () => expect(matches(p("x", { branch: "ui-v2" }), "ui-")).toBe(true));
  it("null branch does not match", () => expect(matches(p("x", { branch: null }), "null")).toBe(false));
  it("Hebrew name", () => expect(matches(p("פרויקט"), "פרו")).toBe(true));
  it("no match", () => expect(matches(p("a"), "zzz")).toBe(false));
});

describe("arrange", () => {
  const list = [
    p("beta", { backlogChanged: 100 }),
    p("Alpha", { backlogChanged: 300 }),
    p("gamma"),
    p("delta", { backlogChanged: 300 }),
  ];
  const run = (sort: "az" | "updated" | "open", stats: Record<string, ProjectStats> = {}) =>
    names(arrange(list, { query: "", sort, show: ALL }, {}, stats));
  it("az ignores case", () => expect(run("az")).toEqual(["Alpha", "beta", "delta", "gamma"]));
  it("updated: newest first, null last, ties A-Z", () => expect(run("updated")).toEqual(["Alpha", "delta", "beta", "gamma"]));
  it("open: most first, ties A-Z", () =>
    expect(run("open", { "/beta": stat({ open: 3 }), "/Alpha": stat({ open: 11 }), "/delta": stat({ open: 3 }) })).toEqual([
      "Alpha",
      "beta",
      "delta",
      "gamma",
    ]));
  it("does not change the input", () => {
    run("open");
    expect(list[0].name).toBe("beta");
  });
  it("groups in order, empty ones left out", () => {
    const r = arrange(
      list,
      { query: "", sort: "az", show: ALL },
      { "/gamma": st("running"), "/beta": st("blocked") },
      {},
    );
    expect(r.map((g) => g.group)).toEqual(["running", "needs", "idle"]);
    expect(r[0].projects.map((x) => x.name)).toEqual(["gamma"]);
    expect(arrange(list, { query: "", sort: "az", show: ALL }, {}, {}).map((g) => g.group)).toEqual(["idle"]);
  });
  it("hidden groups are dropped", () => {
    const r = arrange(list, { query: "", sort: "az", show: ["running", "needs"] }, {}, {});
    expect(r).toEqual([]);
  });
  it("search filters", () => expect(names(arrange(list, { query: "ALP", sort: "az", show: ALL }, {}, {}))).toEqual(["Alpha"]));
  it("empty input", () => expect(arrange([], { query: "", sort: "az", show: ALL }, {}, {})).toEqual([]));
});
