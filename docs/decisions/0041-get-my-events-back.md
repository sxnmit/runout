# 0041: Getting director, league operator and captain powers back on a new device

- **id:** 0041
- **date:** 2026-12-25
- **role:** Engineer (Builder)
- **type:** assumption
- **size:** medium
- **status:** proposed (ASSUMED; branch `agent/key-recovery`, migration 0232)

## Context

A director's power over an event is a secret key kept only on the device that made the event (and on any device it shared the director link with). The server stores only the key's SHA-256. A league operator's key and a team captain's code work the same way. A lost, wiped or new phone loses those powers for good, and there is no way to get them back. The lead's assumed answer: a signed-in account owns what it makes, on the server, and on any device where that account signs in, "Get my events back" hands that device fresh access.

## Decisions

- Medium D-K01 (data): ownership is a server row per thing (`access.owners`: one account per event, league or team; each points at `public.accounts`, and at the thing, both `on delete cascade`). A deleted event, league, team or account takes its ownership and every recovered device key with it.
- Medium D-K02 (one way to own): an account becomes the owner by "linking" a thing it holds the key for (`POST /api/v1/access/claim`, the key in the JSON body, never the URL). The apps link automatically right after making an event, league or team while signed in, so "a signed-in account owns what it creates" holds without changing any create route. "Link this device's events" links, without asking, only what this device made (the apps note "made here" when they make it). Anything else it holds the key for (an event opened from a director link, a team code someone passed on, or something made before this change) is listed by name with a plain warning that whoever links first owns it for good, and needs its own tap. The first account to link wins; another account gets "already linked to another account" (it held the key, so it already knew the thing exists). A wrong key and a thing that doesn't exist answer the same 403, counted like any wrong key.
- Medium D-K03 (fresh access, not the old key): the server never held the raw key, so it can't hand it back. "Get my events back" (`POST /api/v1/access/recover`) makes this device a row in `access.devices` and gives it a new key per owned thing (`rk1_` and 43 random characters, 32 bytes). Only the new key's hash is stored, in `access.grants`. The raw keys are in that one answer (no-store) and nowhere else: not a URL, a log, an email, the audit log or a report.
- Medium D-K04 (checks unchanged): a device key works wherever the thing's own key works. The server maps a device key's hash to the thing's stored hash, and only for the thing that key was given for (`server_access_resolve`, scoped by the event id or league id in the path), before the existing checks run, so every existing check, the wrong-key limits and the right-key paths stay exactly as they are. Only keys that start with `rk1_` cost the extra lookup. The two database functions the apps still call directly with a key (`require_director`, behind six sign-up functions, and `delete_event`) take device keys too. `save_tournament`, `load_event` and `load_private` (the old path, used only while the server route is switched off) do not: recovery itself needs the server route, so a recovered device has it.
- Medium D-K05 (devices): an account has at most 10 devices with recovered access. "Your devices" lists them (phone or browser, when added, when last used) and can remove one, which deletes its keys at once. A device that recovers again replaces its own keys instead of adding a device. Last use is written at most once every 10 minutes per device, so a busy event screen doesn't write on every poll.
- Medium D-K06 (co-directors): someone given the director link keeps exactly that key. Recovery never changes the event's own key, so their link keeps working, and they can't recover anything unless they own it. A device key shared onward (a recovered device's "copy director link") stops working when that device is removed.
- Small D-K07 (audit): `access.claimed`, `access.recovered` and `access.device_removed` go to `public.audit_log` with ids only (kind, thing id, device id). 0232 reads the audit check as it stands and adds these three (as 0233 does), so whatever 0228, 0230, 0233 or another file added first is kept. A file that writes a fixed list and lands after 0232 must keep these three.
- Small D-K08 (key changes): if a thing's stored key ever changes (no route does today), a trigger drops its owner row and so every recovered device key, so an old device can't outlive a new key.
- Small D-K09 (privacy): another account learns nothing: recover and devices list only the caller's own rows; removing another account's device answers 404 like a device that doesn't exist; claim answers the same for "no such thing" and "wrong key".

## Alternatives

- Keep the raw key on the server, encrypted, and hand the same key back: no check changes, but the server could then reveal every key, and no single device could be removed.
- Make a new event key on recovery: breaks every co-director's link and the old device, and still can't remove one device.

## Not done here

- Unlinking a thing from an account (giving up ownership) and handing ownership to another account.
- The complete account export lists what the account owns (kind, id, name, when linked) and its devices (kind, added, last used, and which owned things each holds a key for), never a key or key hash: migration 0236 adds them to the file as `access` (format still runout-account-export/2). Retention and privacy notice rows: `docs/legal/retention.md`, `docs/legal/privacy-notice-draft.md`.
- Old-path saves and loads (`save_tournament`, `load_event`) don't take device keys (D-K04).
- Rotating an event's own key (cutting off everyone holding the old director link) is a separate feature.

## For Sunny

- An event made while signed out and already shared: whoever links it first becomes its owner, possibly a co-director rather than the person who made it, and there is no unlink or hand-over yet. The key is the only proof there is. So "Link this device's events" links only what that device made, and anything else (including events opened from a director link) needs its own tap under the warning "Only link events you made. Whoever links first owns it." A co-director who taps through that warning still becomes the owner. Unlink and an admin fix should ship before any owner-only power is added.
