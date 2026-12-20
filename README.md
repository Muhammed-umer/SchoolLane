# ClickfieldAI

School transport app built with Next.js and Supabase. Sign in with a school-managed account.

## Run and share

Copy .env.example to .env.local and enter the Supabase values. Run npm ci followed by npm run dev, then open http://localhost:3000 locally. To share a link, deploy to an HTTPS Next.js host, set the environment variables there, and configure the host URL in Supabase Auth.

## Configure connected mode

1. Copy `.env.example` to `.env.local`. Restart or rebuild after setting public configuration. Set the Supabase URL and publishable key together, and set the service key only in server configuration. Use an HTTPS `APP_ORIGIN` for a hosted app. Set the same origin in Supabase Auth's site and redirect configuration. Staff invitations use the Apps Script queue. Follow [the staff email setup guide](integrations/apps-script/SETUP.md).
2. Apply the migrations in `supabase/migrations` in file order, or use `supabase db push` from a linked Supabase CLI project. Insert a `schools` record with a valid IANA time zone. Create the initial Management user in Supabase Auth, then insert their matching profile with `role = 'management'` and `setup_complete = true`. Disable public signup for an invite-only school. Use the app to add teachers, drivers, attendants, classes, vehicles, routes, students, and trips.
3. For parent onboarding, a class teacher or Management opens **People & vehicles → Upload parents** and uploads an Excel or CSV file with Student name and Parent email columns. Roll number, Parent name, and a second parent email are optional, and a template is available in the dialog. Set `INVITATION_SCHOOL_ID`. In the school's Apps Script project, set script properties `APP_URL` and `IMPORT_SECRET` (matching `INVITATION_IMPORT_SECRET`), and add an every-minute trigger for `processParentInvites`. Parents who already have an account are linked without an email.
4. Generate VAPID keys with the installed `web-push` package, and set the public key, private key, and contact subject in the environment. Have a trusted scheduler send a POST to `/api/push/dispatch` each minute with `Authorization: Bearer <NOTIFICATION_WORKER_SECRET>`. Delivery jobs are leased and retried. Expired subscriptions are removed. Use **Notifications → Enable push** to register a device. On iOS, open the installed Home Screen app before enabling push.
5. Configure the trusted GPS gateway to POST `/api/gps` with `Authorization: Bearer <GPS_INGEST_SECRET>` and `{ "tripId": "...", "vehicleId": "...", "lat": 45.52, "lng": -122.63, "recordedAt": "<ISO timestamp>" }`. The server accepts new positions only for the vehicle currently assigned to an active trip. The gateway can optionally include `nextStopId` and `etaMinutes`. An attendant or manager records stop progress and drop-off separately. Guardians can confirm home arrival after drop-off. For a live rollout, set `NEXT_PUBLIC_MAP_TILE_URL` and `NEXT_PUBLIC_MAP_TILE_ATTRIBUTION` for a provider licensed for the school’s expected usage.

6. Background jobs run from the same Apps Script project. Set script properties `APP_URL` (the HTTPS origin) and `WORKER_SECRET` (equal to `NOTIFICATION_WORKER_SECRET`). Add a time-driven trigger for `dispatchPushNotifications` every minute and one for `generateScheduledTrips` once a day. See [the setup guide](integrations/apps-script/SETUP.md).
7. For road-following routes and traffic-aware ETAs, set `ROUTING_PROVIDER` to `google` (Routes API key) or `mapbox` (access token) and set `ROUTING_API_KEY`. `osrm` uses `ROUTING_BASE_URL` and has no live traffic. The public OSRM demo server is for testing only. Restrict the key to the routing API. Then select **Routes & stops → Follow roads** on each route.
8. For tracking with the phone locked, open **People & vehicles → Vehicles → Add tracker**, install Traccar Client on a phone kept on that bus, and enter the server URL and device identifier shown. Turn off battery optimisation for the app.

### Weekly schedules

Under **Routes & stops**, use **Weekly schedule** to set a route, vehicle, crew, time, and weekdays, then **Add student to schedule** for regular riders. Trips and rosters for the next 14 days are created immediately and refreshed daily. **School closure** cancels that day's generated trips and notifies families. **Pause** stops future generation.

An assigned driver or attendant can also open **Live fleet**, select their running trip, and choose **Share phone GPS** while parked. Use one phone per trip. Allow location access over HTTPS and keep the fleet screen visible. Use a background tracker (Traccar Client) for continuous service when the phone is locked or the browser is in the background. Every source receives a server-calculated ETA, and a gateway may supply its own.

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

The database tests run the migrations in PostgreSQL-compatible PGlite with a minimal Auth fixture. The browser suite checks the public sign-in and configuration screens. For hosted rollout, verify the project with real Supabase Auth and Realtime sessions, a class roster upload, a tracker feed, and push on the school’s supported devices.
