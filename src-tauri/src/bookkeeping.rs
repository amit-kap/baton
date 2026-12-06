//! Line-preserving edits of a project's `backlog.md`, `changelog.md` and
//! concept header, for the agent runner.
//!
//! Every function splices only the affected lines. Prose, other sections,
//! blank lines, the line ending style (LF or CRLF) and the final newline
//! (or its absence) are left byte for byte as they were. This mirrors
//! `src/lib/backlog.ts`.

const K_OPEN: usize = 1;
const K_WIP: usize = 2;
const K_NEEDS: usize = 3;

/// An item in Open items, In progress or Needs input.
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

/// An item ID: one to three capital letters, digits, an optional lowercase letter.
pub fn is_id(s: &str) -> bool {
    let letters = s.chars().take_while(|c| c.is_ascii_uppercase()).count();
    if !(1..=3).contains(&letters) {
        return false;
    }
    let rest = &s[letters..];
    let digits = rest.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits == 0 {
        return false;
    }
    let tail = &rest[digits..];
    tail.is_empty() || (tail.len() == 1 && tail.chars().all(|c| c.is_ascii_lowercase()))
}

/// `- [ ] **ID** \`type\` text`. The checkbox, ID and type are optional.
fn parse_item(raw: &str) -> Option<ParsedItem> {
    let mut chars = raw.chars();
    let first = chars.next()?;
    if !matches!(first, '-' | '*' | '+') || chars.next() != Some(' ') {
        return None;
    }
    let mut rest = &raw[2..];
    for cb in ["[ ] ", "[x] ", "[X] "] {
        if let Some(r) = rest.strip_prefix(cb) {
            rest = r;
            break;
        }
    }
    let mut id = None;
    let mut item_type = None;
    if let Some(r) = rest.strip_prefix("**") {
        if let Some(end) = r.find('*') {
            let after = &r[end..];
            // Only a real ID (`U22`, `C24b`) is an ID; other bold text stays in the text.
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
        "inbox" => Some(0),
        "open items" | "open" => Some(1),
        "in progress" | "wip" => Some(2),
        "needs input" => Some(3),
        "parked" => Some(4),
        "milestones" => Some(5),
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

    /// Items of the kinds the runner works on, first section of each kind.
    fn live_items(&self) -> Vec<(&Section, Entry)> {
        let mut out = Vec::new();
        for kind in [K_OPEN, K_WIP, K_NEEDS] {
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
        for kind in 0..4 {
            if let Some(s) = self.section_of(kind) {
                cards.extend(self.items_in(s).iter().map(|e| e.line));
            }
        }
        for c in cards {
            if c > 0 && self.lines[c - 1].starts_with('#') {
                return false;
            }
            let mut j = c as isize - 1;
            while j >= 0 && is_blank(self.lines[j as usize]) {
                j -= 1;
            }
            if j < c as isize - 1 && j >= 0 && self.lines[j as usize].starts_with('#') {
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

/// The item with this ID in Open items, In progress or Needs input.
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
    Wip,
    NeedsInput,
    Parked,
    Other,
}

/// The item with this ID in any known section, and which one.
pub fn where_is(src: &str, id: &str) -> Option<(Place, Item)> {
    let d = Doc::new(src);
    for s in d.sections.iter().filter(|s| s.kind.is_some()) {
        for e in d.items_in(s) {
            if e.parsed.id.as_deref().is_some_and(|eid| same_id(eid, id)) {
                let place = match s.kind {
                    Some(0) => Place::Inbox,
                    Some(K_OPEN) => Place::Open,
                    Some(K_WIP) => Place::Wip,
                    Some(K_NEEDS) => Place::NeedsInput,
                    Some(4) => Place::Parked,
                    _ => Place::Other,
                };
                return Some((place, d.make_item(s, &e)));
            }
        }
    }
    None
}

/// The text of the last `- Question:` continuation line of an item ("" if none).
pub fn last_question(item: &Item) -> String {
    item.extra
        .iter()
        .rev()
        .find_map(|l| l.trim().strip_prefix("- Question:").map(|q| q.trim().to_string()))
        .unwrap_or_default()
}

/// The items with an ID in Needs input, each with its last question, in file order.
pub fn needs_input_items(src: &str) -> Vec<(String, String)> {
    let d = Doc::new(src);
    let Some(s) = d.section_of(K_NEEDS) else { return Vec::new() };
    d.items_in(s)
        .iter()
        .filter(|e| e.parsed.id.is_some())
        .map(|e| {
            let it = d.make_item(s, e);
            (it.id.clone(), last_question(&it))
        })
        .collect()
}

/// The first item with an ID in Open items, in file order (any group),
/// skipping the IDs in `busy` (items already in flight).
pub fn first_open_item(src: &str, busy: &[String]) -> Option<Item> {
    let d = Doc::new(src);
    let s = d.section_of(K_OPEN)?;
    for e in d.items_in(s) {
        if let Some(id) = &e.parsed.id {
            if !busy.iter().any(|b| same_id(b, id)) {
                return Some(d.make_item(s, &e));
            }
        }
    }
    None
}

/// Number of items with an ID in Open items, In progress and Needs input.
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

fn find_or_err(d: &Doc, id: &str) -> Result<Item, String> {
    for (s, e) in d.live_items() {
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

/// Move an item to `section`. `Open items` takes it as the first item (so it
/// is picked next); other sections take it at the end of their items.
/// `note`, when given, is added as one continuation line `  - {note}`.
pub fn move_item(src: &str, id: &str, section: &str, note: Option<&str>) -> Result<String, String> {
    let kind = section_kind(section).ok_or_else(|| format!("unknown section {}", section))?;
    let d = Doc::new(src);
    let it = find_or_err(&d, id)?;
    let mut item: Vec<String> = d.lines[it.line..it.line + it.span].iter().map(|s| s.to_string()).collect();
    if let Some(n) = note {
        let n = one_line(n);
        if !n.is_empty() {
            item.push(format!("  - {}", n));
        }
    }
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

    let entries = d.items_in(s);
    if !entries.is_empty() {
        if kind == K_OPEN {
            return (entries[0].line, item.to_vec());
        }
        let last = entries.last().unwrap();
        return (last.line + last.span, item.to_vec());
    }

    // Empty section: after its heading (or last `###` group heading).
    let mut start = s.start;
    for i in s.start + 1..s.end {
        if !d.fenced[i] && lines[i].starts_with("###") {
            start = i;
        }
    }
    let mut j = s.end - 1;
    while j > start && is_blank(lines[j]) {
        j -= 1;
    }
    let after_heading = j == start;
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

/// The concept's `version:` with its build number set to `build`:
/// "1.2 (build 148)", or "build 148" for a tool with no version of its own.
pub fn with_build(version: &str, build: u64) -> String {
    let v = version.trim().trim_matches(|c| c == '"' || c == '\'');
    let base = match v.find("(build") {
        Some(at) => v[..at].trim(),
        None if v.starts_with("build") => "",
        None => v,
    };
    if base.is_empty() {
        format!("build {build}")
    } else {
        format!("{base} (build {build})")
    }
}

// -------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    const DUET: &str = include_str!("../../fixtures/projects/duet/backlog.md");
    const DUET_LOG: &str = include_str!("../../fixtures/projects/duet/changelog.md");
    const BATON: &str = include_str!("../../fixtures/projects/baton/backlog.md");

    fn lines(s: &str) -> Vec<&str> {
        s.split('\n').collect()
    }

    #[test]
    fn only_real_ids_are_ids() {
        let p = parse_item("- [ ] **U22** `bug` text").unwrap();
        assert_eq!((p.id.as_deref(), p.item_type.as_deref(), p.text.as_str()), (Some("U22"), Some("bug"), "text"));
        assert_eq!(parse_item("- **C24b** `ux` x").unwrap().id.as_deref(), Some("C24b"));
        let p = parse_item("- **Clinic merged into Landing** `ux` text").unwrap();
        assert_eq!((p.id, p.item_type), (None, None));
        assert_eq!(p.text, "**Clinic merged into Landing** `ux` text");
        for bad in ["**ABCD1**", "**u1**", "**U**", "**U1ab**"] {
            assert_eq!(parse_item(&format!("- {bad} x")).unwrap().id, None, "{bad}");
        }
    }

    #[test]
    fn count_open_duet() {
        assert_eq!(count_open(DUET), 11);
    }

    #[test]
    fn count_open_baton() {
        assert_eq!(count_open(BATON), 6);
    }

    #[test]
    fn find_item_basics() {
        let it = find_item(DUET, "u22").unwrap();
        assert_eq!(it.id, "U22");
        assert_eq!(it.item_type.as_deref(), Some("bug"));
        assert_eq!(it.section, "Open items");
        assert!(it.text.starts_with("The gradient editor's stop handles"));
        assert_eq!(it.span, 1);
        assert_eq!(lines(DUET)[it.line].starts_with("- [ ] **U22**"), true);
        assert!(find_item(DUET, "L1").is_none(), "milestones are not searched");
        assert!(find_item(DUET, "nope").is_none());
    }

    #[test]
    fn find_item_continuation() {
        let src = "## Open items\n- [ ] **A1** `bug` one\n  more\n  - Question: why?\nprose\n- [ ] **A2** two\n";
        let it = find_item(src, "A1").unwrap();
        assert_eq!(it.span, 3);
        assert_eq!(it.extra, vec!["  more", "  - Question: why?"]);
        let b = find_item(src, "A2").unwrap();
        assert_eq!(b.item_type, None);
        assert_eq!(b.text, "two");
    }

    #[test]
    fn where_is_finds_every_section() {
        let src = "## Inbox\n- [ ] **I1** a\n## Open items\n- [ ] **O1** b\n## In progress\n- [ ] **W1** c\n## Needs input\n- [ ] **N1** d\n  - Question: q1\n  - Question: q2 \n## Parked\n- [ ] **P1** e\n## Milestones\n- **M1** f\n";
        let at = |id: &str| where_is(src, id).map(|(p, _)| p);
        assert_eq!(at("i1"), Some(Place::Inbox));
        assert_eq!(at("O1"), Some(Place::Open));
        assert_eq!(at("W1"), Some(Place::Wip));
        assert_eq!(at("N1"), Some(Place::NeedsInput));
        assert_eq!(at("P1"), Some(Place::Parked));
        assert_eq!(at("M1"), Some(Place::Other));
        assert_eq!(at("Z9"), None);
    }

    #[test]
    fn needs_input_items_have_their_last_question() {
        let src = "## Open items\n- [ ] **O1** b\n## Needs input\n- [ ] **N1** d\n  - Question: q1\n  - Question: q2 \n- [ ] **N2** e\n- note\n";
        assert_eq!(needs_input_items(src), vec![("N1".to_string(), "q2".to_string()), ("N2".to_string(), String::new())]);
        assert!(needs_input_items("## Open items\n- [ ] **O1** b\n").is_empty());
    }

    #[test]
    fn first_open_item_is_first_in_file_order() {
        assert_eq!(first_open_item(DUET, &[]).unwrap().id, "U22");
        assert_eq!(first_open_item(BATON, &[]).unwrap().id, "B1");
        assert!(first_open_item("## Inbox\n- raw\n", &[]).is_none());
    }

    #[test]
    fn first_open_skips_items_without_id() {
        let src = "## Open items\n- note\n- [ ] **A1** x\n";
        assert_eq!(first_open_item(src, &[]).unwrap().id, "A1");
    }

    #[test]
    fn first_open_skips_items_in_flight() {
        let src = "## Open items\n- [ ] **A1** x\n- [ ] **A2** y\n- [ ] **A3** z\n";
        assert_eq!(first_open_item(src, &["a1".into()]).unwrap().id, "A2", "any case");
        assert_eq!(first_open_item(src, &["A1".into(), "A2".into()]).unwrap().id, "A3");
        assert!(first_open_item(src, &["A1".into(), "A2".into(), "A3".into()]).is_none());
    }

    #[test]
    fn remove_matches_original_minus_lines() {
        let out = remove_item(DUET, "C27").unwrap();
        let mut want: Vec<&str> = lines(DUET);
        let at = want.iter().position(|l| l.starts_with("- [ ] **C27**")).unwrap();
        want.remove(at);
        assert_eq!(out, want.join("\n"));
    }

    #[test]
    fn remove_missing_is_error() {
        assert!(remove_item(DUET, "ZZ9").is_err());
    }

    #[test]
    fn remove_only_item_between_blanks_keeps_one_blank() {
        let src = "## Open items\n\n- [ ] **A1** x\n\n## Parked\n";
        assert_eq!(remove_item(src, "A1").unwrap(), "## Open items\n\n## Parked\n");
    }

    #[test]
    fn remove_takes_continuation_lines() {
        let src = "## Open items\n- [ ] **A1** x\n  - Question: q\n- [ ] **A2** y\n";
        assert_eq!(remove_item(src, "A1").unwrap(), "## Open items\n- [ ] **A2** y\n");
    }

    #[test]
    fn round_trip_to_needs_input_and_back() {
        let there = move_item(DUET, "U22", "Needs input", None).unwrap();
        // Needs input is created before Parked, with Duet's blank after the heading.
        let l = lines(&there);
        let at = l.iter().position(|x| *x == "## Needs input").unwrap();
        assert_eq!(l[at + 1], "");
        assert!(l[at + 2].starts_with("- [ ] **U22**"));
        assert_eq!(l[at + 3], "");
        assert_eq!(l[at + 4], "## Parked");
        assert_eq!(find_item(&there, "U22").unwrap().section, "Needs input");
        assert_eq!(count_open(&there), 11);

        let back = move_item(&there, "U22", "Open items", None).unwrap();
        // Original plus the now-empty section the move created.
        let mut want = lines(DUET);
        let p = want.iter().position(|x| *x == "## Parked").unwrap();
        want.splice(p..p, ["## Needs input", ""]);
        assert_eq!(back, want.join("\n"));
        // Dropping those two lines gives the original exactly.
        let mut got = lines(&back);
        let g = got.iter().position(|x| *x == "## Needs input").unwrap();
        got.drain(g..g + 2);
        assert_eq!(got.join("\n"), DUET);
    }

    #[test]
    fn move_back_to_open_goes_first() {
        let there = move_item(DUET, "C29", "Needs input", None).unwrap();
        let back = move_item(&there, "C29", "Open items", None).unwrap();
        assert_eq!(first_open_item(&back, &[]).unwrap().id, "C29");
        // Every other line keeps its order.
        let strip = |s: &str| -> Vec<String> {
            lines(s).iter().filter(|l| !l.contains("**C29**")).map(|l| l.to_string()).collect()
        };
        let mut a = strip(DUET);
        let g = a.iter().position(|x| x == "## Parked").unwrap();
        a.splice(g..g, ["## Needs input".to_string(), "".to_string()]);
        assert_eq!(strip(&back), a);
    }

    #[test]
    fn move_into_needs_input_appends_after_last_item() {
        let src = "## Open items\n- [ ] **A1** a\n## Needs input\n- [ ] **N1** n\n  - Question: q\n\n## Parked\n";
        let out = move_item(src, "A1", "Needs input", Some("Question: which one?\nreally")).unwrap();
        assert_eq!(
            out,
            "## Open items\n## Needs input\n- [ ] **N1** n\n  - Question: q\n- [ ] **A1** a\n  - Question: which one? really\n\n## Parked\n"
        );
    }

    #[test]
    fn move_to_wip_alias_and_open_alias() {
        let src = "## Open\n- [ ] **A1** a\n- [ ] **A2** b\n\n## WIP\n- [ ] **W1** w\n";
        let out = move_item(src, "a2", "In progress", None).unwrap();
        assert_eq!(out, "## Open\n- [ ] **A1** a\n\n## WIP\n- [ ] **W1** w\n- [ ] **A2** b\n");
        let back = move_item(&out, "W1", "Open items", Some("Answer: yes")).unwrap();
        assert_eq!(
            back,
            "## Open\n- [ ] **W1** w\n  - Answer: yes\n- [ ] **A1** a\n\n## WIP\n- [ ] **A2** b\n"
        );
    }

    #[test]
    fn missing_section_created_before_parked_baton_style() {
        let out = move_item(BATON, "R1", "Needs input", Some("Question: ok?")).unwrap();
        let l = lines(&out);
        let at = l.iter().position(|x| *x == "## Needs input").unwrap();
        // Baton puts items right under the heading.
        assert!(l[at + 1].starts_with("- [ ] **R1**"));
        assert_eq!(l[at + 2], "  - Question: ok?");
        assert_eq!(l[at + 3], "");
        assert_eq!(l[at + 4], "## Parked");
        // The line before the new heading is the blank that ended Open items.
        assert_eq!(l[at - 1], "");
        let removed = remove_item(&out, "R1").unwrap();
        assert!(removed.contains("## Needs input\n\n## Parked"));
    }

    #[test]
    fn missing_section_at_end_of_file() {
        let src = "## Open items\n- [ ] **A1** a\n- [ ] **A2** b\n";
        let out = move_item(src, "A1", "Needs input", None).unwrap();
        assert_eq!(out, "## Open items\n- [ ] **A2** b\n\n## Needs input\n- [ ] **A1** a\n");
        let nonl = "## Open items\n- [ ] **A1** a\n- [ ] **A2** b";
        let out = move_item(nonl, "A1", "Needs input", None).unwrap();
        assert_eq!(out, "## Open items\n- [ ] **A2** b\n\n## Needs input\n- [ ] **A1** a");
    }

    #[test]
    fn insert_into_empty_existing_section() {
        let src = "## Open items\n\n- [ ] **A1** a\n- [ ] **A2** b\n\n## Needs input\n\n## Parked\n";
        let out = move_item(src, "A1", "Needs input", None).unwrap();
        assert_eq!(out, "## Open items\n\n- [ ] **A2** b\n\n## Needs input\n\n- [ ] **A1** a\n\n## Parked\n");
        let src = "## Open items\n- [ ] **A1** a\n- [ ] **A2** b\n\n## Needs input\n\n## Parked\n";
        let out = move_item(src, "A1", "Needs input", None).unwrap();
        assert_eq!(out, "## Open items\n- [ ] **A2** b\n\n## Needs input\n- [ ] **A1** a\n\n## Parked\n");
    }

    #[test]
    fn crlf_is_kept() {
        let src = DUET.replace('\n', "\r\n");
        let out = move_item(&src, "U22", "Needs input", Some("Question: q?")).unwrap();
        assert!(!out.replace("\r\n", "").contains('\n'), "no bare LF");
        assert!(out.contains("## Needs input\r\n"));
        let rm = remove_item(&src, "Q8").unwrap();
        assert_eq!(rm.replace("\r\n", "\n"), remove_item(DUET, "Q8").unwrap());
        let log = DUET_LOG.replace('\n', "\r\n");
        let out = add_changelog_line(&log, "- **Z1** `bug` x");
        assert!(out.contains("## Unreleased\r\n\r\n- **Z1** `bug` x\r\n\r\n## From 2026-12-01\r\n"));
        assert!(!out.replace("\r\n", "").contains('\n'));
        let h = set_header_field("---\r\nnext: a\r\n---\r\nbody\r\n", "next", "b");
        assert_eq!(h, "---\r\nnext: b\r\n---\r\nbody\r\n");
    }

    #[test]
    fn fenced_code_is_ignored() {
        let src = "## Open items\n```\n- [ ] **F1** fake\n## Needs input\n```\n- [ ] **A1** real\n~~~\n- [ ] **F2** fake\n~~~\n";
        assert_eq!(count_open(src), 1);
        assert!(find_item(src, "F1").is_none());
        assert!(find_item(src, "F2").is_none());
        assert_eq!(first_open_item(src, &[]).unwrap().id, "A1");
    }

    #[test]
    fn changelog_fixture_gets_unreleased_above_first_heading() {
        let out = add_changelog_line(DUET_LOG, "- **Z1** `bug` Fixed. abc1234");
        let at = lines(DUET_LOG).iter().position(|l| *l == "## From 2026-12-01").unwrap();
        let l = lines(&out);
        assert_eq!(&l[at..at + 4], ["## Unreleased", "", "- **Z1** `bug` Fixed. abc1234", ""]);
        assert_eq!(l[at + 4], "## From 2026-12-01");
        assert_eq!(l.len(), lines(DUET_LOG).len() + 4);
        // The fenced examples are untouched.
        assert!(out.contains("```\n- **H2**"));
        // Adding again goes first under the heading just made.
        let twice = add_changelog_line(&out, "- **Z2** `bug` y");
        assert_eq!(lines(&twice)[at + 2], "- **Z2** `bug` y");
        assert_eq!(lines(&twice)[at + 3], "- **Z1** `bug` Fixed. abc1234");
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
    fn build_number_in_the_version() {
        assert_eq!(with_build("build 11", 42), "build 42");
        assert_eq!(with_build("1.0", 148), "1.0 (build 148)");
        assert_eq!(with_build("1.2 (build 140)", 148), "1.2 (build 148)");
        assert_eq!(with_build("\"1.2 (build 140)\"", 148), "1.2 (build 148)");
        assert_eq!(with_build("", 3), "build 3");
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
        let src = "## Open items\n- [ ] **A1** a\n- [ ] **A2** b";
        assert_eq!(remove_item(src, "A2").unwrap(), "## Open items\n- [ ] **A1** a");
        assert_eq!(remove_item(src, "A1").unwrap(), "## Open items\n- [ ] **A2** b");
    }

    #[test]
    fn unknown_section_is_error() {
        assert!(move_item(DUET, "U22", "Nowhere", None).is_err());
    }
}
