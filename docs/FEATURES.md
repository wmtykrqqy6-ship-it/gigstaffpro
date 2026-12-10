# Admin menu, Settings tabs and Settings > Features

Added 2026-12-10 at Dylan's request ("simplify GigStaffPro").

## Admin menu: 6 groups

The 13 admin tabs are grouped into 6. Each group has a row of sub-tabs under the main menu when it has more than one page.

| Group | Pages |
|---|---|
| Home | Dashboard, Applications, Post-event reports |
| Events | Events, Schedule |
| Sales | Leads, Clients, Messages |
| Crew | Staff, Time Clock, Payments |
| Logistics | Logistics |
| Settings | Settings |

The page ids did not change, so every link inside the app still works. The groups live in `src/utils/adminNav.js`. Badges (pending applications, reports) show on the sub-tab and add up on the group.

## Settings tabs by topic

Settings has 4 topics, each with its own tabs (`src/utils/settingsTabs.js`):

| Topic | Tabs |
|---|---|
| Company | System, Features, Access log |
| Pay | Pay rates, Positions |
| Places | Venues, Locations |
| Sales & Billing | Prices, Email, QuickBooks |

QuickBooks moved out of Prices into its own tab. Tab ids are unchanged.

## Menus by role

Sales managers see Sales first, then Events, then Settings (Prices and Email only). Full admins see everything. Details: `docs/CLIENT_SECURITY.md`.

## Settings > Features

Admins can switch whole parts of the app off. Nothing is deleted; switching a feature back on brings everything back.

| Feature | When off |
|---|---|
| Sales (CRM) | Leads, Clients and Messages leave the menu (the Sales group disappears). The hourly cron skips lead follow-ups, booked-client emails and balance reminders. Quote links already sent still open and can still be paid. |
| Logistics | The Logistics page, the workers' Logistics and Warehouse tabs and the "you're on a truck" notice are hidden. The cron skips day-before route reminders. |
| Time Clock | The admin Time Clock page and the workers' clock in/out card are hidden. |

Payments keeps its own switch (Settings > Company > System > Payment Tracking), and QuickBooks syncing keeps its own (Settings > Sales & Billing > QuickBooks).

Stored as one `settings` row: `setting_key = 'enabled_features'`, `setting_value = {"crm": true, "logistics": true, "timeclock": true}`. A missing row or key means ON. No SQL migration was needed: `settings` is already public-read and admin-write.

Code: `src/utils/features.js` (browser), `api/_lib/features.js` (cron, kept equal by its test), `src/components/settings/FeaturesCard.jsx`.

This is the first step toward offering GigStaffPro to other companies (SaaS); the app is still single-company.
