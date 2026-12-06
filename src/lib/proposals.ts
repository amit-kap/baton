/** Model proposals and accepted model rules (computed and stored in Rust, `proposals.rs`). Only the words live here. */

import { capitalise } from "./stats";

export interface Proposal {
  project: string;
  itemType: string;
  from: string;
  to: string;
  runs: number;
  failed: number;
  avgRating: number | null;
  /** `<type>:<from>`. */
  key: string;
}

/** A proposal Amit accepted: stored per project and added to the model rule in the prompts. */
export interface AcceptedRule {
  itemType: string;
  from: string;
  to: string;
  runs: number;
  failed: number;
  at: number;
}

const LADDER = ["haiku", "sonnet", "opus"];

/** True when the proposal moves to a stronger model. */
export const isUp = (p: Pick<Proposal, "from" | "to">) => LADDER.indexOf(p.to) > LADDER.indexOf(p.from);

/** "4 of 9 failed", or "6 of 6 passed, rated 4.5". */
export function proposalResult(p: Proposal): string {
  if (p.failed > 0) return `${p.failed} of ${p.runs} failed`;
  return `${p.runs} of ${p.runs} passed${p.avgRating === null ? "" : `, rated ${p.avgRating.toFixed(1)}`}`;
}

/** "use Sonnet" for a move up, "try Sonnet" for a move down. */
export const proposalAction = (p: Proposal) => `${isUp(p) ? "use" : "try"} ${capitalise(p.to)}`;

/** The whole line as text, e.g. "Duet `bug` on Haiku: 4 of 9 failed → use Sonnet". */
export const proposalSentence = (p: Proposal) => `${capitalise(p.project)} \`${p.itemType}\` on ${capitalise(p.from)}: ${proposalResult(p)} → ${proposalAction(p)}`;

/** One prompt line per accepted rule, e.g. "This project's results: for `bug` items use sonnet, not haiku (4 of 9 runs on haiku failed)." */
export function ruleLine(r: AcceptedRule): string {
  const why = r.failed > 0 ? `${r.failed} of ${r.runs} runs on ${r.from} failed` : `all ${r.runs} runs on ${r.from} passed`;
  return `This project's results: for \`${r.itemType}\` items use ${r.to}, not ${r.from} (${why}).`;
}
