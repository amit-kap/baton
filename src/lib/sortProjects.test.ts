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
  ...o,
});

const list = [
  p("beta", { updated: "2026-01-02", open: "3 open", phase: "build" }),
  p("Alpha", { updated: "2026-03-01", open: "11 open", phase: "iterate" }),
  p("gamma", { kind: "tool" }),
  p("delta", { updated: "2026-03-01", open: "3", phase: "kickoff" }),
];
const names = (k: SortKey) => sortProjects(list, k).map((x) => x.name);

describe("sortProjects", () => {
  it("A-Z ignores case", () => expect(names("az")).toEqual(["Alpha", "beta", "delta", "gamma"]));
  it("updated: newest first, undated last", () => expect(names("updated")).toEqual(["Alpha", "delta", "beta", "gamma"]));
  it("open: most first", () => expect(names("open")).toEqual(["Alpha", "beta", "delta", "gamma"]));
  it("status: kickoff, build, iterate, then others", () => expect(names("status")).toEqual(["delta", "beta", "Alpha", "gamma"]));
  it("does not change the input", () => {
    sortProjects(list, "open");
    expect(list[0].name).toBe("beta");
  });
});
