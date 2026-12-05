# Walk-in name-first lookup · local QA

Review-only follow-up to PR #137. Fixture: `node tests/helpers/admin-events-browser.mjs` on `127.0.0.1:8801`; synthetic SQLite users, sessions, event instances and an advance signup. No production API or email service used.

## Browser exercise

- Desktop 1280×800, `/admin?qa=fields-hidden#events`: open Hack Hours cockpit, open walk-in, type `Member`. Two `Member Demo` matches appear with distinct emails. New-user name/email inputs remain visually hidden (`display: none`) until **Create new user** is chosen. No horizontal document overflow. [Desktop screenshot](walkin-name-lookup-desktop.png).
- Mobile 390×844, `/admin?qa=mobile-picker#events`: lookup options remain readable and tappable, with distinct emails; no document overflow. [Admin mobile screenshot](walkin-name-lookup-admin-mobile.png).
- Desktop `/organizer`: type `Member`, ArrowDown + Enter selects `other-member@example.com`; check-in persists for the scoped `older` instance (attendance 1, advance signups 0). Reload keeps the row.
- Mobile `/organizer`: tap the other same-name account; selected email is explicitly shown and creation fields stay hidden. [Organizer mobile screenshot](walkin-name-lookup-mobile.png). On the same fixture, **Create new user** shows only name/email; existing email is rejected with 409, then `fresh-walker@example.com` succeeds. After reload: attendance 2, advance signups 0; no horizontal document overflow.

## Automated boundaries

`node --test tests/walkin-events-ui.test.mjs` exercises organizer authorization, wrong-event and wrong-instance denial, short/email-only queries, limited result fields, same-name email disambiguation, explicit existing/new modes, collision and retry, direct attendance, no emergency-contact insert, and stable counts. `npm run check`, `npm test`, and `git diff --check` are broad gates. Public signup requirements are not edited.

## Release boundary

No production writes, organization email, merge, or deploy. Signed-in production acceptance remains for an approved release.
