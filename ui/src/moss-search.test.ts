import { describe, expect, it } from 'vitest';
import { searchEmergence, sessionLastModified, SESSION_ICON_SRC, SPACE_ICON_SRC, type SearchSession, type SearchSpace } from './moss-search';

const DNA = new Uint8Array(39).fill(1);
const hashOf = (n: number) => new Uint8Array(39).fill(n);
const OPTS = { limit: 10, maxMatchesPerHit: 5 };

function session(n: number, over: Partial<SearchSession> = {}): SearchSession {
  return {
    hash: hashOf(n),
    title: `Session ${n}`,
    description: '',
    tags: [],
    notes: [],
    timestamp: n * 1_000_000,
    trashed: false,
    ...over,
  };
}

function space(n: number, over: Partial<SearchSpace> = {}): SearchSpace {
  return {
    hash: hashOf(100 + n),
    name: `Space ${n}`,
    description: '',
    tags: [],
    timestamp: n * 1_000_000,
    trashed: false,
    ...over,
  };
}

const run = (sessions: SearchSession[], spaces: SearchSpace[], q: string, opts = OPTS) =>
  searchEmergence({ sessions, spaces }, q, opts, DNA);

describe('searchEmergence', () => {
  it('returns [] for an empty or blank query', () => {
    const sessions = [session(1, { title: 'Compost' })];
    expect(run(sessions, [], '')).toEqual([]);
    expect(run(sessions, [], '   ')).toEqual([]);
  });

  it('gives a name-only match no matches', () => {
    const [hit] = run([session(1, { title: 'Compost Circle' })], [], 'compost');
    expect(hit.assetInfo).toEqual({ name: 'Compost Circle', icon_src: SESSION_ICON_SRC });
    expect(hit.wal.hrl[0]).toBe(DNA);
    expect(hit.wal.hrl[1]).toEqual(hashOf(1));
    expect(hit.matches).toBeUndefined();
    expect(hit.matchCount).toBeUndefined();
    expect(hit.lastModified).toBe(1000);
  });

  it('matches session description, tags, notes and note tags, with labels and snippets', () => {
    const s = session(1, {
      description: 'We talk about SOIL here.',
      tags: ['soil'],
      notes: [{ text: 'Soil is alive', tags: ['soil-life'], timestamp: 5_000_000 }],
    });
    const [hit] = run([s], [], 'soil', { limit: 10, maxMatchesPerHit: 20 });
    expect(hit.matches!.map((m) => m.label)).toEqual(['Description', 'Tag', 'Note', 'Note tag']);
    expect(hit.matches![0].snippet).toEqual({ before: 'We talk about ', match: 'SOIL', after: ' here.' });
    expect(hit.matches![0].timestamp).toBeUndefined();
    expect(hit.matches![2].timestamp).toBe(5000);
    expect(hit.lastModified).toBe(5000);
  });

  it('matches space names, descriptions and tags', () => {
    const hits = run([], [space(1, { name: 'Barn' }), space(2, { description: 'next to the barn', tags: ['BARN'] })], 'barn');
    expect(hits.map((h) => h.assetInfo.name)).toEqual(['Space 2', 'Barn']);
    expect(hits[0].assetInfo.icon_src).toBe(SPACE_ICON_SRC);
    expect(hits[0].wal.hrl[1]).toEqual(hashOf(102));
    expect(hits[0].matches!.map((m) => m.label)).toEqual(['Description', 'Tag']);
    expect(hits[1].matches).toBeUndefined();
  });

  it('puts the newest note first', () => {
    const s = session(1, {
      notes: [
        { text: 'old seed', tags: [], timestamp: 2_000_000 },
        { text: 'new seed', tags: [], timestamp: 9_000_000 },
      ],
    });
    const [hit] = run([s], [], 'seed');
    expect(hit.matches!.map((m) => m.snippet.before)).toEqual(['new ', 'old ']);
  });

  it('cuts matches to maxMatchesPerHit and sets matchCount', () => {
    const s = session(1, { description: 'bee bee bee bee' });
    const [hit] = run([s], [], 'bee', { limit: 10, maxMatchesPerHit: 2 });
    expect(hit.matches).toHaveLength(2);
    expect(hit.matchCount).toBe(4);
  });

  it('leaves matches out when maxMatchesPerHit is 0', () => {
    const [hit] = run([session(1, { description: 'bee' })], [], 'bee', { limit: 10, maxMatchesPerHit: 0 });
    expect(hit.matches).toBeUndefined();
    expect(hit.matchCount).toBe(1);
  });

  it('leaves trashed sessions and spaces out', () => {
    const hits = run(
      [session(1, { title: 'Hive' }), session(2, { title: 'Hive', trashed: true })],
      [space(1, { name: 'Hive', trashed: true })],
      'hive',
    );
    expect(hits).toHaveLength(1);
    expect(hits[0].wal.hrl[1]).toEqual(hashOf(1));
  });

  it('sorts by lastModified, most recent first, hits without a time last', () => {
    const hits = run(
      [
        session(1, { title: 'Hive a', timestamp: undefined }),
        session(2, { title: 'Hive b', timestamp: 2_000_000 }),
        session(3, { title: 'Hive c', timestamp: 1_000_000, notes: [{ text: 'x', tags: [], timestamp: 7_000_000 }] }),
      ],
      [space(4, { name: 'Hive d', timestamp: 3_000_000 }), space(5, { name: 'Hive e', timestamp: undefined })],
      'hive',
    );
    expect(hits.map((h) => h.assetInfo.name)).toEqual(['Hive c', 'Hive d', 'Hive b', 'Hive a', 'Hive e']);
    expect(hits[0].lastModified).toBe(7000);
    expect(hits[3].lastModified).toBeUndefined();
  });

  it('cuts to limit after sorting', () => {
    const sessions = [1, 2, 3, 4].map((n) => session(n, { title: `Hive ${n}` }));
    const hits = run(sessions, [], 'hive', { limit: 2, maxMatchesPerHit: 5 });
    expect(hits.map((h) => h.assetInfo.name)).toEqual(['Hive 4', 'Hive 3']);
    expect(run(sessions, [], 'hive', { limit: 0, maxMatchesPerHit: 5 })).toEqual([]);
  });
});

describe('sessionLastModified', () => {
  it('takes the newest of the session and its notes, in ms', () => {
    expect(sessionLastModified(session(1, { timestamp: 4_000_000, notes: [{ text: '', tags: [], timestamp: 3_000_000 }] }))).toBe(4000);
    expect(sessionLastModified(session(1, { timestamp: undefined }))).toBeUndefined();
    expect(sessionLastModified(session(1, { timestamp: 0 }))).toBeUndefined();
  });
});
