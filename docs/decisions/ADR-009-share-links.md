# ADR-009: Share links

## Status
Accepted

## Date
2026-12-24

## Context
The owner wants to hand a file or a folder to someone who has no account. ADR-001 says that there is one owner, and that stays so.

## Decision
A link holds 24 random bytes and opens one file or one folder. The address is the secret: there is nothing to sign in to.

- **Every link ends.** The owner picks a length from one hour to one year, and can end the link earlier. Links that never end are
  the ones people forget.
- **It only reads.** Visitors see names, sizes and content, and can download. No address under a link changes anything.
- **It stays inside the item.** A path from a visitor is checked twice: `storage.rs` keeps it in the served folder, and
  `for_guest` keeps it in the shared one after following links. Hidden names do not exist for visitors.
- **It goes with the item.** Renaming or moving keeps the link. Moving to the trash or deleting ends it.
- **One pack at a time.** A folder downloads as a ZIP that is kept for ten minutes, so asking often costs nothing.
- **Its own page.** `share.js` is small and holds nothing of the file manager. It asks search engines to stay away.

Links live in `shares.json` in the data folder. Making and ending one is in the activity log. The page of shared links shows how
often each was opened and when last.

## Alternatives considered
- **A password on each link.** The person who gets the link gets the password in the same message, so it adds little. It can come
  later without breaking existing links.
- **Accounts for guests.** Contradicts ADR-001.
- **Signed addresses without storage.** They can't be ended one by one.

## Consequences
- Whoever gets the address can pass it on. The end date limits this.
- The address appears in the browser history of the visitor and in the log of a proxy.
- A link carries the address under which the owner opened SilentFiles. On `localhost` it works only on that computer, and the page
  says so.
