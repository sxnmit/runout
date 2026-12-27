// The phone's calls for the public rankings ask (components/rankings/listing-ask.tsx): the record's
// profile and the yes or no, through the same routes as My rankings, with the signed-in token, and
// the "this account answered" mark in the phone's secure store. Pure (the api and the store are
// passed in), so Node tests run it.
import { askedStoreOver, type ListingDeps } from "@runout/api/listing-ask";
import type { Api } from "../../lib/api.ts";
import type { KeyStore } from "../../lib/session-store.ts";
import { loadProfile, setPublic } from "./calls.ts";

export function phoneListingDeps(api: Api, store: KeyStore): ListingDeps {
  return {
    async readProfile(playerId) {
      const r = await loadProfile(api, playerId);
      return r.ok ? { ok: true, public: r.data.public, mine: r.data.mine } : { ok: false };
    },
    async setPublic(isPublic) {
      const r = await setPublic(api, isPublic);
      return r.ok ? { ok: true } : { ok: false, message: r.message };
    },
    asked: askedStoreOver({ get: (k) => store.getItemAsync(k), set: (k, v) => store.setItemAsync(k, v) }),
  };
}
