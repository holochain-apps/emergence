import { CellType, encodeHashToBase64, type ActionHash, type AppClient, type DnaHash } from '@holochain/client';
import type { SearchHit, SearchOptions } from '@theweave/api';
import type { EntryRecord } from '@holochain-open-dev/utils';
import { get } from 'svelte/store';
import { EmergenceClient } from './emergence-client';
import { ROLE_NAME, ZOME_NAME, sessionSelfTags, type Info, type InfoSession, type Note, type Space } from './emergence/emergence/types';
import type { EmergenceStore } from './stores/emergence-store';
import { searchEmergence, type SearchNote, type SearchSession, type SearchSpace } from './moss-search';

/**
 * Loads the sessions, notes and spaces a Moss search runs over and runs it.
 *
 * - Sessions come from one `get_all_sessions` call and spaces from one `get_all_spaces`
 *   call, or from the main view's store when it already loaded them in this window.
 * - Notes are found through the sessions' `session.note` relations and load in one
 *   `get_stuff` call, except those the main view's store already holds.
 * - The loaded data is kept for CACHE_MS, so typing a query does not reload everything.
 *
 * In Moss, Emergence always runs in the provisioned cell, so the search does too.
 */

const CACHE_MS = 30_000;

interface Loaded {
  dnaHash: DnaHash;
  sessions: SearchSession[];
  spaces: SearchSpace[];
}

const cache = new WeakMap<AppClient, { at: number; loading: Promise<Loaded> }>();
let mainStore: EmergenceStore | undefined;

/** The main view registers its store so a search in the same window reuses its data. */
export function setMainStore(store: EmergenceStore | undefined) {
  mainStore = store;
}

/** The raw action timestamp (µs) of a record. EntryRecord.action gives ms, so not that. */
function timestampOf(record: EntryRecord<any> | undefined): number | undefined {
  const ts = (record as any)?.record?.signed_action?.hashed?.content?.header?.timestamp;
  return typeof ts === 'number' ? ts : undefined;
}

async function dnaHashOf(client: AppClient): Promise<DnaHash> {
  const appInfo = await client.appInfo();
  const cell = appInfo?.cell_info[ROLE_NAME]?.[0];
  if (!cell || cell.type !== CellType.Provisioned) throw new Error('Emergence cell not found');
  return cell.value.cell_id[0];
}

function noteHashesOf(session: InfoSession): ActionHash[] {
  return session.relations
    .filter((r) => r.relation.content.path === 'session.note')
    .map((r) => r.relation.dst);
}

async function loadNotes(ec: EmergenceClient, hashes: ActionHash[]): Promise<Map<string, Info<Note>>> {
  const notes = new Map<string, Info<Note>>();
  const known = mainStore
    ? [...(mainStore.neededStuffStore?.notes.all().values() ?? []), ...get(mainStore.notes)]
    : [];
  for (const n of known) if (n) notes.set(encodeHashToBase64(n.original_hash), n);
  const missing = hashes.filter((h) => !notes.has(encodeHashToBase64(h)));
  if (missing.length) {
    const stuff = await ec.getStuff({ notes: missing });
    for (const n of stuff.notes ?? []) if (n) notes.set(encodeHashToBase64(n.original_hash), n);
  }
  return notes;
}

function toSearchNote(info: Info<Note> | undefined): SearchNote | undefined {
  const note = info?.record.entry;
  if (!note || note.trashed) return undefined;
  return { text: String(note.text ?? ''), tags: note.tags ?? [], timestamp: timestampOf(info.record) };
}

async function load(client: AppClient): Promise<Loaded> {
  const ec = new EmergenceClient(client, ROLE_NAME, ZOME_NAME);
  const fromMainSessions = mainStore ? get(mainStore.sessions) : [];
  const fromMainSpaces = mainStore ? get(mainStore.spaces) : [];
  const [dnaHash, infos, spaceInfos] = await Promise.all([
    dnaHashOf(client),
    fromMainSessions.length ? fromMainSessions : ec.getSessions(),
    fromMainSpaces.length ? fromMainSpaces : ec.getSpaces(),
  ]);
  const live = infos.filter((s) => !s.record.entry.trashed);
  const notes = await loadNotes(ec, live.flatMap(noteHashesOf));

  const sessions: SearchSession[] = live.map((info) => {
    const s = info.record.entry;
    return {
      hash: info.original_hash,
      title: String(s.title ?? ''),
      description: String(s.description ?? ''),
      tags: sessionSelfTags(info),
      notes: noteHashesOf(info)
        .map((h) => toSearchNote(notes.get(encodeHashToBase64(h))))
        .filter((n): n is SearchNote => !!n),
      timestamp: info.record.timestamp,
      trashed: !!s.trashed,
    };
  });
  const spaces: SearchSpace[] = (spaceInfos as Info<Space>[]).map((info) => {
    const s = info.record.entry;
    return {
      hash: info.original_hash,
      name: String(s.name ?? ''),
      description: String(s.description ?? ''),
      tags: s.tags ?? [],
      timestamp: timestampOf(info.record),
      trashed: !!s.trashed,
    };
  });
  return { dnaHash, sessions, spaces };
}

/** The loaded data, from the cache when it is younger than CACHE_MS. */
export function loadSearchData(client: AppClient): Promise<Loaded> {
  const cached = cache.get(client);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.loading;
  const loading = load(client);
  const entry = { at: Date.now(), loading };
  cache.set(client, entry);
  loading.catch(() => {
    if (cache.get(client) === entry) cache.delete(client);
  });
  return loading;
}

export async function loadAndSearch(
  client: AppClient,
  query: string,
  options: SearchOptions,
): Promise<SearchHit[]> {
  if (!query.trim()) return [];
  const { dnaHash, sessions, spaces } = await loadSearchData(client);
  return searchEmergence({ sessions, spaces }, query, options, dnaHash);
}
