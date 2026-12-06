import { useState, type ReactNode } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { SegmentedControl } from "@amit-kap/glaze/components/segmented-control";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@amit-kap/glaze/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { decideProposal, revealPath } from "../lib/api";
import { errorToast } from "../lib/notify";
import {
  DASH,
  RANGES,
  capitalise,
  causeLabel,
  fmtCost,
  fmtDuration,
  fmtPct,
  fmtRate,
  howLabel,
  phaseLabel,
  shareOfTotal,
  shares,
  type QuestionRow,
  type Stats,
  type StatsRange,
} from "../lib/stats";
import { proposalAction, proposalResult, type Proposal } from "../lib/proposals";
import { ago } from "../lib/time";
import { useProposals } from "../lib/useProposals";
import { useStats } from "../lib/useStats";
import { TrendChart } from "./TrendChart";

const PAGE = 25;

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 border-t border-border pt-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {note && <p className="text-sm text-muted-foreground tabular-nums">{note}</p>}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children = "No runs yet" }: { children?: string }) => <p className="text-sm text-muted-foreground">{children}</p>;

function Tile({ label, value, main }: { label: string; value: string; main?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 rounded-lg bg-muted px-4 py-3 ${main ? "col-span-2 @3xl:col-span-1" : ""}`}>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span className={`font-semibold tabular-nums ${main ? "text-3xl" : "text-2xl"}`}>{value}</span>
    </div>
  );
}

/**
 * Horizontal bars, neutral. One series, so no palette; the bar's length is the value.
 * 4 px rounded data end, square at the baseline, 2 px between rows.
 */
function BarList({ rows }: { rows: { key: string; label: string; share: number; value: ReactNode }[] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {rows.map((r) => (
        <li key={r.key} className="grid h-6 grid-cols-[9rem_minmax(0,1fr)_auto] items-center gap-3 text-sm">
          <span title={r.label} className="truncate">
            {r.label}
          </span>
          <span className="flex h-3 items-center">
            <span className="h-3 rounded-r-[4px] bg-foreground/60" style={{ width: `${Math.max(r.share * 100, r.share > 0 ? 1 : 0)}%` }} />
          </span>
          <span className="flex items-baseline justify-end gap-3 text-right tabular-nums">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <span className="text-xs text-muted-foreground">{children}</span>;

function Waiting() {
  return (
    <span data-status="needs" className="text-status">
      waiting
    </span>
  );
}

function Question({ q, all, now }: { q: QuestionRow; all: boolean; now: number }) {
  const detail = [q.how ? howLabel(q.how) : null, q.waitSecs !== null ? `waited ${fmtDuration(q.waitSecs)}` : null, `${ago(q.at, now)} ago`].filter(Boolean).join(" · ");
  const lead = q.how === null ? <Waiting /> : q.answer;
  return (
    <li className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-start gap-3 py-2">
      <span className="flex flex-col font-mono text-xs/5">
        <span>{q.item}</span>
        {all && (
          <span title={q.project} className="truncate font-sans text-muted-foreground">
            {q.project}
          </span>
        )}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p title={q.question} className="line-clamp-2 text-sm break-words">
          {q.question}
        </p>
        <p className="text-xs text-muted-foreground">
          {lead}
          {lead ? " · " : ""}
          {detail}
        </p>
      </div>
      <div className="w-7">
        {q.runDir && (
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label={`Open the run logs for ${q.item}`} onClick={() => revealPath(q.runDir ?? "").catch((e) => errorToast("Could not open the folder", e))} />}
            >
              <FolderOpen />
            </TooltipTrigger>
            <TooltipContent>Open the run's log folder</TooltipContent>
          </Tooltip>
        )}
      </div>
    </li>
  );
}

function NeedsInput({ s, all }: { s: Stats; all: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const now = Math.floor(Date.now() / 1000);
  const causeShares = shares(s.needsByCause.map((c) => c.count));
  const note =
    s.needsByCause.length === 0 && s.waitingNow === 0 ? undefined : (
      <>
        {s.waitingNow > 0 && (
          <>
            {s.waitingNow} <Waiting />
            {" now, "}
          </>
        )}
        {fmtDuration(s.waitSecsTotal)} of waiting in total
      </>
    );
  return (
    <Section title="Needs input" note={note}>
      {s.needsByCause.length === 0 ? (
        <Empty>No questions yet</Empty>
      ) : (
        <>
          <BarList
            rows={s.needsByCause.map((c, i) => ({
              key: c.cause,
              label: causeLabel(c.cause),
              share: causeShares[i],
              value: (
                <>
                  <span className="font-medium">{c.count}</span>
                  <Muted>{c.waitSecsMedian === null ? DASH : `${fmtDuration(c.waitSecsMedian)} median wait`}</Muted>
                </>
              ),
            }))}
          />
          <ul className="flex flex-col divide-y divide-border">
            {s.questions.slice(0, shown).map((q) => (
              <Question key={`${q.project}/${q.item}/${q.at}`} q={q} all={all} now={now} />
            ))}
          </ul>
          {shown < s.questions.length && (
            <div>
              <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function ModelTable({ s }: { s: Stats }) {
  const num = "text-right tabular-nums";
  return (
    <Section title="By model and effort">
      {s.byModel.length === 0 ? (
        <Empty />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Model</TableHead>
              <TableHead>Effort</TableHead>
              <TableHead className={num}>Runs</TableHead>
              <TableHead className={num}>First try</TableHead>
              <TableHead className={num}>Needs input / 10</TableHead>
              <TableHead className={num}>Avg rating</TableHead>
              <TableHead className={num}>Rated 1–2</TableHead>
              <TableHead className={num}>Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.byModel.map((m) => (
              <TableRow key={`${m.model}/${m.effort}`}>
                <TableCell>{capitalise(m.model)}</TableCell>
                <TableCell>{m.effort ? capitalise(m.effort) : DASH}</TableCell>
                <TableCell className={num}>{m.runs}</TableCell>
                <TableCell className={num}>{fmtPct(m.firstTry)}</TableCell>
                <TableCell className={num}>{fmtRate(m.needsPer10)}</TableCell>
                <TableCell className={num}>{fmtRate(m.avgRating)}</TableCell>
                <TableCell className={num}>{fmtPct(m.failedRatingShare)}</TableCell>
                <TableCell className={num}>{fmtCost(m.costUsd)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

function Phases({ s }: { s: Stats }) {
  const bars = shares(s.phases.map((p) => p.ms));
  const part = shareOfTotal(s.phases.map((p) => p.ms));
  return (
    <Section title="Time by phase">
      {s.phases.length === 0 ? (
        <Empty />
      ) : (
        <BarList
          rows={s.phases.map((p, i) => ({
            key: p.phase,
            label: phaseLabel(p.phase),
            share: bars[i],
            value: (
              <>
                <span className="font-medium">{fmtPct(part[i])}</span>
                <Muted>{fmtDuration(p.ms / 1000)}</Muted>
              </>
            ),
          }))}
        />
      )}
    </Section>
  );
}

/** What the run log suggests about which model fits which kind of item; Accept feeds the model rule. */
function Suggestions({ proposals, onDecide }: { proposals: Proposal[]; onDecide: (p: Proposal, accept: boolean) => void }) {
  if (proposals.length === 0) return null;
  return (
    <Section title="Model suggestions">
      <ul className="flex flex-col divide-y divide-border">
        {proposals.map((p) => (
          <li key={`${p.project}/${p.key}`} className="flex items-center gap-3 py-2">
            <p className="min-w-0 flex-1 text-sm break-words">
              {capitalise(p.project)} <code className="font-mono text-xs">{p.itemType}</code> on {capitalise(p.from)}: {proposalResult(p)} {"\u2192"} {proposalAction(p)}
            </p>
            <Button variant="outline" size="sm" onClick={() => onDecide(p, false)}>
              Reject
            </Button>
            <Button size="sm" onClick={() => onDecide(p, true)}>
              Accept
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * The run statistics of one project (`dir`) or of all (`null`). The headline is how often
 * the agent had to ask: Needs input per 10 items. Everything is neutral; only the word
 * "waiting" carries a hue.
 */
export function StatsView({ dir }: { dir: string | null }) {
  const [range, setRange] = useState<StatsRange>("30d");
  const { stats: s, error } = useStats(dir, range);
  const { proposals, setProposals, reload } = useProposals(dir);

  const decide = (p: Proposal, accept: boolean) => {
    setProposals((all) => all.filter((x) => x !== p));
    decideProposal(p, accept).catch((e) => {
      errorToast(accept ? "Could not accept the suggestion" : "Could not reject the suggestion", e);
      void reload();
    });
  };

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 p-6">
        <div className="flex items-center">
          <SegmentedControl label="Range" size="default" value={range} onValueChange={setRange} options={RANGES} />
        </div>
        {error ? (
          <p role="alert" className="text-sm break-words text-muted-foreground select-text">
            {error}
          </p>
        ) : !s ? (
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        ) : (
          <>
            <Suggestions proposals={proposals} onDecide={decide} />
            <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-[1.4fr_repeat(4,1fr)]">
              <Tile main label="Needs input per 10 items" value={fmtRate(s.needsPer10)} />
              <Tile label="Items done" value={String(s.itemsDone)} />
              <Tile label="First-try success" value={fmtPct(s.firstTry)} />
              <Tile label="Median time per item" value={fmtDuration(s.medianItemSecs)} />
              <Tile label="Cost per item" value={fmtCost(s.costPerItem)} />
            </div>
            <Section title="Needs input per 10 items, by week">
              {s.needsPer10ByWeek.length === 0 ? <Empty /> : <TrendChart weeks={s.needsPer10ByWeek} />}
            </Section>
            <NeedsInput s={s} all={dir === null} />
            <ModelTable s={s} />
            <Phases s={s} />
          </>
        )}
      </div>
    </div>
  );
}
