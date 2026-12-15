import type { AppletHash, AppletServices, AssetInfo, RecordInfo, SearchHit, SearchOptions, WAL, WeaveServices } from '@theweave/api';
import type { AppClient, Record as HcRecord } from '@holochain/client';
import { EntryRecord } from '@holochain-open-dev/utils';
import { ROLE_NAME, ZOME_NAME, type Session, type Space } from './emergence/emergence/types';
import { SESSION_ICON_SRC, SPACE_ICON_SRC } from './moss-search';
import { loadAndSearch } from './moss-search-load';

/** The number of hits the legacy `search` (a Moss without `searchAssets`) returns. */
const LEGACY_SEARCH_LIMIT = 50;

/** The entry of the latest version of a session or space, by its original hash. */
async function latestEntry<T>(appletClient: AppClient, fn_name: string, hash: Uint8Array): Promise<T | undefined> {
  try {
    const record = await appletClient.callZome({
      role_name: ROLE_NAME,
      zome_name: ZOME_NAME,
      fn_name,
      payload: hash,
    }) as HcRecord | undefined;
    if (record) return new EntryRecord<T>(record).entry;
  } catch (e) {
    console.log(`Error in ${fn_name}`, e);
  }
  return undefined;
}

export const appletServices: AppletServices = {
    // Types of attachment that this Applet offers for other Applets to be created
    creatables: {
    },
    getAssetInfo: async (
      appletClient: AppClient,
      wal: WAL,
      recordInfo: RecordInfo
    ): Promise<AssetInfo | undefined> => {
      if (recordInfo) {
        const entryType: string = recordInfo.entryType

        if (entryType == "session") {
          const session = await latestEntry<Session>(appletClient, "get_session", wal.hrl[1])
          return {
            icon_src: SESSION_ICON_SRC,
            name: session?.title || "Session",
          };
        } else if (entryType == "space") {
          const space = await latestEntry<Space>(appletClient, "get_space", wal.hrl[1])
          return {
            icon_src: SPACE_ICON_SRC,
            name: space?.name || "Space",
          };
        } else {
          throw new Error("unknown entry type:"+ entryType)
        }
      }else {
        throw new Error("Null WAL not supported, must supply a recordInfo")
      }
    },
    // An older Moss calls only `search`: give it the WALs of the same hits.
    search: async (
      appletClient: AppClient,
      _appletHash: AppletHash,
      _weaveServices: WeaveServices,
      searchFilter: string
    ): Promise<Array<WAL>> => {
      try {
        const hits = await loadAndSearch(appletClient, searchFilter, {
          limit: LEGACY_SEARCH_LIMIT,
          maxMatchesPerHit: 0,
        });
        return hits.map((hit) => hit.wal);
      } catch (e) {
        console.error('search failed', e);
        return [];
      }
    },
    searchAssets: async (
      appletClient: AppClient,
      _appletHash: AppletHash,
      _weaveServices: WeaveServices,
      searchFilter: string,
      options: SearchOptions,
    ): Promise<Array<SearchHit>> => {
      try {
        return await loadAndSearch(appletClient, searchFilter, options);
      } catch (e) {
        console.error('searchAssets failed', e);
        return [];
      }
    },
};
