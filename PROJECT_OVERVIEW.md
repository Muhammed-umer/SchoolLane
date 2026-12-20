# ClickfieldAI project overview

ClickfieldAI is a school transport management application for one school. It brings together vehicle and route assignments, student boarding and drop-off records, family communication, and live vehicle positions.

The project was created for a company assessment. It now requires real Supabase configuration and school-managed accounts. The application starts with empty school data. Management and teachers enter the school's actual records.

## Purpose and use cases

| Use case | How the application handles it |
| --- | --- |
| School transport staff need fleet visibility | Management and teachers can view fleet information, routes, current trip status, and received vehicle positions. |
| A student needs a regular ride | Management creates a weekly schedule and adds the student once. Dated trips and rosters are created automatically for the next 14 days. |
| A student stays for a special class | Management assigns that student to a separate later trip for the relevant date. |
| Two siblings travel together | Both children can have separate rider records on the same trip. |
| Two siblings travel on different vehicles | A single verified guardian account can access each child's assigned trips. |
| A bus is replaced | Management changes the vehicle on an open trip. The roster stays with the trip, and affected guardians receive an update. |
| A student gets off the bus | The attendant or management records the drop-off. Guardians receive a transport update. |
| A child reaches home | A verified guardian confirms home arrival after the drop-off has been recorded. |
| Staff need to speak with families | Class and vehicle chat groups are created automatically and use assignment-based membership. |
| A staff member leaves | Management suspends access and reassigns their classes and open trips. |

The regular and special-class journeys are separate dated trip records. Weekly schedules generate them automatically, and one-off trips can still be created by hand.

## Weekly schedules and closures

A weekly schedule holds a route, vehicle, crew, departure time, weekdays, start date, and optional end date, plus its regular riders and their stops. Trips and rosters are generated for the next 14 days (SCHEDULE_HORIZON_DAYS). Generation runs when a schedule or rider is saved, from **Create upcoming trips**, and daily from the scheduler. It is idempotent: an existing trip for a schedule and date is never duplicated, and only missing riders are added to trips that have not started. Riders who conflict with another trip at the same time, or who exceed capacity, are skipped.

Pausing a schedule stops future generation without touching trips already created. A school closure date cancels that day's generated trips that have not started (families are notified) and prevents them from being recreated. Removing the closure and creating upcoming trips restores them.

## Single-school setup

The database has one row in the schools table for this deployment. That row contains the school's name and timezone.

The school_id on related records ties staff, students, vehicles, classes, routes, and trips to the configured school. Database access rules use that association. INVITATION_SCHOOL_ID identifies the same school for the Apps Script integrations.

The schema can hold additional school rows, but this deployment uses one school and has no school-selection workflow. The initial school record and Management account are created during setup.

## Users and permissions

The product has three portal categories. Staff permissions are stored as teacher, driver, or attendant roles.

| Portal | Role | Implemented actions |
| --- | --- | --- |
| Management | management | Add vehicles, classes, students, routes, stops, and dated trips. Assign students, class teachers, drivers, and attendants. Invite staff. Replace vehicles. View the fleet and school chat groups. Suspend or restore staff access and change staff roles after reassigning their responsibilities. |
| Staff | teacher | Access assigned class rosters, add students to their classes, record boarding or absence for those students, view school fleet information, and communicate in assigned class groups. Upload a class roster file (Excel or CSV) to invite parents. |
| Staff | attendant | Access assigned trips, start and complete trips, confirm each stop in one step (stop check), correct individual riders, share phone GPS, and participate in vehicle chats. |
| Staff | driver | Access assigned trips, share phone GPS during a running trip, and receive vehicle group messages. Message sending is restricted during an active trip. |
| Parent | parent | Access linked children and trips, receive notifications, join applicable class and vehicle groups, enable push, and confirm home arrival. |

Database row-level security and server-side checks enforce access. Navigation visibility follows the role. Students are roster records linked to guardians.

Staff suspension preserves history and assignments, blocks app and group access, and removes registered push devices. Management can restore access. Staff account changes are recorded in staff_account_events.

## Transport workflow

1. Management adds vehicles and staff, creates classes, and assigns teachers.
2. Management or the assigned teacher adds students.
3. Management creates routes with ordered stops, then either a weekly schedule (recommended) or a one-off dated trip with a vehicle, driver, and attendant.
4. Management assigns each student to pickup and drop-off stops on the schedule (applied to every generated trip) or on a single trip.
5. A parent can mark a child as not travelling on today's or tomorrow's ride until the bus passes the pickup stop, and can undo it in that time. The attendant and driver are notified. The teacher, attendant, or management can also record boarding or absence within their permitted scope.
6. Management or the assigned attendant starts the trip. Boarded students' guardians receive the departure update.
7. The assigned device supplies live positions. Guardians are alerted when the bus approaches their child's stop. 
8. At each stop the attendant sees a stop check: who boards there, who gets off there, and how many are on board. One tap confirms the whole stop and moves the trip to the next stop. If anyone is missing, the attendant taps "Not all" and unticks only them: a missing pickup is marked absent, and a student who stays on stays on board and is flagged until their drop-off is recorded from the roster. Guardians receive boarding and drop-off updates as usual.
9. A guardian can confirm home arrival. Trips with students still recorded as onboard cannot be completed.

A route is the ordered stop list. A trip is one scheduled run of that route. A rider record connects one student to that run. GPS arrival, student drop-off, and home confirmation are separate records and actions.

The database validates route stop order, basic capacity, staff role assignments, selected overlapping assignments, and active vehicle/crew uniqueness. It does not yet perform full journey-duration overlap planning or automatic route optimization.

## GPS and maps

Three position sources are implemented.

- A background tracker app on a phone kept on the bus (Traccar Client, free for Android and iOS) reports with the screen locked. Management issues a private device identifier per vehicle under **People & vehicles → Vehicles → Add tracker**. The app posts to /api/gps/tracker. Positions are used only while that vehicle has a running trip, and other positions are acknowledged and discarded. Only a SHA-256 hash of the identifier is stored, and reissuing it disconnects the old phone.
- Phone GPS is available to the assigned driver or attendant on a running trip. The user enables it while parked, grants location access, and keeps Live fleet visible. Position acquisition runs approximately every 12 seconds. Browser restrictions and connectivity affect delivery.
- The protected /api/gps endpoint accepts a position from a trusted tracker gateway for the vehicle currently assigned to the running trip. The gateway supplies trip ID, vehicle ID, latitude, longitude, and capture time.

Supabase Realtime updates authorized viewers when stored positions change. A polling refresh provides a fallback. The app marks positions older than 45 seconds as tracking delayed. Older captured readings do not replace newer positions.

The map shows bus markers and route lines. A configured raster tile provider supplies the geographic background.

### Routing and ETA

The routing integration (ROUTING_PROVIDER) supports Google Routes API (traffic-aware), Mapbox Directions (driving-traffic), and OSRM (self-hosted, no live traffic). **Follow roads** on a route card stores road-following geometry for the map. Changing any stop clears it until it is rebuilt.

After each accepted position from any source, the server refreshes the ETA to the next stop, at most once per ETA_REFRESH_SECONDS (default 60) per trip. An ETA reported by a gateway is kept as-is. Without a provider, the ETA is a straight-line estimate (about 1.4× distance at 20 km/h). Marking a stop passed clears the ETA so it is recalculated for the following stop.

### Approach alerts

When a stored position comes within the school's approach radius (schools.approach_radius_m, default 700 m) of the trip's next stop, guardians are notified once per trip and stop. This covers riders still expected at that pickup stop (excluding the first stop) and boarded riders whose drop-off is that stop. Absent riders are excluded. GPS alerts do not record boarding, drop-off, or stop progress.

Phone browser tracking pauses while the page is hidden. Use the background tracker app for locked-screen tracking.

## Invitations and email

Both invitation workflows use Google Apps Script MailApp for delivery. Supabase Auth generates one-time codes, verifies activation, and manages passwords. Invitation codes are sent to the recipient and are not stored in the invitation tables.

### Staff invitations

1. Management submits Invite staff from People & vehicles.
2. The server queues the request in staff_invitations.
3. Apps Script processStaffInvites claims a pending request through the protected staff-delivery API.
4. The server generates the activation code and creates the school staff profile.
5. Apps Script emails the portal URL, recipient email, and one-time code.
6. The recipient selects I have an invitation code and creates a password.
7. Management assigns the activated staff member to classes or trips.

The queue tracks pending, processing, sent, and needs_review. Retry handling avoids concurrent processing. Management can requeue an unactivated account after reviewing delivery status. Google accepting an email for delivery does not establish that the recipient received it.

### Parent invitations

1. The class teacher (or Management) opens **People & vehicles → Upload parents**, picks the class, and uploads an Excel (.xlsx) or CSV file. Required columns are Student name and Parent email. Roll number, Parent name, and a second parent email are optional. A template is available in the dialog. Columns are matched by header name, so the column order does not matter.
2. The app shows a preview and flags rows with a missing name, a missing email, or an invalid email.
3. The server matches each row to a student in that class by roll number, then by exact name, and adds students who are not on the roster yet. Duplicate names without roll numbers are reported instead of guessed.
4. Parents who already have an active account are linked to the child immediately, with no email. Unactivated or new parents are queued in parent_invitations. A teacher can only upload for their own classes.
5. Apps Script processParentInvites claims queued invitations through the protected parent-delivery API. New accounts are created at that point and the waiting children are linked. The script emails the portal URL, the one-time code, and the children's names.
6. The Students list shows each child's parent status: no parent linked, invite queued, parent invited, needs review, or parent active.

Re-uploading the same file is safe. Parents sent a code in the last 24 hours, or with a delivery in progress, are not emailed again. After 24 hours, an unactivated parent receives a new code.

Emails are sent from the Google account that authorizes the script or creates the time-driven trigger. The sender display name is ClickfieldAI Transport.

The supplied script is in [Code.gs](integrations/apps-script/Code.gs). Follow [the email setup guide](integrations/apps-script/SETUP.md). Password-recovery email needs its own delivery integration if added to the application.

## Chat and notifications

Class groups are created when classes are added. Vehicle groups are created when vehicles are added.

Class membership includes the assigned teacher and verified guardians of students in that class. Vehicle membership includes assigned drivers, attendants, and eligible guardians through applicable trip rosters. Management has school-scoped oversight. Membership follows assignment changes, and message-history rules limit a newly assigned user's access to earlier conversations.

Chat messages are saved in PostgreSQL and received through Supabase Realtime. Messages support pagination and duplicate request handling. Group updates and transport events create per-user in-app notifications.

Web Push registration and delivery are implemented using a service worker and VAPID keys. The server queues deliveries and handles retry scheduling and expired subscriptions. A trusted scheduler must call /api/push/dispatch for delivery. Lock-screen text is generic, and the signed-in app shows details. Push requires user permission and supported browser/PWA behavior.

Notifications cover messages, departures, cancellations (including closures), vehicle changes, stop approach alerts, boarding, drop-off, and home confirmation.

## Interface

- Forest green navigation, warm cream backgrounds, muted gold primary actions, and readable status colors.
- Responsive layouts for desktop and mobile.
- Desktop sidebar and mobile bottom navigation with icons and labels.
- Fixed mobile header and bottom bar, with the content area scrolling between them.
- Directional mobile tab animations and a moving active-tab highlight.
- Reduced-motion support and disabled scroll bounce.
- Installable PWA manifest and icons.

## Technology and database

| Component | Implementation |
| --- | --- |
| Application | Next.js App Router, React, and TypeScript |
| Accounts | Supabase Auth |
| Database | Supabase PostgreSQL with row-level security |
| Live events | Supabase Realtime |
| Invitation email | Google Apps Script MailApp |
| Push | Web Push, VAPID, and a service worker |
| Hosting | Next.js deployment with server-side API routes |

The main records are schools, profiles, trip_schedules, schedule_riders, school_closures, vehicle_trackers, classes, students, guardians, vehicles, routes, route_stops, trips, riders, trip_positions, rooms, messages, notifications, push_subscriptions, push_deliveries, parent_invitations, parent_invitation_students, staff_invitations, and staff_account_events.

Nine versioned migration files define the schema, access functions, chat history, guardian arrival confirmation, staff access management, phone GPS, staff invitation queue, weekly schedules with routing, approach alerts, and tracker devices, and the parent roster upload queue. They are in [supabase/migrations](supabase/migrations).

API endpoints include /api/invitations/staff, /api/invitations/staff-delivery, /api/invitations/parents, /api/invitations/parent-delivery, /api/gps, /api/gps/phone, /api/gps/tracker, /api/trackers, /api/routes/path, /api/schedules/generate, /api/push/subscriptions, and /api/push/dispatch.

## Setup and live verification still required

1. Apply pending migrations to the intended Supabase project.
2. Create the single school row and initial Management account/profile.
3. Set Supabase credentials and application origin in local and hosted environment configuration.
4. Configure invitation school ID, shared secret, Apps Script properties, Google authorization, and scheduled triggers.
5. Have teachers upload their class roster files to invite parents.
6. Add the school's actual staff, classes, students, vehicles, stops, routes, and trips.
7. Configure map tiles, a routing provider, tracker phones, VAPID keys, and the Apps Script job triggers (push every minute, trip generation daily).
8. Test invitations, first-login setup, role access, chat, GPS, and push using real accounts and supported phones.

Local database regression tests cover core access rules, sibling assignments, chat permissions, trip status changes, staff suspension, authenticated phone GPS, staff invitation queue behavior, schedule generation and closures, approach alert deduplication, tracker gating, ETA guards, and route geometry invalidation. Browser tests currently cover setup/sign-in screens after removal of sample accounts. Build and type checks have passed during development. Live delivery and hosted workflows require verification with the configured external services.

## Project entry points

| Path | Purpose |
| --- | --- |
| app/ | Pages, global styling, PWA metadata, and API routes |
| components/ | Dashboard, map, chat, trip, and management screens |
| lib/ | Shared models and Supabase clients |
| supabase/migrations/ | Database migrations |
| integrations/apps-script/ | Google mail automation and setup guide |
| tests/ | Database and browser checks |
| README.md | Run and configuration instructions |

Keep real credentials in local or hosted environment settings. This overview contains no API key values.

## Demo data and bus simulator

- `npm run demo:seed` fills the school with 4 buses (Bus A–D) on 4 Erode routes with road-following
  paths, 2 classes (5th A, 6th A) of 40 students, one parent per student, a driver and attender per
  bus and a teacher per class. Every bus carries 20 students. All demo accounts use `@demo.clickfieldai.com`
  addresses (no email is sent) and sign in with `DEMO_PASSWORD`. The sign-in list is written to
  `docs/demo-accounts.md`. `npm run demo:clear` removes all of it.
- Management sees a **Demo simulator** button on Live fleet (only when demo buses exist). It opens a
  panel: **Simulate all buses** or one bus at a time, at real time or 5×/10×/20× speed. Each bus starts a
  trip from its weekly schedule, sends a position every 2 seconds along its road path with an ETA,
  checks every stop (pickups board, school drop-off), and completes the trip. Parents, crew and
  teachers watch it live and get the normal alerts. It runs in the management browser tab.
- Positions go through `/api/demo/gps` (management only). It only accepts demo buses, meaning buses
  whose driver or attender is a `@demo.clickfieldai.com` account, so real buses never get simulated positions. Demo crew
  phones do not start phone GPS on their own, so a real location never fights the simulator.
