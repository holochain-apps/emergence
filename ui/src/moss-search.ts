import type { ActionHash, DnaHash } from '@holochain/client';
import type { SearchHit, SearchMatch, SearchOptions, SearchSnippet } from '@theweave/api';

/**
 * Moss search over the sessions and spaces of one Emergence instance, for
 * `AppletServices.searchAssets` and the legacy `search` in `we.ts`.
 *
 * One hit per session and one per space. The title (session) or name (space) is the hit's
 * name, so a match only there gives a hit without `matches`. The description, the tags and,
 * for a session, the text and tags of its notes give one match per place the query occurs.
 */

export const SESSION_ICON_SRC = `data:image/svg+xml;utf8,<svg width="800px" height="800px" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" fill="none"><g fill="black" fill-rule="evenodd" clip-rule="evenodd"><path d="M8.675 4.173a.75.75 0 00-1.35 0l-1.14 2.359-2.546.38a.75.75 0 00-.418 1.273l1.85 1.84-.437 2.6a.75.75 0 001.094.786L8 12.19l2.272 1.22a.75.75 0 001.094-.785l-.437-2.602 1.85-1.839a.75.75 0 00-.418-1.273l-2.545-.38-1.14-2.359zM7.362 7.542L8 6.222l.638 1.32a.75.75 0 00.565.415l1.459.218-1.066 1.059a.75.75 0 00-.21.656l.247 1.476-1.278-.686a.75.75 0 00-.71 0l-1.278.686.248-1.476a.75.75 0 00-.211-.656l-1.066-1.06 1.46-.217a.75.75 0 00.564-.415z"/><path d="M12 .75a.75.75 0 00-1.5 0V1h-5V.75a.75.75 0 00-1.5 0V1H2.25A2.25 2.25 0 000 3.25v10.5A2.25 2.25 0 002.25 16h11.5A2.25 2.25 0 0016 13.75V3.25A2.25 2.25 0 0013.75 1H12V.75zm-8 2.5V2.5H2.25a.75.75 0 00-.75.75v10.5c0 .414.336.75.75.75h11.5a.75.75 0 00.75-.75V3.25a.75.75 0 00-.75-.75H12v.75a.75.75 0 01-1.5 0V2.5h-5v.75a.75.75 0 01-1.5 0z"/></g></svg>`;

export const SPACE_ICON_SRC = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`;

export interface SearchNote {
  text: string;
  tags: string[];
  /** The action timestamp of the note's latest version, in microseconds. */
  timestamp?: number;
}

export interface SearchSession {
  /** The original action hash of the session: the hash in its WAL. */
  hash: ActionHash;
  title: string;
  description: string;
  tags: string[];
  /** Notes on the session that are not trashed. */
  notes: SearchNote[];
  /** The action timestamp of the session's latest version, in microseconds. */
  timestamp?: number;
  trashed: boolean;
}

export interface SearchSpace {
  /** The original action hash of the space: the hash in its WAL. */
  hash: ActionHash;
  name: string;
  description: string;
  tags: string[];
  /** The action timestamp of the space's latest version, in microseconds. */
  timestamp?: number;
  trashed: boolean;
}

const RADIUS = 40;

/** Every place where `needle` (lower case) occurs in `text`, ignoring case. */
function occurrences(text: string, needle: string): SearchSnippet[] {
  if (!text || !needle) return [];
  const lower = text.toLowerCase();
  const out: SearchSnippet[] = [];
  let at = lower.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length;
    out.push({
      before: text.slice(Math.max(0, at - RADIUS), at),
      match: text.slice(at, end),
      after: text.slice(end, end + RADIUS),
    });
    at = lower.indexOf(needle, end);
  }
  return out;
}

/** Milliseconds since the epoch from a Holochain timestamp in microseconds. */
export function msOf(timestamp: number | undefined): number | undefined {
  return typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0
    ? Math.floor(timestamp / 1000)
    : undefined;
}

class Matches {
  list: SearchMatch[] = [];
  constructor(private needle: string) {}
  add(text: string, label: string, timestamp?: number) {
    for (const snippet of occurrences(text, this.needle)) {
      const match: SearchMatch = { snippet, label };
      if (timestamp !== undefined) match.timestamp = timestamp;
      this.list.push(match);
    }
  }
}

function sessionMatches(session: SearchSession, needle: string): SearchMatch[] {
  const m = new Matches(needle);
  m.add(session.description, 'Description');
  for (const tag of session.tags) m.add(tag, 'Tag');
  const notes = [...session.notes].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
  for (const note of notes) {
    const ms = msOf(note.timestamp);
    m.add(note.text, 'Note', ms);
    for (const tag of note.tags) m.add(tag, 'Note tag', ms);
  }
  return m.list;
}

function spaceMatches(space: SearchSpace, needle: string): SearchMatch[] {
  const m = new Matches(needle);
  m.add(space.description, 'Description');
  for (const tag of space.tags) m.add(tag, 'Tag');
  return m.list;
}

/** When the session last changed: its latest version or its newest note, in ms. */
export function sessionLastModified(session: SearchSession): number | undefined {
  const times = [session.timestamp, ...session.notes.map((n) => n.timestamp)]
    .map(msOf)
    .filter((t): t is number => t !== undefined);
  return times.length ? Math.max(...times) : undefined;
}

/**
 * The sessions and spaces that contain `query`, as Moss search hits: trashed ones left out
 * (the app hides them), most recent first, hits without a time last, at most
 * `options.limit`.
 */
export function searchEmergence(
  data: { sessions: SearchSession[]; spaces: SearchSpace[] },
  query: string,
  options: SearchOptions,
  dnaHash: DnaHash,
): SearchHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle || options.limit <= 0) return [];

  const found: { hit: SearchHit; order: number }[] = [];
  const push = (
    hash: ActionHash,
    name: string,
    icon_src: string,
    matches: SearchMatch[],
    lastModified: number | undefined,
  ) => {
    if (!matches.length && !name.toLowerCase().includes(needle)) return;
    const hit: SearchHit = { wal: { hrl: [dnaHash, hash] }, assetInfo: { name, icon_src } };
    if (lastModified !== undefined) hit.lastModified = lastModified;
    const kept = matches.slice(0, Math.max(0, options.maxMatchesPerHit));
    if (kept.length) hit.matches = kept;
    if (matches.length > kept.length) hit.matchCount = matches.length;
    found.push({ hit, order: found.length });
  };

  for (const s of data.sessions) {
    if (s.trashed) continue;
    push(s.hash, s.title || 'Session', SESSION_ICON_SRC, sessionMatches(s, needle), sessionLastModified(s));
  }
  for (const s of data.spaces) {
    if (s.trashed) continue;
    push(s.hash, s.name || 'Space', SPACE_ICON_SRC, spaceMatches(s, needle), msOf(s.timestamp));
  }

  found.sort((a, b) => {
    const ta = a.hit.lastModified;
    const tb = b.hit.lastModified;
    if (ta === undefined && tb === undefined) return a.order - b.order;
    if (ta === undefined) return 1;
    if (tb === undefined) return -1;
    return tb - ta || a.order - b.order;
  });
  return found.slice(0, options.limit).map((f) => f.hit);
}
