# Admin events and walk-in check-in — local verification

Fixture only; no production event, participant, email, or deployment write.

- `npm ci --no-audit --no-fund`, `npm run check`, `npm test` (459 passing), and focused `node --test tests/walkin-events-ui.test.mjs tests/events-admin-route-boundary.test.mjs tests/granular-access.test.mjs tests/hack-hours-cockpit.test.mjs tests/organizer-instances.test.mjs tests/event-platform.test.mjs` (146 passing).
- Run `node tests/helpers/admin-events-browser.mjs`, then open `http://127.0.0.1:8801/admin#events` and `/organizer`. The fixture signs in a synthetic global admin for `/admin` and an event-scoped organizer assigned only `older` for `/organizer`; all data lives in in-memory SQLite.
- Admin events at 1280×800 and 390×844: sorted by instance start descending, undated last; editor initially closed; create and edit exposed. Creating a fixture event worked; editing the selected Hack Hours instance and reloading preserved the updated series description. No horizontal document overflow at either width. Secondary actions remain under **More actions**.
- Admin live ops at 390×844: fresh walk-in on Hack Hours changed advance signups **1 → 1** and checked in **0 → 1**; retry stayed **1**. A registered attendee then changed checked in **1 → 2** while signups stayed **1**. Reload preserved the roster and counts. Empty roster on `older` still had the walk-in action.
- Scoped organizer at 390×844: `older` had an empty advance roster; walk-in form opened beside roster search, recorded `scoped@example.com` for `inst_older`, and document width stayed 390. API fixture rejects wrong event, wrong instance, missing consent and missing safety contact. No email-list callback or signup insertion is used on the walk-in path.

Fixture screenshots:

![Desktop events list](admin-events-desktop.png)
![Mobile events list](admin-events-mobile.png)
![Scoped organizer walk-in on mobile](organizer-walkin-mobile.png)

Production signed-in acceptance and release require separate HTV approval; this is a review-only PR.
