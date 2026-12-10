//! Line-preserving edits of a project's `backlog.md`, `changelog.md` and
//! concept header, for the agent runner.
//!
//! The layout is Develop/AGENTS.md section 3: `## Inbox`, `## Open items`
//! (with `### M<n> <name>` milestones, each with a `Goal:` line) and
//! `## Parked`; an item is `- **T12** \`bug\` Title` with an indented body
//! that holds `Done when:` and, once it needs Amit, `Question:` and `Answer:`.
//!
//! Every function splices only the affected lines. Headings, goal lines,
//! blank lines, the line ending style (LF or CRLF) and the final newline
//! (or its absence) are left byte for byte as they were. This mirrors
//! `src/lib/backlog.ts`.

const K_INBOX: usize = 0;
const K_OPEN: usize = 1;
const K_PARKED: usize = 2;

/// An item in Open items.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub id: String,
    pub item_type: Option<String>,
    /// After the bullet, checkbox, **ID** and `type`.
    pub text: String,
    /// The section heading as written in the file.
    pub section: String,
    /// Zero-based line of the item.
    pub line: usize,
    /// Number of lines: the item and its indented continuation lines.
    pub span: usize,
    /// Continuation lines, as written.
    pub extra: Vec<String>,
}

// ---------------------------------------------------------------- parsing

fn eol_of(src: &str) -> &'static str {
    if src.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

fn is_blank(s: &str) -> bool {
    s.trim().is_empty()
}

fn fence_marker(line: &str) -> Option<&str> {
    let t = line.trim_start();
    if t.starts_with("```") {
        Some("```")
    } else if t.starts_with("~~~") {
        Some("~~~")
    } else {
        None
    }
}

/// Which lines are inside a fenced code block (or are its fences).
fn fenced_lines(lines: &[&str]) -> Vec<bool> {
    let mut out = vec![false; lines.len()];
    let mut open: Option<&str> = None;
    for (i, l) in lines.iter().enumerate() {
        let m = fence_marker(l);
        if let Some(o) = open {
            out[i] = true;
            if m == Some(o) {
                open = None;
            }
        } else if let Some(m) = m {
            out[i] = true;
            open = Some(m);
        }
    }
    out
}

struct ParsedItem {
    id: Option<String>,
    item_type: Option<String>,
    text: String,
}

/// An item ID: `T` and a number (`T12`).
pub fn is_id(s: &str) -> bool {
    s.strip_prefix('T').is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

/// `- **ID** \`type\` text`. The ID and type are optional.
fn parse_item(raw: &str) -> Option<ParsedItem> {
    let mut chars = raw.chars();
    let first = chars.next()?;
    if !matches!(first, '-' | '*' | '+') || chars.next() != Some(' ') {
        return None;
    }
    let mut rest = &raw[2..];
    let mut id = None;
    let mut item_type = None;
    if let Some(r) = rest.strip_prefix("**") {
        if let Some(end) = r.find('*') {
            let after = &r[end..];
            // Only a real ID (`T12`) is an ID; other bold text stays in the text.
            if end > 0 && is_id(&r[..end]) && after.starts_with("**") {
                let after = &after[2..];
                let trimmed = after.trim_start();
                if trimmed.len() < after.len() {
                    id = Some(r[..end].to_string());
                    rest = trimmed;
                    if let Some(t) = rest.strip_prefix('`') {
                        if let Some(te) = t.find('`') {
                            let after_t = &t[te + 1..];
                            let t2 = after_t.trim_start();
                            if te > 0 && t2.len() < after_t.len() {
                                item_type = Some(t[..te].to_string());
                                rest = t2;
                            }
                        }
                    }
                }
            }
        }
    }
    Some(ParsedItem { id, item_type, text: rest.to_string() })
}

fn section_kind(title: &str) -> Option<usize> {
    match title.trim().to_lowercase().as_str() {
        "inbox" => Some(K_INBOX),
        "open items" => Some(K_OPEN),
        "parked" => Some(K_PARKED),
        _ => None,
    }
}

struct Section {
    title: String,
    kind: Option<usize>,
    start: usize,
    end: usize,
}

struct Entry {
    line: usize,
    span: usize,
    parsed: ParsedItem,
}

struct Doc<'a> {
    lines: Vec<&'a str>,
    fenced: Vec<bool>,
    eol: &'static str,
    sections: Vec<Section>,
}

impl<'a> Doc<'a> {
    fn new(src: &'a str) -> Doc<'a> {
        let eol = eol_of(src);
        let lines: Vec<&str> = src.split(eol).collect();
        let fenced = fenced_lines(&lines);
        let mut sections: Vec<Section> = Vec::new();
        for (i, l) in lines.iter().enumerate() {
            if fenced[i] {
                continue;
            }
            if let Some(t) = l.strip_prefix("## ").map(|t| t.trim()).filter(|t| !t.is_empty()) {
                sections.push(Section { title: t.to_string(), kind: section_kind(t), start: i, end: lines.len() });
            }
        }
        let mut out = Doc { lines, fenced, eol, sections };
        out.fix_ends();
        out
    }

    /// Section ends: the next `#` or `##` heading outside a fence.
    fn fix_ends(&mut self) {
        let n = self.lines.len();
        for s in self.sections.iter_mut() {
            let mut e = n;
            for i in s.start + 1..n {
                if !self.fenced[i] && (self.lines[i].starts_with("# ") || self.lines[i].starts_with("## ")) {
                    e = i;
                    break;
                }
            }
            s.end = e;
        }
    }

    fn join(&self, lines: &[String]) -> String {
        lines.join(self.eol)
    }

    fn owned(&self) -> Vec<String> {
        self.lines.iter().map(|s| s.to_string()).collect()
    }

    /// First section of a kind (a duplicate heading is left alone).
    fn section_of(&self, kind: usize) -> Option<&Section> {
        self.sections.iter().find(|s| s.kind == Some(kind))
    }

    fn items_in(&self, s: &Section) -> Vec<Entry> {
        let mut out = Vec::new();
        let mut i = s.start + 1;
        while i < s.end {
            if self.fenced[i] {
                i += 1;
                continue;
            }
            match parse_item(self.lines[i]) {
                None => i += 1,
                Some(parsed) => {
                    let mut span = 1;
                    while i + span < s.end && !self.fenced[i + span] && continues(self.lines[i + span]) {
                        span += 1;
                    }
                    out.push(Entry { line: i, span, parsed });
                    i += span;
                }
            }
        }
        out
    }

    /// The items the runner works on: those of Open items.
    fn live_items(&self) -> Vec<(&Section, Entry)> {
        self.items_of(&[K_OPEN])
    }

    /// The items of the first section of each kind, in the order given.
    fn items_of(&self, kinds: &[usize]) -> Vec<(&Section, Entry)> {
        let mut out = Vec::new();
        for &kind in kinds {
            if let Some(s) = self.section_of(kind) {
                for e in self.items_in(s) {
                    out.push((s, e));
                }
            }
        }
        out
    }

    fn make_item(&self, s: &Section, e: &Entry) -> Item {
        Item {
            id: e.parsed.id.clone().unwrap_or_default(),
            item_type: e.parsed.item_type.clone(),
            text: e.parsed.text.clone(),
            section: s.title.clone(),
            line: e.line,
            span: e.span,
            extra: self.lines[e.line + 1..e.line + e.span].iter().map(|s| s.to_string()).collect(),
        }
    }

    /// Whether the file puts a blank line between a heading and its first item.
    fn blank_after_heading(&self) -> bool {
        let mut cards: Vec<usize> = Vec::new();
        for kind in [K_INBOX, K_OPEN, K_PARKED] {
            if let Some(s) = self.section_of(kind) {
                cards.extend(self.items_in(s).iter().map(|e| e.line));
            }
        }
        // A `Goal:` line is part of its milestone heading.
        let heading = |l: &str| l.starts_with('#') || l.starts_with("Goal: ");
        for c in cards {
            if c > 0 && heading(self.lines[c - 1]) {
                return false;
            }
            let mut j = c as isize - 1;
            while j >= 0 && is_blank(self.lines[j as usize]) {
                j -= 1;
            }
            if j < c as isize - 1 && j >= 0 && heading(self.lines[j as usize]) {
                return true;
            }
        }
        true
    }
}

/// A continuation line: starts with whitespace and has some text.
fn continues(l: &str) -> bool {
    l.starts_with(|c: char| c.is_whitespace()) && !is_blank(l)
}

fn same_id(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim())
}

// ------------------------------------------------------------------ queries

/// The item with this ID in Open items.
pub fn find_item(src: &str, id: &str) -> Option<Item> {
    let d = Doc::new(src);
    for (s, e) in d.live_items() {
        if let Some(eid) = &e.parsed.id {
            if same_id(eid, id) {
                return Some(d.make_item(s, &e));
            }
        }
    }
    None
}

/// The section an item sits in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    Inbox,
    Open,
    Parked,
}

/// The item with this ID in any known section, and which one.
pub fn where_is(src: &str, id: &str) -> Option<(Place, Item)> {
    let d = Doc::new(src);
    for (s, e) in d.items_of(&[K_INBOX, K_OPEN, K_PARKED]) {
        if e.parsed.id.as_deref().is_some_and(|eid| same_id(eid, id)) {
            let place = match s.kind {
                Some(K_INBOX) => Place::Inbox,
                Some(K_OPEN) => Place::Open,
                _ => Place::Parked,
            };
            return Some((place, d.make_item(s, &e)));
        }
    }
    None
}

/// The text of the last `Question:` body line of an item ("" if none).
pub fn last_question(item: &Item) -> String {
    item.extra
        .iter()
        .rev()
        .find_map(|l| l.trim().strip_prefix("Question:").map(|q| q.trim().to_string()))
        .unwrap_or_default()
}

/// Whether the item's last `Question:` has no `Answer:` after it: it is not built until Amit answers.
pub fn is_waiting(item: &Item) -> bool {
    let at = |p: &str| item.extra.iter().rposition(|l| l.trim().starts_with(p));
    match (at("Question:"), at("Answer:")) {
        (Some(q), Some(a)) => q > a,
        (Some(_), None) => true,
        _ => false,
    }
}

/// The items with an ID in Open items that wait for an answer, each with its last
/// question, in file order: the Needs you column.
pub fn needs_input_items(src: &str) -> Vec<(String, String)> {
    let d = Doc::new(src);
    d.live_items()
        .iter()
        .filter(|(_, e)| e.parsed.id.is_some())
        .map(|(s, e)| d.make_item(s, e))
        .filter(is_waiting)
        .map(|it| (it.id.clone(), last_question(&it)))
        .collect()
}

/// The first item with an ID in Open items, in file order (the items with no
/// milestone come first, then each milestone in turn), skipping the IDs in
/// `busy` (items already in flight) and the items that wait for an answer.
pub fn first_open_item(src: &str, busy: &[String]) -> Option<Item> {
    let d = Doc::new(src);
    let s = d.section_of(K_OPEN)?;
    for e in d.items_in(s) {
        if let Some(id) = &e.parsed.id {
            if !busy.iter().any(|b| same_id(b, id)) {
                let item = d.make_item(s, &e);
                if !is_waiting(&item) {
                    return Some(item);
                }
            }
        }
    }
    None
}

/// Whether `changelog` holds a landed line for T1 (a dropped T1 does not count).
pub fn t1_landed(backlog: &str, changelog: &str) -> bool {
    where_is(backlog, "T1").is_none()
        && changelog.lines().any(|l| l.trim_start().starts_with("- **T1** `"))
}

/// The item a run builds next (develop process, section 6): the first in Open
/// items with no open question, in file order. Until T1 has landed (it is gone
/// from `backlog.md` and in `changelog.md`) only T1 is taken.
pub fn next_to_build(backlog: &str, changelog: &str, busy: &[String]) -> Option<Item> {
    if t1_landed(backlog, changelog) {
        return first_open_item(backlog, busy);
    }
    match where_is(backlog, "T1") {
        Some((Place::Open, item)) if !is_waiting(&item) && !busy.iter().any(|b| same_id(b, &item.id)) => Some(item),
        _ => None,
    }
}

/// Number of items with an ID in the Inbox.
pub fn count_inbox(src: &str) -> usize {
    let d = Doc::new(src);
    d.items_of(&[K_INBOX]).iter().filter(|(_, e)| e.parsed.id.is_some()).count()
}

/// Number of items with an ID in Open items.
pub fn count_open(src: &str) -> usize {
    let d = Doc::new(src);
    d.live_items().iter().filter(|(_, e)| e.parsed.id.is_some()).count()
}

// -------------------------------------------------------------------- edits

/// Remove lines `at..at+span`; if that leaves two blank lines side by side
/// (the item sat between blanks), drop one of them.
fn remove_lines(lines: &[String], at: usize, span: usize) -> Vec<String> {
    let mut out: Vec<String> = lines[..at].to_vec();
    out.extend_from_slice(&lines[at + span..]);
    if at > 0 && at + span < lines.len() && is_blank(&lines[at - 1]) && is_blank(&lines[at + span]) {
        out.remove(at);
    }
    out
}

/// The item with this ID in any section.
fn find_or_err(d: &Doc, id: &str) -> Result<Item, String> {
    for (s, e) in d.items_of(&[K_INBOX, K_OPEN, K_PARKED]) {
        if let Some(eid) = &e.parsed.id {
            if same_id(eid, id) {
                return Ok(d.make_item(s, &e));
            }
        }
    }
    Err(format!("item {} not found", id))
}

/// Remove the item line and its continuation lines.
pub fn remove_item(src: &str, id: &str) -> Result<String, String> {
    let d = Doc::new(src);
    let it = find_or_err(&d, id)?;
    Ok(d.join(&remove_lines(&d.owned(), it.line, it.span)))
}

/// Add `note` to an item in Open items as one more body line, `  {note}` (a
/// `Question:` or an `Answer:`). The item keeps its place.
pub fn add_note(src: &str, id: &str, note: &str) -> Result<String, String> {
    let d = Doc::new(src);
    let it = find_or_err(&d, id)?;
    let n = one_line(note);
    let mut lines = d.owned();
    if !n.is_empty() {
        lines.insert(it.line + it.span, format!("  {}", n));
    }
    Ok(d.join(&lines))
}

/// Move an item to `section`, at the end of that section's items; in `Open items`
/// that is the end of the items with no milestone, above the first `###` heading.
pub fn move_item(src: &str, id: &str, section: &str) -> Result<String, String> {
    let kind = section_kind(section).ok_or_else(|| format!("unknown section {}", section))?;
    let d = Doc::new(src);
    let it = find_or_err(&d, id)?;
    let item: Vec<String> = d.lines[it.line..it.line + it.span].iter().map(|s| s.to_string()).collect();
    let removed = d.join(&remove_lines(&d.owned(), it.line, it.span));

    // Place the item in the text without it.
    let d2 = Doc::new(&removed);
    let lines = d2.owned();
    let (at, insert) = placement(&d2, kind, section, &item);
    let mut out: Vec<String> = lines[..at].to_vec();
    out.extend(insert);
    out.extend_from_slice(&lines[at..]);
    Ok(d2.join(&out))
}

/// Move an item to the end of a milestone's items in Open items (`milestone` is
/// its ID, `M2`). Errors when the milestone is not there.
pub fn move_item_to_milestone(src: &str, id: &str, milestone: &str) -> Result<String, String> {
    let d = Doc::new(src);
    let it = find_or_err(&d, id)?;
    let item: Vec<String> = d.lines[it.line..it.line + it.span].iter().map(|s| s.to_string()).collect();
    let removed = d.join(&remove_lines(&d.owned(), it.line, it.span));

    let d2 = Doc::new(&removed);
    let ms = milestones(&d2);
    let i = ms.iter().position(|m| m.id.eq_ignore_ascii_case(milestone.trim())).ok_or_else(|| format!("milestone {} not found", milestone))?;
    let s = d2.section_of(K_OPEN).ok_or("no Open items section")?;
    let end = ms.get(i + 1).map_or(s.end, |n| n.line);
    let from = ms[i].line + ms[i].span;
    let last = d2.items_in(s).into_iter().filter(|e| e.line >= from && e.line < end).last();
    let at = last.map_or(from, |e| e.line + e.span);
    let mut lines = d2.owned();
    lines.splice(at..at, item);
    Ok(d2.join(&lines))
}

/// The next free ID: `T` and one more than the highest number across both files.
pub fn next_id(backlog: &str, changelog: &str) -> String {
    let mut max = 0u64;
    for src in [backlog, changelog] {
        let d = Doc::new(src);
        for (i, l) in d.lines.iter().enumerate() {
            if d.fenced[i] {
                continue;
            }
            if let Some(n) = parse_item(l).and_then(|p| p.id).and_then(|id| id.get(1..).and_then(|n| n.parse::<u64>().ok())) {
                max = max.max(n);
            }
        }
    }
    format!("T{}", max + 1)
}

/// A new item with the next free ID, at the end of Inbox: the title line, the
/// body (indented, blank lines dropped) and `Done when:`. Returns the file and the ID.
pub fn add_inbox_item(
    src: &str,
    changelog: &str,
    item_type: &str,
    title: &str,
    body: &str,
    done_when: &str,
) -> Result<(String, String), String> {
    let title = one_line(title);
    let done = one_line(done_when);
    if title.is_empty() {
        return Err("a title is needed".into());
    }
    if done.is_empty() {
        return Err("Done when is needed".into());
    }
    if body.trim().is_empty() {
        return Err("say what and why in a body line".into());
    }
    if !["bug", "feat", "ux", "chore"].contains(&item_type) {
        return Err(format!("unknown type {item_type}"));
    }
    let id = next_id(src, changelog);
    let mut item = vec![format!("- **{id}** `{item_type}` {title}")];
    item.extend(body.lines().map(str::trim).filter(|l| !l.is_empty()).map(|l| format!("  {l}")));
    item.push(format!("  Done when: {done}"));
    let d = Doc::new(src);
    let (at, insert) = placement(&d, K_INBOX, "Inbox", &item);
    let mut lines = d.owned();
    lines.splice(at..at, insert);
    Ok((d.join(&lines), id))
}

/// Write `Answer: {text}` right under the last `Question:` of an item in Open items.
/// Nothing else changes and the item keeps its place. Errors if the item is not
/// waiting for an answer or the text is empty.
pub fn answer_item(src: &str, id: &str, text: &str) -> Result<String, String> {
    let d = Doc::new(src);
    let it = find_or_err(&d, id)?;
    let a = one_line(text);
    if a.is_empty() {
        return Err("empty answer".into());
    }
    let in_open = matches!(where_is(src, id), Some((Place::Open, _)));
    if !in_open || !is_waiting(&it) {
        return Err(format!("{} has no question waiting for an answer", it.id));
    }
    let q = it.extra.iter().rposition(|l| l.trim().starts_with("Question:")).ok_or("no question")?;
    let at = it.line + 1 + q + 1;
    let mut lines = d.owned();
    lines.insert(at, format!("  Answer: {a}"));
    Ok(d.join(&lines))
}

fn one_line(t: &str) -> String {
    t.split(|c| c == '\n' || c == '\r')
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Where the item goes, and the lines to insert there.
fn placement(d: &Doc, kind: usize, title: &str, item: &[String]) -> (usize, Vec<String>) {
    let lines = &d.lines;
    let bah = d.blank_after_heading();
    let heading = format!("## {}", title);

    let Some(s) = d.section_of(kind) else {
        // Missing section: before the next section in canonical order.
        let next = d.sections.iter().find(|s| s.kind.map_or(false, |k| k > kind));
        if let Some(next) = next {
            let mut ins = Vec::new();
            if next.start > 0 && !is_blank(lines[next.start - 1]) {
                ins.push(String::new());
            }
            ins.push(heading);
            if bah {
                ins.push(String::new());
            }
            ins.extend(item.iter().cloned());
            ins.push(String::new());
            return (next.start, ins);
        }
        // End of the file, keeping a final newline if there is one.
        let n = lines.len();
        let at = if lines[n - 1].is_empty() && n > 1 { n - 1 } else { n };
        let mut ins = Vec::new();
        if at > 0 && !is_blank(lines[at - 1]) {
            ins.push(String::new());
        }
        ins.push(heading);
        if bah {
            ins.push(String::new());
        }
        ins.extend(item.iter().cloned());
        return (at, ins);
    };

    // Open items take it at the end of the items above the first milestone heading.
    let end = if kind == K_OPEN { first_milestone(d, s).unwrap_or(s.end) } else { s.end };
    let entries: Vec<Entry> = d.items_in(s).into_iter().filter(|e| e.line < end).collect();
    if let Some(last) = entries.last() {
        return (last.line + last.span, item.to_vec());
    }

    // No items there: right after the heading.
    let mut j = end - 1;
    while j > s.start && is_blank(lines[j]) {
        j -= 1;
    }
    let after_heading = j == s.start;
    let mut ins = Vec::new();
    if !after_heading || bah {
        ins.push(String::new());
    }
    ins.extend(item.iter().cloned());
    let at = j + 1;
    if at < lines.len() && !is_blank(lines[at]) {
        ins.push(String::new());
    }
    (at, ins)
}

/// Add `line` as the newest entry of a changelog: the first entry under
/// `## Unreleased`. With no such heading, it is added as the first `## `
/// heading (above any other, or above the first entry, or at the end when
/// there is none) and the line goes under it. Code fences are skipped.
pub fn add_changelog_line(src: &str, line: &str) -> String {
    let d = Doc::new(src);
    let mut lines = d.owned();
    let line = one_line(line);
    let unreleased = (0..lines.len()).find(|&i| {
        !d.fenced[i]
            && lines[i]
                .strip_prefix("## ")
                .is_some_and(|t| t.trim().eq_ignore_ascii_case("unreleased"))
    });
    if let Some(h) = unreleased {
        // Directly under the heading; after the blank line the file puts there.
        let mut at = h + 1;
        let blank_after = at < lines.len() && is_blank(&lines[at]) && at + 1 < lines.len();
        if blank_after {
            at += 1;
        }
        let mut ins = vec![line];
        // An empty section: keep a blank line before what follows.
        if at < lines.len() && (lines[at].starts_with("# ") || lines[at].starts_with("## ")) && !d.fenced[at] {
            ins.push(String::new());
        }
        lines.splice(at..at, ins);
        return d.join(&lines);
    }

    let heading = (0..lines.len()).find(|&i| !d.fenced[i] && lines[i].starts_with("## "));
    let entry = || (0..lines.len()).find(|&i| !d.fenced[i] && (lines[i].starts_with("- ") || lines[i].starts_with("* ")));
    let block = vec!["## Unreleased".to_string(), String::new(), line];
    match heading.or_else(entry) {
        Some(i) => {
            let mut ins = block;
            ins.push(String::new());
            lines.splice(i..i, ins);
        }
        None => {
            let n = lines.len();
            let at = if lines[n - 1].is_empty() { n - 1 } else { n };
            let mut ins = Vec::new();
            if at > 0 && !is_blank(&lines[at - 1]) {
                ins.push(String::new());
            }
            ins.extend(block);
            lines.splice(at..at, ins);
        }
    }
    d.join(&lines)
}

/// Set `key: value` in the YAML header (between the first two `---` lines).
/// An absent key is added before the closing `---`. No header: unchanged.
pub fn set_header_field(src: &str, key: &str, value: &str) -> String {
    let d = Doc::new(src);
    if d.lines.first().map(|l| l.trim_end()) != Some("---") {
        return src.to_string();
    }
    let Some(close) = (1..d.lines.len()).find(|&i| d.lines[i].trim_end() == "---") else {
        return src.to_string();
    };
    let mut lines = d.owned();
    let new = format!("{}: {}", key, value);
    for i in 1..close {
        if let Some(rest) = lines[i].strip_prefix(key) {
            if rest.trim_start().starts_with(':') {
                lines[i] = new;
                return d.join(&lines);
            }
        }
    }
    lines.insert(close, new);
    d.join(&lines)
}

/// A field's value from the `---` header, if it is there.
pub fn header_field(src: &str, key: &str) -> Option<String> {
    let d = Doc::new(src);
    if d.lines.first().map(|l| l.trim_end()) != Some("---") {
        return None;
    }
    let close = (1..d.lines.len()).find(|&i| d.lines[i].trim_end() == "---")?;
    (1..close).find_map(|i| {
        let rest = d.lines[i].strip_prefix(key)?.trim_start().strip_prefix(':')?;
        Some(rest.trim().to_string())
    })
}

// --------------------------------------------------------------- milestones

/// A milestone of Open items: `### M<n> <name>` and, under it, its `Goal:` line.
struct Milestone {
    /// `M1`.
    id: String,
    /// The heading line.
    line: usize,
    /// The heading and its `Goal:` line, when there is one.
    span: usize,
}

/// `### M1 v1` -> `M1`.
fn milestone_id(heading: &str) -> Option<String> {
    let rest = heading.strip_prefix("### ")?.trim();
    let word: String = rest.chars().take_while(|c| !c.is_whitespace()).collect();
    let digits = word.strip_prefix('M')?;
    (!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())).then_some(word)
}

/// The milestone headings of Open items, in file order.
fn milestones(d: &Doc) -> Vec<Milestone> {
    let Some(s) = d.section_of(K_OPEN) else { return Vec::new() };
    let mut out = Vec::new();
    for i in s.start + 1..s.end {
        if d.fenced[i] {
            continue;
        }
        if let Some(id) = milestone_id(d.lines[i]) {
            let goal = d.lines.get(i + 1).is_some_and(|l| i + 1 < s.end && l.starts_with("Goal:"));
            out.push(Milestone { id, line: i, span: if goal { 2 } else { 1 } });
        }
    }
    out
}

/// The line of the first milestone heading of a section, if there is one.
fn first_milestone(d: &Doc, s: &Section) -> Option<usize> {
    (s.start + 1..s.end).find(|&i| !d.fenced[i] && milestone_id(d.lines[i]).is_some())
}

/// The milestone an item belongs to: the last milestone heading above it in Open items.
fn milestone_of(d: &Doc, line: usize) -> Option<String> {
    milestones(d).into_iter().filter(|m| m.line < line).last().map(|m| m.id)
}

/// The milestone this backlog finishes when item `id` is done: the item sits
/// under a milestone heading and no other item of that milestone is left.
/// `None` when the item is above the first milestone, or its milestone still has items.
pub fn finished_milestone(src: &str, id: &str) -> Option<String> {
    let d = Doc::new(src);
    let (_, entry) = d.live_items().into_iter().find(|(_, e)| e.parsed.id.as_deref().is_some_and(|x| same_id(x, id)))?;
    let m = milestone_of(&d, entry.line)?;
    for (_, e) in d.live_items() {
        if e.line != entry.line && e.parsed.id.is_some() && milestone_of(&d, e.line).as_deref() == Some(m.as_str()) {
            return None;
        }
    }
    Some(m)
}

/// Remove a milestone's heading and `Goal:` line from Open items. (T10 closes a milestone with this.)
pub fn remove_milestone(src: &str, milestone: &str) -> String {
    let d = Doc::new(src);
    match milestones(&d).into_iter().find(|m| m.id == milestone) {
        Some(m) => d.join(&remove_lines(&d.owned(), m.line, m.span)),
        None => src.to_string(),
    }
}

/// The version after a milestone: the minor part plus one ("0.1" is "0.2",
/// "1.9" is "1.10"). Anything that is not `MAJOR.MINOR` is `None`.
pub fn next_minor(version: &str) -> Option<String> {
    let (major, minor) = version.trim().split_once('.')?;
    let (major, minor): (u32, u32) = (major.parse().ok()?, minor.parse().ok()?);
    Some(format!("{}.{}", major, minor + 1))
}

/// The version a finished milestone gives: `M1` is 1.0 (from any 0.x), a later
/// milestone is 0.1 more on the minor ("1.9" is "1.10"). Never 2.0 by itself.
pub fn version_after(milestone: &str, current: &str) -> Option<String> {
    if milestone == "M1" {
        return Some("1.0".to_string());
    }
    next_minor(current)
}

/// The milestones of Open items that hold no item, in file order.
pub fn empty_milestones(src: &str) -> Vec<String> {
    let d = Doc::new(src);
    let live = d.live_items();
    milestones(&d)
        .into_iter()
        .filter(|m| !live.iter().any(|(_, e)| e.parsed.id.is_some() && milestone_of(&d, e.line).as_deref() == Some(m.id.as_str())))
        .map(|m| m.id)
        .collect()
}

/// Close every milestone that has no item left: its heading and goal leave
/// `backlog.md`, the version in `concept.md` goes up and `## Unreleased` of
/// `changelog.md` is released. Returns the new `(backlog, changelog, concept)`,
/// or `None` when no milestone is empty or the version cannot be read.
pub fn close_empty_milestones(backlog: &str, changelog: &str, concept: &str, date: &str) -> Option<(String, String, String)> {
    let empty = empty_milestones(backlog);
    if empty.is_empty() {
        return None;
    }
    let (mut backlog, mut changelog, mut concept) = (backlog.to_string(), changelog.to_string(), concept.to_string());
    for m in empty {
        let version = version_after(&m, &header_field(&concept, "version")?)?;
        backlog = remove_milestone(&backlog, &m);
        changelog = release_changelog(&changelog, &version, date);
        concept = set_header_field(&concept, "version", &version);
    }
    Some((backlog, changelog, concept))
}

/// Close the changelog's `## Unreleased` as `## <version> (<date>)` and put a
/// new, empty `## Unreleased` above it. No `## Unreleased` heading: unchanged.
pub fn release_changelog(src: &str, version: &str, date: &str) -> String {
    let d = Doc::new(src);
    let mut lines = d.owned();
    let Some(h) = (0..lines.len()).find(|&i| {
        !d.fenced[i] && lines[i].strip_prefix("## ").is_some_and(|t| t.trim().eq_ignore_ascii_case("unreleased"))
    }) else {
        return src.to_string();
    };
    lines[h] = format!("## {} ({})", version, date);
    lines.splice(h..h, ["## Unreleased".to_string(), String::new()]);
    d.join(&lines)
}

/// Set the version in a manifest's text: `package.json` and `package-lock.json`
/// (`"version": "x"`, and the root package in a lock), `Cargo.toml` (`[package]`),
/// `Cargo.lock` (the package named `crate_name`). Other files are unchanged.
pub fn set_manifest_version(file_name: &str, src: &str, version: &str, crate_name: &str) -> String {
    let d = Doc::new(src);
    let mut lines = d.owned();
    let quoted = |l: &str, key: &str| -> Option<(String, String)> {
        let t = l.trim_start();
        let rest = t.strip_prefix(key)?.trim_start().strip_prefix(|c: char| c == ':' || c == '=')?.trim_start();
        let rest = rest.strip_prefix('"')?;
        let end = rest.find('"')?;
        let indent = &l[..l.len() - t.len()];
        let tail = &rest[end + 1..];
        let looks_like_version = rest[..end].chars().all(|c| c.is_ascii_digit() || c == '.') && rest[..end].contains('.');
        looks_like_version.then(|| (indent.to_string(), tail.to_string()))
    };
    match file_name {
        "package.json" | "package-lock.json" => {
            let mut done_root = false;
            let mut in_root_pkg = false;
            let mut first = true;
            for i in 0..lines.len() {
                let t = lines[i].trim_start();
                if t.starts_with("\"\": {") {
                    in_root_pkg = true;
                }
                if let Some((indent, tail)) = quoted(&lines[i], "\"version\"") {
                    if first || (in_root_pkg && !done_root) {
                        lines[i] = format!("{indent}\"version\": \"{version}\"{tail}");
                        if !first {
                            done_root = true;
                        }
                        first = false;
                        if file_name == "package.json" {
                            break;
                        }
                    }
                }
            }
        }
        "Cargo.toml" => {
            let mut in_package = false;
            for i in 0..lines.len() {
                let t = lines[i].trim();
                if t.starts_with('[') {
                    in_package = t == "[package]";
                } else if in_package {
                    if let Some((indent, tail)) = quoted(&lines[i], "version") {
                        lines[i] = format!("{indent}version = \"{version}\"{tail}");
                        break;
                    }
                }
            }
        }
        "Cargo.lock" => {
            for i in 0..lines.len().saturating_sub(1) {
                if lines[i].trim_end() == format!("name = \"{crate_name}\"") {
                    if let Some((indent, tail)) = quoted(&lines[i + 1], "version") {
                        lines[i + 1] = format!("{indent}version = \"{version}\"{tail}");
                        break;
                    }
                }
            }
        }
        _ => {}
    }
    d.join(&lines)
}

// -------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    const RECORDS: &str = include_str!("../../fixtures/develop/record-player/backlog.md");
    const DOCTORS: &str = include_str!("../../fixtures/develop/doctors-template-website/backlog.md");
    const DUET: &str = include_str!("../../fixtures/develop/duet/backlog.md");
    const BATON: &str = include_str!("../../fixtures/develop/baton/backlog.md");
    const BATON_LOG: &str = include_str!("../../fixtures/develop/baton/changelog.md");
    const DUET_LOG: &str = include_str!("../../fixtures/develop/duet/changelog.md");
    const ALL: [(&str, &str); 8] = [
        ("backgrounds-lab", include_str!("../../fixtures/develop/backgrounds-lab/backlog.md")),
        ("baton", BATON),
        ("doctors", DOCTORS),
        ("duet", DUET),
        ("glaze", include_str!("../../fixtures/develop/glaze/backlog.md")),
        ("monocle", include_str!("../../fixtures/develop/monocle/backlog.md")),
        ("personal-website", include_str!("../../fixtures/develop/personal-website/backlog.md")),
        ("record-player", RECORDS),
    ];

    fn lines(s: &str) -> Vec<&str> {
        s.split('\n').collect()
    }

    #[test]
    fn only_real_ids_are_ids() {
        let p = parse_item("- **T22** `bug` text").unwrap();
        assert_eq!((p.id.as_deref(), p.item_type.as_deref(), p.text.as_str()), (Some("T22"), Some("bug"), "text"));
        assert_eq!(parse_item("- **T7** x").unwrap().id.as_deref(), Some("T7"));
        let p = parse_item("- **Clinic merged into Landing** `ux` text").unwrap();
        assert_eq!((p.id, p.item_type), (None, None));
        assert_eq!(p.text, "**Clinic merged into Landing** `ux` text");
        for bad in ["**U22**", "**C24b**", "**ABCD1**", "**t1**", "**T**", "**T1a**", "**TT1**"] {
            assert_eq!(parse_item(&format!("- {bad} x")).unwrap().id, None, "{bad}");
        }
        // A checkbox is not part of the layout: it stays in the text.
        assert_eq!(parse_item("- [ ] **T1** x").unwrap().id, None);
        assert!(["T1", "T12", "T100"].iter().all(|s| is_id(s)));
        assert!(!["", "T", "t1", "22", "T1a"].iter().any(|s| is_id(s)));
    }

    #[test]
    fn every_fixture_item_is_found_in_its_section() {
        for (name, src) in ALL {
            let want: Vec<&str> = lines(src).into_iter().filter(|l| l.starts_with("- **T")).collect();
            let mut found = 0;
            for (s, e) in Doc::new(src).items_of(&[K_INBOX, K_OPEN, K_PARKED]) {
                let it = Doc::new(src).make_item(s, &e);
                assert!(is_id(&it.id), "{name}: {}", it.id);
                assert!(it.item_type.is_some(), "{name}: {}", it.id);
                assert!(it.extra.iter().any(|l| l.starts_with("  Done when: ")), "{name}: {} has Done when", it.id);
                assert!(want.contains(&lines(src)[it.line]), "{name}");
                found += 1;
            }
            assert_eq!(found, want.len(), "{name}: every item line is an item");
        }
    }

    #[test]
    fn next_to_build_takes_only_t1_until_it_has_landed() {
        let log = |t1: bool| if t1 { "# Changelog\n\n## Unreleased\n- **T1** `chore` Set up the project: done.\n" } else { "# Changelog\n\n## Unreleased\n- **T1** dropped: not needed.\n" };
        let open = "## Open items\n- **T2** `feat` two\n\n### M1 v1\nGoal: g.\n- **T1** `chore` Set up\n- **T3** `feat` three\n\n## Parked\n";
        // T1 not landed: it is taken although it sits below T2.
        assert_eq!(next_to_build(open, "# Changelog\n", &[]).unwrap().id, "T1");
        assert!(next_to_build(open, "# Changelog\n", &["T1".into()]).is_none(), "in flight: nothing else");
        let waiting = open.replace("- **T1** `chore` Set up\n", "- **T1** `chore` Set up\n  Question: q?\n");
        assert!(next_to_build(&waiting, "# Changelog\n", &[]).is_none(), "T1 waits: nothing is taken");
        assert_eq!(next_to_build(&waiting.replace("q?\n", "q?\n  Answer: a\n"), "", &[]).unwrap().id, "T1");
        // T1 landed: gone from the backlog, in the changelog. Then file order.
        let landed = open.replace("- **T1** `chore` Set up\n", "");
        assert!(t1_landed(&landed, log(true)));
        assert_eq!(next_to_build(&landed, log(true), &[]).unwrap().id, "T2");
        assert_eq!(next_to_build(&landed, log(true), &["T2".into()]).unwrap().id, "T3");
        // A dropped T1 has not landed; T1 in neither file is not taken either.
        assert!(!t1_landed(&landed, log(false)));
        assert!(next_to_build(&landed, log(false), &[]).is_none());
        // Waiting items are skipped.
        let skip = landed.replace("- **T2** `feat` two\n", "- **T2** `feat` two\n  Question: q?\n");
        assert_eq!(next_to_build(&skip, log(true), &[]).unwrap().id, "T3");
        assert_eq!(count_inbox("## Inbox\n- **T7** `bug` x y z\n- **T8** `bug` x y z\n\n## Open items\n"), 2);
    }

    #[test]
    fn count_open_fixtures() {
        assert_eq!(count_open(DOCTORS), 8);
        assert_eq!(count_open(BATON), 5);
        assert_eq!(count_open(RECORDS), 16);
        assert_eq!(count_open(DUET), 0);
    }

    #[test]
    fn find_item_basics() {
        let it = find_item(DOCTORS, "t22").unwrap();
        assert_eq!(it.id, "T22");
        assert_eq!(it.item_type.as_deref(), Some("chore"));
        assert_eq!(it.section, "Open items");
        assert_eq!(it.text, "Clinic email and accessibility contact");
        assert_eq!(it.span, 4);
        assert_eq!(lines(DOCTORS)[it.line], "- **T22** `chore` Clinic email and accessibility contact");
        assert!(it.extra[0].starts_with("  `check:launch`"));
        assert_eq!(last_question(&it), "Which email should the clinic and the accessibility contact use, and is Ory the accessibility contact?");
        assert!(is_waiting(&it));
        assert!(find_item(RECORDS, "T18").is_none(), "an Inbox item is not live");
        assert!(find_item(RECORDS, "T21").is_none(), "a Parked item is not live");
        assert!(find_item(DOCTORS, "nope").is_none());
    }

    #[test]
    fn find_item_continuation() {
        let src = "## Open items\n- **T1** `bug` one\n  more\n  Done when: x.\n  Question: why?\nprose\n- **T2** two\n";
        let it = find_item(src, "T1").unwrap();
        assert_eq!(it.span, 4);
        assert_eq!(it.extra, vec!["  more", "  Done when: x.", "  Question: why?"]);
        let b = find_item(src, "T2").unwrap();
        assert_eq!(b.item_type, None);
        assert_eq!(b.text, "two");
    }

    #[test]
    fn where_is_finds_every_section() {
        let src = "# Backlog\n\n## Inbox\n- **T1** `bug` a\n## Open items\n- **T2** `bug` b\n\n### M1 v1\nGoal: g.\n- **T3** `bug` c\n## Parked\n- **T4** `bug` e\n";
        let at = |id: &str| where_is(src, id).map(|(p, _)| p);
        assert_eq!(at("t1"), Some(Place::Inbox));
        assert_eq!(at("T2"), Some(Place::Open));
        assert_eq!(at("T3"), Some(Place::Open));
        assert_eq!(at("T4"), Some(Place::Parked));
        assert_eq!(at("T9"), None);
        assert_eq!(at("M1"), None, "a milestone is not an item");
    }

    #[test]
    fn needs_input_items_are_the_open_items_with_an_unanswered_question() {
        let src = "## Open items\n- **T1** b\n  Question: q1\n  Answer: a1\n  Question: q2 \n- **T2** e\n  Question: only\n- **T3** done\n  Question: q\n  Answer: a\n- note\n";
        assert_eq!(needs_input_items(src), vec![("T1".to_string(), "q2".to_string()), ("T2".to_string(), "only".to_string())]);
        assert!(needs_input_items("## Open items\n- **T1** b\n").is_empty());
        let waiting: Vec<String> = needs_input_items(RECORDS).into_iter().map(|(id, _)| id).collect();
        assert_eq!(waiting, ["T2", "T4", "T7", "T10", "T13", "T14", "T15", "T16", "T17"].map(String::from));
        // A question under Parked or Inbox is not asked.
        assert!(needs_input_items("## Parked\n- **T1** b\n  Question: q\n").is_empty());
    }

    #[test]
    fn first_open_item_is_first_in_file_order() {
        // The items with no milestone come before the first milestone.
        assert_eq!(first_open_item(DOCTORS, &[]).unwrap().id, "T23", "T22 waits for an answer");
        assert_eq!(first_open_item(BATON, &[]).unwrap().id, "T6");
        assert_eq!(first_open_item(RECORDS, &[]).unwrap().id, "T3", "T2 waits for an answer");
        assert!(first_open_item(DUET, &[]).is_none());
        assert!(first_open_item("## Inbox\n- **T1** raw\n", &[]).is_none());
    }

    #[test]
    fn first_open_skips_items_without_id_and_waiting_ones() {
        let src = "## Open items\n- note\n- **T1** x\n  Question: q?\n- **T2** y\n  Question: q?\n  Answer: a.\n";
        assert_eq!(first_open_item(src, &[]).unwrap().id, "T2");
    }

    #[test]
    fn first_open_skips_items_in_flight() {
        let src = "## Open items\n- **T1** x\n- **T2** y\n- **T3** z\n";
        assert_eq!(first_open_item(src, &["t1".into()]).unwrap().id, "T2", "any case");
        assert_eq!(first_open_item(src, &["T1".into(), "T2".into()]).unwrap().id, "T3");
        assert!(first_open_item(src, &["T1".into(), "T2".into(), "T3".into()]).is_none());
    }

    #[test]
    fn remove_matches_original_minus_lines() {
        let out = remove_item(RECORDS, "T9").unwrap();
        let mut want: Vec<&str> = lines(RECORDS);
        let at = want.iter().position(|l| l.starts_with("- **T9**")).unwrap();
        want.drain(at..at + 3);
        assert_eq!(out, want.join("\n"));
    }

    #[test]
    fn remove_finds_inbox_and_parked_items_too() {
        assert!(!remove_item(RECORDS, "T18").unwrap().contains("**T18**"));
        assert!(!remove_item(RECORDS, "T22").unwrap().contains("**T22**"));
    }

    #[test]
    fn remove_missing_is_error() {
        assert!(remove_item(RECORDS, "T99").is_err());
    }

    #[test]
    fn remove_only_item_between_blanks_keeps_one_blank() {
        let src = "## Open items\n\n- **T1** x\n\n## Parked\n";
        assert_eq!(remove_item(src, "T1").unwrap(), "## Open items\n\n## Parked\n");
    }

    #[test]
    fn remove_takes_continuation_lines() {
        let src = "## Open items\n- **T1** x\n  Question: q\n- **T2** y\n";
        assert_eq!(remove_item(src, "T1").unwrap(), "## Open items\n- **T2** y\n");
    }

    #[test]
    fn add_note_keeps_the_item_in_place() {
        let out = add_note(DOCTORS, "t23", "Question: which\ntext?").unwrap();
        let it = find_item(&out, "T23").unwrap();
        assert_eq!(it.extra.last().unwrap(), "  Question: which text?");
        assert_eq!(it.line, find_item(DOCTORS, "T23").unwrap().line);
        assert_eq!(lines(&out).len(), lines(DOCTORS).len() + 1);
        assert_eq!(remove_lines_of(&out, "  Question: which text?"), DOCTORS);
        // Then the answer goes under the question.
        let answered = add_note(&out, "T23", "Answer: yes").unwrap();
        let it = find_item(&answered, "T23").unwrap();
        assert_eq!(&it.extra[it.extra.len() - 2..], ["  Question: which text?", "  Answer: yes"]);
        assert!(!is_waiting(&it));
        assert!(add_note(DOCTORS, "T99", "Answer: x").is_err());
        assert_eq!(add_note(DOCTORS, "T23", " \n ").unwrap(), DOCTORS);
    }

    #[test]
    fn answer_goes_under_the_last_question_and_changes_nothing_else() {
        let src = "## Open items\n- **T1** `feat` one\n  Done when: x\n  Question: q1\n  Answer: a1\n  Question: q2\n  Note: tail\n- **T2** two\n\n## Parked\n- **T3** three\n  Question: parked q\n";
        let out = answer_item(src, "t1", "Blue\nplease").unwrap();
        let want = src.replace("  Question: q2\n", "  Question: q2\n  Answer: Blue please\n");
        assert_eq!(out, want);
        let it = find_item(&out, "T1").unwrap();
        assert!(!is_waiting(&it));
        assert_eq!(first_open_item(&out, &[]).unwrap().id, "T1");
        // Already answered, empty, unknown, or not in Open items: no change.
        assert!(answer_item(&out, "T1", "again").is_err());
        assert!(answer_item(src, "T1", " ").is_err());
        assert!(answer_item(src, "T2", "x").is_err());
        assert!(answer_item(src, "T3", "x").is_err());
        assert!(answer_item(src, "T9", "x").is_err());
        // A second question makes it wait again, and it is skipped by the runner.
        let again = add_note(&out, "T1", "Question: q3").unwrap();
        assert!(is_waiting(&find_item(&again, "T1").unwrap()));
        assert_eq!(first_open_item(&again, &[]).unwrap().id, "T2");
        assert_eq!(needs_input_items(&again), vec![("T1".to_string(), "q3".to_string())]);
    }

    fn remove_lines_of(src: &str, line: &str) -> String {
        let mut l = lines(src);
        let at = l.iter().position(|x| *x == line).unwrap();
        l.remove(at);
        l.join("\n")
    }

    #[test]
    fn move_to_open_goes_to_the_end_of_the_items_with_no_milestone() {
        let out = move_item(DOCTORS, "T21", "Open items");
        assert!(out.is_err(), "no such item");
        let out = move_item(RECORDS, "T18", "Open items").unwrap();
        // Record player has no items above M1, so the item lands right under the heading, above M1.
        let l = lines(&out);
        let at = l.iter().position(|x| *x == "## Open items").unwrap();
        assert!(l[at + 1].starts_with("- **T18**"), "the file puts items right under their heading");
        let m = l.iter().position(|x| *x == "### M1 v1").unwrap();
        assert!(at + 1 < m);
        assert_eq!(find_item(&out, "T18").unwrap().section, "Open items");
        assert_eq!(count_open(&out), 17);

        let out = move_item(DOCTORS, "T22", "Parked").unwrap();
        let back = move_item(&out, "T22", "Open items").unwrap();
        assert_eq!(first_open_item(&back, &[]).map(|i| i.id), Some("T23".into()));
        let ids: Vec<String> = needs_input_items(&back).into_iter().map(|(i, _)| i).collect();
        assert_eq!(ids, vec!["T22", "T8", "T5", "T6"], "T22 still asks");
        let l = lines(&back);
        let t22 = l.iter().position(|x| x.starts_with("- **T22**")).unwrap();
        let t25 = l.iter().position(|x| x.starts_with("- **T25**")).unwrap();
        assert!(t25 < t22, "after the last item with no milestone");
        assert!(t22 < l.iter().position(|x| *x == "### M2 Built on Glaze").unwrap());
    }

    #[test]
    fn move_round_trips_between_open_and_parked() {
        let there = move_item(RECORDS, "T17", "Parked").unwrap();
        assert_eq!(where_is(&there, "T17").unwrap().0, Place::Parked);
        let l = lines(&there);
        let last = l.iter().rposition(|x| x.starts_with("- **")).unwrap();
        assert!(l[last].starts_with("- **T17**"), "at the end of Parked");
        assert_eq!(count_open(&there), 15);
    }

    #[test]
    fn move_into_an_empty_parked_keeps_the_blank_after_the_heading_like_the_file() {
        let out = move_item(BATON, "T10", "Parked").unwrap();
        let l = lines(&out);
        let at = l.iter().position(|x| *x == "## Parked").unwrap();
        // Baton's items sit right under their heading.
        assert!(l[at + 1].starts_with("- **T10**"));
        let removed = remove_item(&out, "T10").unwrap();
        assert!(removed.ends_with("## Parked\n"), "{removed:?}");
    }

    #[test]
    fn missing_section_created_before_the_next_one() {
        let src = "# Backlog\n\n## Inbox\n- **T1** a\n\n## Parked\n";
        let out = move_item(src, "T1", "Open items").unwrap();
        assert_eq!(out, "# Backlog\n\n## Inbox\n\n## Open items\n\n- **T1** a\n\n## Parked\n");
    }

    #[test]
    fn missing_section_at_end_of_file() {
        let src = "## Open items\n- **T1** a\n- **T2** b\n";
        let out = move_item(src, "T1", "Parked").unwrap();
        assert_eq!(out, "## Open items\n- **T2** b\n\n## Parked\n- **T1** a\n");
        let nonl = "## Open items\n- **T1** a\n- **T2** b";
        let out = move_item(nonl, "T1", "Parked").unwrap();
        assert_eq!(out, "## Open items\n- **T2** b\n\n## Parked\n- **T1** a");
    }

    #[test]
    fn insert_into_empty_existing_section() {
        let src = "## Open items\n\n- **T1** a\n- **T2** b\n\n## Parked\n\n## Inbox\n";
        let out = move_item(src, "T1", "Parked").unwrap();
        assert_eq!(out, "## Open items\n\n- **T2** b\n\n## Parked\n\n- **T1** a\n\n## Inbox\n");
        let src = "## Open items\n- **T1** a\n- **T2** b\n\n## Parked\n\n## Inbox\n";
        let out = move_item(src, "T1", "Parked").unwrap();
        assert_eq!(out, "## Open items\n- **T2** b\n\n## Parked\n- **T1** a\n\n## Inbox\n");
    }

    #[test]
    fn crlf_is_kept() {
        let src = DOCTORS.replace('\n', "\r\n");
        let out = add_note(&src, "T23", "Question: q?").unwrap();
        assert!(!out.replace("\r\n", "").contains('\n'), "no bare LF");
        assert!(out.contains("  Question: q?\r\n"));
        let moved = move_item(&src, "T22", "Parked").unwrap();
        assert_eq!(moved.replace("\r\n", "\n"), move_item(DOCTORS, "T22", "Parked").unwrap());
        let rm = remove_item(&src, "T25").unwrap();
        assert_eq!(rm.replace("\r\n", "\n"), remove_item(DOCTORS, "T25").unwrap());
        let log = BATON_LOG.replace('\n', "\r\n");
        let out = add_changelog_line(&log, "- **T11** `bug` x: y.");
        assert!(out.contains("## Unreleased\r\n- **T11** `bug` x: y.\r\n- **T5**"));
        assert!(!out.replace("\r\n", "").contains('\n'));
        let h = set_header_field("---\r\nnext: a\r\n---\r\nbody\r\n", "next", "b");
        assert_eq!(h, "---\r\nnext: b\r\n---\r\nbody\r\n");
    }

    #[test]
    fn fenced_code_is_ignored() {
        let src = "## Open items\n```\n- **T1** fake\n## Parked\n```\n- **T2** real\n~~~\n- **T3** fake\n~~~\n";
        assert_eq!(count_open(src), 1);
        assert!(find_item(src, "T1").is_none());
        assert!(find_item(src, "T3").is_none());
        assert_eq!(first_open_item(src, &[]).unwrap().id, "T2");
    }

    #[test]
    fn changelog_fixture_gets_the_line_first_under_unreleased() {
        let out = add_changelog_line(BATON_LOG, "- **T11** `bug` Fixed: it works.");
        let l = lines(&out);
        let at = l.iter().position(|x| *x == "## Unreleased").unwrap();
        assert_eq!(l[at + 1], "- **T11** `bug` Fixed: it works.");
        assert!(l[at + 2].starts_with("- **T5**"));
        assert_eq!(l.len(), lines(BATON_LOG).len() + 1);
        // Adding again goes first under the heading.
        let twice = add_changelog_line(&out, "- **T12** dropped: no.");
        assert_eq!(lines(&twice)[at + 1], "- **T12** dropped: no.");
        assert_eq!(lines(&twice)[at + 2], "- **T11** `bug` Fixed: it works.");
        // An empty Unreleased followed by a version heading keeps a blank line before the heading.
        let empty = add_changelog_line(DUET_LOG, "- **T9** `bug` Fixed: it works.");
        assert_eq!(empty, DUET_LOG.replace("## Unreleased\n\n", "## Unreleased\n\n- **T9** `bug` Fixed: it works.\n\n"));
    }

    #[test]
    fn changelog_with_unreleased_adds_first_entry() {
        let src = "# Changelog\n\n## Unreleased\n\n- **A1** a\n\n## 1.0\n\n- **A0** z\n";
        assert_eq!(
            add_changelog_line(src, "- **B1** b"),
            "# Changelog\n\n## Unreleased\n\n- **B1** b\n- **A1** a\n\n## 1.0\n\n- **A0** z\n"
        );
        let tight = "## Unreleased\n- **A1** a\n## 1.0\n";
        assert_eq!(add_changelog_line(tight, "- **B1** b"), "## Unreleased\n- **B1** b\n- **A1** a\n## 1.0\n");
        let empty = "## Unreleased\n\n## 1.0\n- **A0** z\n";
        assert_eq!(add_changelog_line(empty, "- **B1** b"), "## Unreleased\n\n- **B1** b\n\n## 1.0\n- **A0** z\n");
        // A heading inside a fence does not count.
        let fenced = "```\n## Unreleased\n```\n## 1.0\n- **A0** z\n";
        assert_eq!(
            add_changelog_line(fenced, "- **B1** b"),
            "```\n## Unreleased\n```\n## Unreleased\n\n- **B1** b\n\n## 1.0\n- **A0** z\n"
        );
    }

    #[test]
    fn changelog_with_only_version_or_date_headings() {
        let src = "# Changelog\n\n## 1.1 (2026-12-01)\n\n- **A1** a\n\n## 1.0\n\n- **A0** z\n";
        assert_eq!(
            add_changelog_line(src, "- **B1** b"),
            "# Changelog\n\n## Unreleased\n\n- **B1** b\n\n## 1.1 (2026-12-01)\n\n- **A1** a\n\n## 1.0\n\n- **A0** z\n"
        );
    }

    #[test]
    fn changelog_with_entries_and_no_headings() {
        assert_eq!(
            add_changelog_line("# Changelog\n\n- **A1** a\n- **A0** z\n", "- **B1** b"),
            "# Changelog\n\n## Unreleased\n\n- **B1** b\n\n- **A1** a\n- **A0** z\n"
        );
        assert_eq!(
            add_changelog_line("- **A1** a", "- **B1** b"),
            "## Unreleased\n\n- **B1** b\n\n- **A1** a"
        );
    }

    #[test]
    fn changelog_empty_or_title_only() {
        assert_eq!(add_changelog_line("", "- **A1** x"), "## Unreleased\n\n- **A1** x\n");
        assert_eq!(add_changelog_line("# Changelog\n", "- **A1** x"), "# Changelog\n\n## Unreleased\n\n- **A1** x\n");
        assert_eq!(add_changelog_line("# Changelog", "- **A1** x"), "# Changelog\n\n## Unreleased\n\n- **A1** x");
        assert_eq!(add_changelog_line("# Changelog\n\n", "- **A1** x"), "# Changelog\n\n## Unreleased\n\n- **A1** x\n");
        assert_eq!(
            add_changelog_line("```\n- **A**\n```\n", "- **B** y"),
            "```\n- **A**\n```\n\n## Unreleased\n\n- **B** y\n"
        );
    }

    #[test]
    fn header_replace_with_quoted_values() {
        let src = "---\nname: \"Duet: the app\"\nnext: 'old: value'\nversion: 1\n---\n\n# Body\nnext: not header\n";
        let out = set_header_field(src, "next", "\"B2: list\"");
        assert_eq!(
            out,
            "---\nname: \"Duet: the app\"\nnext: \"B2: list\"\nversion: 1\n---\n\n# Body\nnext: not header\n"
        );
        // A key that only starts the same way is not matched.
        let out = set_header_field("---\nnext_step: a\n---\n", "next", "x");
        assert_eq!(out, "---\nnext_step: a\nnext: x\n---\n");
    }

    #[test]
    fn version_in_the_header() {
        let c = "---\nname: Demo\nversion: 1.0\n---\nversion: body\n";
        assert_eq!(header_field(c, "version").as_deref(), Some("1.0"));
        assert_eq!(header_field(c, "open"), None);
        assert_eq!(header_field("no header", "version"), None);
    }

    #[test]
    fn header_add_missing_and_no_header() {
        assert_eq!(set_header_field("---\na: 1\n---\nbody", "open", "3"), "---\na: 1\nopen: 3\n---\nbody");
        let plain = "# Title\nnext: x\n";
        assert_eq!(set_header_field(plain, "next", "y"), plain);
        let unclosed = "---\na: 1\n";
        assert_eq!(set_header_field(unclosed, "a", "2"), unclosed);
    }

    #[test]
    fn no_final_newline_is_kept() {
        let src = "## Open items\n- **T1** a\n- **T2** b";
        assert_eq!(remove_item(src, "T2").unwrap(), "## Open items\n- **T1** a");
        assert_eq!(remove_item(src, "T1").unwrap(), "## Open items\n- **T2** b");
    }

    #[test]
    fn milestone_finishes_with_its_last_item() {
        let src = "# Backlog\n\n## Open items\n- **T9** `bug` above\n  x\n  Done when: y.\n\n### M1 v1\nGoal: one.\n- **T1** `bug` a\n  x\n  Done when: y.\n- **T2** `bug` b\n  x\n  Done when: y.\n\n### M2 Next\nGoal: two.\n- **T3** `bug` c\n  x\n  Done when: y.\n\n## Parked\n";
        assert_eq!(finished_milestone(src, "T1"), None, "T2 is left");
        let left = remove_item(src, "T2").unwrap();
        assert_eq!(finished_milestone(&left, "T1").as_deref(), Some("M1"));
        assert_eq!(finished_milestone(src, "T3").as_deref(), Some("M2"), "its milestone has no other item");
        assert_eq!(finished_milestone(src, "T9"), None, "no milestone");
        let done = remove_item(&left, "T1").unwrap();
        let out = remove_milestone(&done, "M1");
        assert_eq!(
            out,
            "# Backlog\n\n## Open items\n- **T9** `bug` above\n  x\n  Done when: y.\n\n### M2 Next\nGoal: two.\n- **T3** `bug` c\n  x\n  Done when: y.\n\n## Parked\n"
        );
        assert_eq!(remove_milestone(&left, "M9"), left);
    }

    #[test]
    fn milestones_of_the_fixtures() {
        for (name, src) in ALL {
            let d = Doc::new(src);
            let heads = lines(src).into_iter().filter(|l| l.starts_with("### ")).count();
            let ms = milestones(&d);
            assert_eq!(ms.len(), heads, "{name}");
            assert!(ms.iter().all(|m| m.span == 2), "{name}: every milestone has its Goal line");
        }
        assert_eq!(finished_milestone(BATON, "T6"), None);
        assert_eq!(milestone_of(&Doc::new(DOCTORS), find_item(DOCTORS, "T8").unwrap().line).as_deref(), Some("M3"));
        assert_eq!(milestone_of(&Doc::new(DOCTORS), find_item(DOCTORS, "T25").unwrap().line), None);
    }

    #[test]
    fn minor_version_steps() {
        assert_eq!(next_minor("0.1").as_deref(), Some("0.2"));
        assert_eq!(next_minor("1.9").as_deref(), Some("1.10"));
        assert_eq!(next_minor("1"), None);
        assert_eq!(next_minor(""), None);
    }

    #[test]
    fn version_after_a_milestone() {
        assert_eq!(version_after("M1", "0.1").as_deref(), Some("1.0"));
        assert_eq!(version_after("M1", "0.4").as_deref(), Some("1.0"));
        assert_eq!(version_after("M2", "1.0").as_deref(), Some("1.1"));
        assert_eq!(version_after("M3", "1.9").as_deref(), Some("1.10"));
        assert_eq!(version_after("M4", "1.10").as_deref(), Some("1.11"));
        assert_eq!(version_after("M2", "1.99").as_deref(), Some("1.100"));
        assert_eq!(version_after("M2", "x"), None);
    }

    #[test]
    fn empty_milestones_are_closed() {
        let src = "# Backlog\n\n## Open items\n- **T9** `bug` above\n  x\n  Done when: y.\n\n### M1 v1\nGoal: one.\n\n### M2 Next\nGoal: two.\n- **T3** `bug` c\n  x\n  Done when: y.\n\n## Parked\n";
        assert_eq!(empty_milestones(src), vec!["M1".to_string()]);
        let (b, c, k) = close_empty_milestones(src, "# Changelog\n\n## Unreleased\n\n- **T1** a\n", "---\nname: X\nversion: 0.1\n---\n", "2026-12-10").unwrap();
        assert!(!b.contains("M1 v1") && b.contains("### M2 Next") && b.contains("T9"));
        assert!(c.contains("## Unreleased\n\n## 1.0 (2026-12-10)"));
        assert!(k.contains("version: 1.0"));
        assert!(close_empty_milestones(&b, &c, &k, "d").is_none());
    }

    #[test]
    fn changelog_release_renames_unreleased() {
        let src = "# Changelog\n\n## Unreleased\n\n- **A1** a\n\n## 0.1 (2026-12-01)\n\n- **A0** z\n";
        assert_eq!(
            release_changelog(src, "0.2", "2026-12-06"),
            "# Changelog\n\n## Unreleased\n\n## 0.2 (2026-12-06)\n\n- **A1** a\n\n## 0.1 (2026-12-01)\n\n- **A0** z\n"
        );
        assert_eq!(release_changelog("# Changelog\n", "0.2", "d"), "# Changelog\n");
    }

    #[test]
    fn manifests_get_the_version() {
        let pkg = "{\n  \"name\": \"x\",\n  \"version\": \"0.1.0\",\n  \"deps\": { \"version\": \"1.0.0\" }\n}\n";
        assert_eq!(
            set_manifest_version("package.json", pkg, "0.2.0", "x"),
            "{\n  \"name\": \"x\",\n  \"version\": \"0.2.0\",\n  \"deps\": { \"version\": \"1.0.0\" }\n}\n"
        );
        let lock = "{\n  \"version\": \"0.1.0\",\n  \"packages\": {\n    \"\": {\n      \"version\": \"0.1.0\"\n    },\n    \"node_modules/a\": {\n      \"version\": \"3.0.0\"\n    }\n  }\n}\n";
        let out = set_manifest_version("package-lock.json", lock, "0.2.0", "x");
        assert_eq!(out.matches("0.2.0").count(), 2);
        assert!(out.contains("\"3.0.0\""));
        let cargo = "[package]\nname = \"x\"\nversion = \"0.1.0\"\n\n[dependencies]\na = { version = \"1.0\" }\n";
        assert_eq!(
            set_manifest_version("Cargo.toml", cargo, "0.2.0", "x"),
            "[package]\nname = \"x\"\nversion = \"0.2.0\"\n\n[dependencies]\na = { version = \"1.0\" }\n"
        );
        let cl = "[[package]]\nname = \"a\"\nversion = \"1.0.0\"\n\n[[package]]\nname = \"x\"\nversion = \"0.1.0\"\n";
        assert_eq!(
            set_manifest_version("Cargo.lock", cl, "0.2.0", "x"),
            "[[package]]\nname = \"a\"\nversion = \"1.0.0\"\n\n[[package]]\nname = \"x\"\nversion = \"0.2.0\"\n"
        );
        assert_eq!(set_manifest_version("README.md", "version \"0.1.0\"", "0.2.0", "x"), "version \"0.1.0\"");
    }

    #[test]
    fn unknown_section_is_error() {
        assert!(move_item(RECORDS, "T17", "Nowhere").is_err());
    }
}
