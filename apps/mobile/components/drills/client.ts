// The drills screens' calls to /api/v1/practice/* (PL12). Only through lib/api.ts, so the
// server address, the time limit, the sign-in token and the reading of the reply live in one
// place. Every route but a shared drill's page needs a sign-in; those calls are sent with
// auth "required", so a signed-out phone sends nothing and answers not-signed-in.
// `practiceClient(api)` takes the wrapper, so tests pass one with a fake fetch.

import type {
  DrillBody,
  DrillReply,
  ForgetReply,
  LibraryReply,
  PracticeExportReply,
  ProgressReply,
  SessionBody,
  SessionReply,
  SessionsReply,
  ShareReply,
  SharedDrillReply,
} from "@runout/api/contract";
import { route, type Api } from "../../lib/api.ts";

export function practiceClient(api: Api) {
  const signedIn = { auth: "required" } as const;
  return {
    library: () => api.get<LibraryReply>("/practice/drills", signedIn),
    createDrill: (body: DrillBody) => api.post<DrillReply>("/practice/drills", body, signedIn),
    editDrill: (id: string, body: DrillBody) => api.put<DrillReply>(route`/practice/drills/${id}`, body, signedIn),
    deleteDrill: (id: string) => api.delete<null>(route`/practice/drills/${id}`, undefined, signedIn),
    /** Turns the share link on (keeping the link it has), off, or on with a new link (the old one stops working). */
    share: (id: string, shared: boolean, newLink = false) => api.put<ShareReply>(route`/practice/drills/${id}/share`, newLink ? { shared, newLink } : { shared }, signedIn),
    /** A shared drill as anyone with the link sees it: no sign-in, so no token is sent. */
    shared: (token: string) => api.get<SharedDrillReply>(route`/practice/shared/${token}`, { auth: "none" }),
    copyShared: (token: string) => api.post<DrillReply>(route`/practice/shared/${token}/copy`, undefined, signedIn),
    sessions: () => api.get<SessionsReply>("/practice/sessions", signedIn),
    session: (id: string) => api.get<SessionReply>(route`/practice/sessions/${id}`, signedIn),
    createSession: (body: SessionBody) => api.post<SessionReply>("/practice/sessions", body, signedIn),
    editSession: (id: string, body: SessionBody) => api.put<SessionReply>(route`/practice/sessions/${id}`, body, signedIn),
    deleteSession: (id: string) => api.delete<null>(route`/practice/sessions/${id}`, undefined, signedIn),
    progress: () => api.get<ProgressReply>("/practice/progress", signedIn),
    exportAll: () => api.get<PracticeExportReply>("/practice/export", signedIn),
    /** Deletes every drill, share link, session and score of the signed-in player. */
    forgetAll: () => api.delete<ForgetReply>("/practice", undefined, signedIn),
  };
}

export type PracticeClient = ReturnType<typeof practiceClient>;
