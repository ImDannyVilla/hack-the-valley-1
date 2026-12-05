# Walk-in creatable combobox · local QA

Review-only UI fix on fresh `origin/main` after PR #138 merged. Fixture: `node tests/helpers/admin-events-browser.mjs`, synthetic sessions and fictional `Member Demo`, `Fresh Walker`, `Admin Guest` in local SQLite at `127.0.0.1:8801`. No production writes or mail.

## Rendered browser evidence

- **Organizer desktop, 1280×800:** type `Member`; dropdown shows two accounts distinguished by email and one inline **Create new user · Member** option. ArrowDown + Enter selects `other-member@example.com`. Search/listbox collapse; selected name/email, **Change**, and one **Check in** control remain. Create is removed from DOM and absent from the Tab path (Tab from Check in reaches photo input). [Selected desktop](walkin-combobox-organizer-desktop.png).
- **Organizer mobile, 390×844:** tap `member@example.com`. Selected state renders without search or Create; no horizontal overflow. [Selected mobile](walkin-combobox-organizer-mobile.png). **Change** clears and focuses search. Type `Fresh Walker`; dropdown contains inline Create only. ArrowDown + Enter carries the typed name into the name/email form; after `freshwalker@example.com` submit and reload, the scoped `older` instance shows **2 attendance / 0 advance signups**. [New-user form](walkin-combobox-create-mobile.png).
- **Admin desktop, 1280×800:** open Hack Hours cockpit from Events; select `member@example.com` from same-name results. Search and Create are gone; name/email, Change, and one Check in appear. [Selected desktop](walkin-combobox-admin-desktop.png).
- **Admin mobile, 390×844:** same selected state stays in viewport without overflow or a reachable Create option. [Selected mobile](walkin-combobox-admin-mobile.png). Change reopens search; `Admin Guest` yields inline Create, carries the name, and submits `admin-guest@example.com`. After reload, Hack Hours shows **1 attendance / 1 advance signup** (the existing signup is unchanged).
- All exercised pages reported no uncaught browser errors. The fixture server was stopped after QA.

## Gates

`node --test tests/walkin-events-ui.test.mjs` (new structural contract plus existing scoped lookup/attendance tests), `npm run check`, `node --check public/walkin-picker.js`, `npm test`, and `git diff --check`. Public signup rules and the event-scoped API are unchanged. Production signed-in acceptance remains outside this review-only request.
