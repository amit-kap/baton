import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import { sortProjects, type SortKey } from "./sortProjects";

const p = (name: string, o: Partial<Project> = {}): Project => ({
  name,
  folder: name,
  path: `/${name}`,
  kind: null,
  phase: null,
  version: null,
  next: null,
  open: null,
  updated: null,
  pushed: null,
  ...o,
});

const list = [
  p("beta", { pushed: 100, open: "3 open", phase: "build" }),
  p("Alpha", { pushed: 300, open: "11 open", phase: "iterate" }),
  p("gamma", { kind: "tool" }),
  p("delta", { pushed: 300, open: "3", phase: "kickoff" }),
];
const names = (k: SortKey) => sortProjects(list, k).map((x) => x.name);

describe("sortProjects", () => {
  it("A-Z ignores case", () => expect(names("az")).toEqual(["Alpha", "beta", "delta", "gamma"]));
  it("updated: latest push first, never pushed last", () => expect(names("updated")).toEqual(["Alpha", "delta", "beta", "gamma"]));
  it("open: most first", () => expect(names("open")).toEqual(["Alpha", "beta", "delta", "gamma"]));
  it("status: active, then blocked, then paused", () =>
    expect(sortProjects(list, "status", { "/gamma": "running", "/delta": "blocked", "/beta": "waitingLimit" }).map((x) => x.name)).toEqual([
      "beta",
      "gamma",
      "delta",
      "Alpha",
    ]));
  it("does not change the input", () => {
    sortProjects(list, "open");
    expect(list[0].name).toBe("beta");
  });
});
