// All ranking is local. Tokens are literal terms, including in launch commands.
const aliases = new Map();
for (const group of [
  "job jobs vacancy vacancies career hiring employment",
  "feed feeds news updates newsletter rss atom digest",
  "skill skills", "agent agents agentic", "video videos media",
  "extension extensions addon plugin", "browser web",
  "game games gaming", "code coding development dev",
  "repo repos repository repositories folder directory",
  "local localhost loopback", "wsl ubuntu linux",
  "launch start run open", "record records notes notebook archive",
  "track tracks tracking monitor monitoring", "billing invoice invoices payment payments",
  "search lookup", "collect collecting collection collector aggregate aggregator"
]) {
  const words = group.split(" ");
  for (const word of words) aliases.set(word, words);
}
const filler = new Set(("a an and are as at by can could did do does for from had has have how i in into is it " +
  "me my of on or our please that the there this to us was we were what when where which who with you " +
  "find show give need want help used use using remember called thing something tool tools service services " +
  "project projects app apps").split(" "));
const fields = [
  ["name", "Name", 12], ["tags", "Tags", 9], ["purpose", "Purpose", 8],
  ["url", "Address", 7], ["location", "Location", 6], ["start", "Start instructions", 3],
  ["artifact", "File path", 8]
];

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function field(label, value, weight, evidence) {
  const plain = normalize(value);
  const words = new Set(plain.split(" "));
  for (const word of normalize(String(value || "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")).split(" ")) {
    words.add(word);
  }
  return { label, plain, words, weight, evidence };
}

function hit(term, entry) {
  if (entry.words.has(term)) return [term, 1];
  const related = aliases.get(term)?.find(word => entry.words.has(word));
  if (related) return [related, 0.5];
  if (term.length >= 3 && !/\d/.test(term)) {
    for (const word of entry.words) if (word.startsWith(term)) return [word, 0.45];
  }
}

function rank(item, terms, phrase) {
  const entries = fields.map(([key, label, weight]) => field(label, item[key], weight));
  for (const proof of item.evidence || []) {
    entries.push(field("Evidence", [proof.source, proof.ref, proof.clue].join(" "), 7, proof));
  }
  let score = 0, matched = 0, best, matchingEvidence;
  for (const term of terms) {
    let winner;
    for (const entry of entries) {
      const match = hit(term, entry);
      if (!match) continue;
      const points = match[1] * entry.weight;
      if (!winner || points > winner.points) winner = { ...entry, points, term: match[0] };
    }
    if (!winner) continue;
    score += winner.points;
    matched++;
    if (!best || winner.points > best.points) best = winner;
    if (winner.evidence && !matchingEvidence) matchingEvidence = winner.evidence;
  }
  if (!best || matched * 2 < terms.length) return;
  // Favor complete, literal names, then phrases and coverage across fields.
  if (entries[0].plain === phrase) score += 40;
  if (terms.length > 1 && entries.some(e => e.plain.includes(phrase))) score += 8;
  const reason = best.label + " matches “" + best.term.slice(0, 40) + "”";
  const card = { ...item, matchReason: reason };
  if (matchingEvidence) card.matchingEvidence = matchingEvidence;
  return { card, score: score + matched * 8 };
}

export function recall(query, items) {
  const text = normalize(query);
  if (!text) return items.map(item => ({ ...item, matchReason: "" }));
  const words = text.split(" ", 40);
  const terms = [...new Set(words.filter(word => !filler.has(word)))];
  if (!terms.length) terms.push(...words);
  const phrase = terms.join(" ");
  return items.map(item => rank(item, terms, phrase)).filter(Boolean)
    .sort((a, b) => b.score - a.score).map(result => result.card);
}

// Normalize explicit filesystem paths. Windows drive paths are case-insensitive,
// Linux paths are not. An HTTP endpoint, especially localhost, is never a path ID.
export function projectPath(value) {
  let path = (value || "").trim().replaceAll("\\", "/");
  if (!path || /^[a-z][\w+.-]+:\/\//i.test(path)) return "";
  path = path.replace(/^\/mnt\/([a-z])\//i, "$1:/")
    .replace(/^\/\/(?:wsl\$|wsl\.localhost)\/ubuntu\//i, "/");
  const windows = /^([a-z]:\/|\/\/)/i.test(path);
  const prefix = windows ? path.slice(0, path.startsWith("//") ? 2 : 3) : "/";
  if (!windows && !path.startsWith("/")) return "";
  const parts = [];
  for (const part of path.slice(prefix.length).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  if (!parts.length) return "";
  const key = prefix + parts.join("/");
  return windows ? key.toLowerCase() : key;
}
