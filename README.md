# SchoolLane

School transport app built with Next.js and Supabase. Sign in with a school-managed account.

## Run and share

Copy .env.example to .env.local and enter the Supabase values. Run npm ci followed by npm run dev, then open http://localhost:3000 locally. To share a link, deploy to an HTTPS Next.js host, set the environment variables there, and configure the host URL in Supabase Auth.

## Configure connected mode

1. Copy `.env.example` to `.env.local`. Restart or rebuild after setting public configuration. Set the Supabase URL and publishable key together, and set the service key only in server configuration. Use an HTTPS `APP_ORIGIN` for a hosted app. Set the same origin in Supabase Auth's site and redirect configuration. Staff invitations use the Apps Script queue. Follow [the staff email setup guide](integrations/apps-script/SETUP.md).
2. Apply the migrations in `supabase/migrations` in file order, or use `supabase db push` from a linked Supabase CLI project. Insert a `schools` record with a valid IANA time zone. Create the initial Management user in Supabase Auth, then insert their matching profile with `role = 'management'` and `setup_complete = true`. Disable public signup for an invite-only school. Use the app to add teachers, drivers, attendants, classes, vehicles, routes, students, and trips.
3. For parent onboarding, create a private Google Sheet per class with the headers in `integrations/apps-script/Code.gs`. Map each spreadsheet ID to its class UUID in `INVITATION_SHEETS` and set `INVITATION_SCHOOL_ID`. Put the script in a school-controlled standalone Apps Script project. Configure script properties `SPREADSHEET_IDS`, `INVITE_ENDPOINT` and `IMPORT_SECRET`, with the endpoint set to the HTTPS `/api/invitations/import` URL and the secret matching `INVITATION_IMPORT_SECRET`. Install a time-driven trigger for `processParentInvites`. Use `Resend` as an explicit retry after reviewing an uncertain mail-delivery state. Additional children link to the existing guardian account.
4. Generate VAPID keys with the installed `web-push` package, and set the public key, private key, and contact subject in the environment. Have a trusted scheduler send a POST to `/api/push/dispatch` each minute with `Authorization: Bearer <NOTIFICATION_WORKER_SECRET>`. Delivery jobs are leased and retried. Expired subscriptions are removed. Use **Notifications → Enable push** to register a device. On iOS, open the installed Home Screen app before enabling push.
5. Configure the trusted GPS gateway to POST `/api/gps` with `Authorization: Bearer <GPS_INGEST_SECRET>` and `{ "tripId": "...", "vehicleId": "...", "lat": 45.52, "lng": -122.63, "recordedAt": "<ISO timestamp>" }`. The server accepts new positions only for the vehicle currently assigned to an active trip. The gateway can optionally include `nextStopId` and `etaMinutes`. An attendant or manager records stop progress and drop-off separately. Guardians can confirm home arrival after drop-off. For a live rollout, set `NEXT_PUBLIC_MAP_TILE_URL` and `NEXT_PUBLIC_MAP_TILE_ATTRIBUTION` for a provider licensed for the school’s expected usage.

An assigned driver or attendant can also open **Live fleet**, select their running trip, and choose **Share phone GPS** while parked. Use one phone per trip. Allow location access over HTTPS and keep the fleet screen visible. Use the tracker gateway for continuous service when the phone is locked or the browser is in the background. Phone GPS sends positions only, while a gateway may also supply an ETA.

### Manage staff access

- Open **People & vehicles → Staff → Manage** to suspend, restore, or change an account’s staff role. Account suspension blocks app access and group messages, and removes registered push devices. The person sets up notifications again after restoration.
- Existing assignments remain visible for management. Use **People & vehicles → Classes → Assign** to change a class teacher and **Routes & stops → Trip schedule → Assign crew** to change an open trip’s driver or attendant. Reassign these before changing that person’s role. A trip with suspended or unactivated crew cannot start until management replaces the unavailable assignment.
- Suspension preserves the account and its history. The service-side `staff_account_events` table records account changes. If a staff member leaves, leave their account suspended and replace their assignments. A restored account can access its current assignments again.

### Permissions and group membership

| Group      | Membership                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| Class      | The assigned teacher and verified guardians of students on the current class roster                        |
| Vehicle    | The assigned driver and attendant plus verified guardians of students on applicable trips for that vehicle |
| Management | School-scoped group access for oversight                                                                   |

Groups are created when the class or vehicle is added. Student, guardian, trip, and substitution changes determine access automatically. Notifications use an in-app inbox and generic lock-screen text. A newly assigned user can read group history from the start of their current assignment. Drivers can receive messages during an active trip and send messages after it ends.

## Verification

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

The database tests run the migrations in PostgreSQL-compatible PGlite with a minimal Auth fixture. The browser suite checks the public sign-in and configuration screens. For hosted rollout, verify the project with real Supabase Auth and Realtime sessions, a class-specific Sheet, a tracker feed, and push on the school’s supported devices.
