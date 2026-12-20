# Staff invitations through Google Apps Script

Management selects People & vehicles > Invite staff. ClickfieldAI queues the request. A school-owned Apps Script run retrieves a pending invitation, requests a one-time code from Supabase Auth, sends it with MailApp, and acknowledges delivery. Supabase Auth verifies the code and stores the new password.

## Apply the database migration

In PowerShell, open the project folder and apply pending migrations.

```powershell
Set-Location -LiteralPath 'E:\Transport Management'
npx supabase db push --remote --dry-run
npx supabase db push --remote
```

The new migration is 202612190007_staff_invitations.sql. Earlier migrations run first if still pending. In Table Editor, confirm staff_invitations exists.

## Configure ClickfieldAI

Set APP_ORIGIN to the HTTPS URL where the app is deployed. Generate a shared secret locally with the following command and copy the output privately.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set the following environment variables on that deployment, in addition to the existing Supabase keys.

```dotenv
APP_ORIGIN=https://YOUR-HOSTED-APP
INVITATION_SCHOOL_ID=YOUR_SCHOOL_UUID
INVITATION_IMPORT_SECRET=YOUR_GENERATED_SECRET
```

Copy YOUR_SCHOOL_UUID from the schools table's id column. Redeploy after saving environment variables. Configure the same HTTPS origin in Supabase Authentication > URL Configuration. The scheduled Google script must be able to access the staff-delivery endpoint without an interactive hosting login.

## Copy the Google script

Open integrations/apps-script/Code.gs and copy the whole file into Code.gs in a standalone project at script.google.com. Replace the previous script contents, save, then open Project Settings > Script properties.

| Property              | Value                                                    |
| --------------------- | -------------------------------------------------------- |
| STAFF_INVITE_ENDPOINT | https://YOUR-HOSTED-APP/api/invitations/staff-delivery   |
| IMPORT_SECRET         | The same value as INVITATION_IMPORT_SECRET in ClickfieldAI |

If APP_URL is set (see Background jobs below), STAFF_INVITE_ENDPOINT is optional. Parent invitations use APP_URL and IMPORT_SECRET.

## Send one test invitation

1. In ClickfieldAI, sign in as Management, open People & vehicles, and select Invite staff. Use another email you control and select Class teacher, Driver, or Bus attendant. Save.
2. In Supabase Table Editor, open staff_invitations. The row should show pending.
3. In Apps Script, select processStaffInvites and click Run. Review and grant permission to send mail and access the app. Use the Google account the school wants as the sender.
4. Check the receiving inbox and spam folder. The queue should now show sent. The email includes the portal URL, username, and one-time code.
5. Open the portal in a private browser window, select I have an invitation code, enter the recipient email and code, and save a new password. The staff profile should show setup_complete = true.
6. In Management, assign the teacher to a class or the driver/attendant to an open trip.

After the manual test, open Apps Script > Triggers > Add trigger. Choose processStaffInvites, Time-driven, Minutes timer, Every minute. Add the same kind of trigger for processParentInvites, which sends parent invitations queued from class roster uploads.

## Inspect failures and retry

The staff_invitations status moves through pending, processing, and sent. Failed preparations or send errors show needs_review. If a run stops after Google accepted the email, processing can remain because the acknowledgement did not arrive. Inspect the inbox before resending. After five minutes, Management can submit Invite staff again with the same email and role to requeue an unactivated account. Codes are generated only at delivery and are not stored in the queue. The recipient can use the latest email's code.

A successful MailApp call means Google accepted the message for sending. Check the recipient inbox to confirm receipt. Staff invitations are capped at ten per run and respect the sender's remaining Apps Script quota.

Use the Supabase Auth email-code expiry setting to choose the activation window. This integration covers invitations. Any future password-recovery email flow must also be wired to a delivery service.

## Verification

The database regression test covers management-only queue insertion, duplicate queuing, exclusive claiming, and requeuing after a completed delivery. The production build verifies the API routes and UI. Test real Google delivery and Supabase Auth activation with your configured services.

## Background jobs: push delivery and weekly schedules

The same script runs ClickfieldAI's background jobs. Add these script properties.

| Property      | Value                                                          |
| ------------- | -------------------------------------------------------------- |
| APP_URL       | https://YOUR-HOSTED-APP (no trailing slash)                    |
| WORKER_SECRET | The same value as NOTIFICATION_WORKER_SECRET on the deployment |

Set NOTIFICATION_WORKER_SECRET, NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT (for example mailto:transport@your-school.example) on the deployment and redeploy. Then add these triggers.

| Function                  | Event source | Type                            |
| ------------------------- | ------------ | ------------------------------- |
| processStaffInvites       | Time-driven  | Minutes timer, every minute     |
| processParentInvites      | Time-driven  | Minutes timer, every minute     |
| dispatchPushNotifications | Time-driven  | Minutes timer, every minute     |
| generateScheduledTrips    | Time-driven  | Day timer, midnight to 1 am     |

Run each function once manually first to grant permissions. Without a push trigger, notifications appear in the app inbox, but no phone push is delivered.

## Reading trigger errors

Open **Executions** in the Apps Script sidebar and expand a failed run. The error text names the cause:

- **Configure script properties …**: a property is missing or misspelled.
- **HTTP 401**: IMPORT_SECRET or WORKER_SECRET differs from the deployment's value.
- **HTTP 404 / 3xx**: the endpoint URL is wrong, has a double slash, or the latest code is not deployed.
- **HTTP 503**: the deployment is missing environment variables. Set them and redeploy.
- **Authorization is required**: run the function once from the editor and approve the permissions.
