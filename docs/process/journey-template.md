# User journey template

The PM copies this into the issue's "User journey" section, once per actor the feature touches. Delete a row only by writing why it doesn't apply ("Captain: not involved, single-player events only"). An empty row is a question nobody answered, and that is how gaps like "players can't unregister" and "directors can't stop a tournament" slipped through.

Actors in Runout today: **player**, **team captain**, **director** (the person running the event on their phone), **public viewer** (anyone with the live link or board), and later **venue staff** and **venue owner**.

```markdown
### <Actor>: <what they are trying to do>

**Starting point:** where they are and what they see first (a shared link, the director's tab, the board on a TV).

| Verb | What they can do | What they can't, and what they're told |
|---|---|---|
| Create | | |
| View | | |
| Edit | | |
| Cancel / withdraw | | |
| Undo (a mistake just made) | | |
| Delete | | |

**Permissions:** who else can do this to their data, and who can't (another player, the director, anon).

**States:** for each, what the screen shows and the way forward.
- Empty (nothing yet):
- Loading / offline:
- Full / closed / already started / already finished:
- Error (bad input, network, conflict with another device):
- Success:

**Edge cases:** the same phone twice, a name with an apostrophe, the event starting while they are mid-form, two directors on two phones, a deposit not paid, a 3-player team with one dropout.

**Notifications:** what they are told on screen, and when. (Runout sends no texts or emails today; say so if someone would expect one.)

**Related data:** what happens to everything connected when they act. For example: a player unregisters, so their spot frees up and the next person on the waiting list moves up; a director deletes a tournament, so its sign-ups, matches and public page go where?
```

## Checklist for the Reviewer reading a journey

- Every actor who can see or change this data has a section.
- Every action has its reverse: create has delete, start has stop, register has unregister, open has close.
- Every state has a way out; nobody is left on a screen with no button.
- Permissions are explicit for anon, players, the director and (later) staff.
- Related data is accounted for when something is cancelled or deleted.
- Public text players read is flagged for `sunny-review`.
