// Standalone Google Apps Script for ClickfieldAI email delivery and background jobs.
// Script properties: APP_URL, IMPORT_SECRET (invitations), WORKER_SECRET (jobs), STAFF_INVITE_ENDPOINT (optional).

/**
 * Sends parent invitations queued when a teacher or management uploads a class roster file
 * (People & vehicles > Classes > Upload parents). Install a time-driven trigger, every minute.
 */
function processParentInvites() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const config = PropertiesService.getScriptProperties();
    const base = (config.getProperty('APP_URL') || '').replace(/\/+$/, '');
    const secret = config.getProperty('IMPORT_SECRET');
    if (!base.startsWith('https://') || !secret) {
      throw new Error('Configure script properties APP_URL (https://YOUR-HOSTED-APP) and IMPORT_SECRET.');
    }
    const endpoint = base + '/api/invitations/parent-delivery';
    const limit = Math.min(25, MailApp.getRemainingDailyQuota());
    for (let index = 0; index < limit; index++) {
      const job = importRequest_(endpoint, secret, { action: 'next' });
      if (job.action === 'empty') return;
      if (job.action === 'review' || job.action === 'linked') continue;
      let sent = false;
      try {
        const children = (job.children || []).length
          ? '\n\nYour account is linked to: ' + job.children.join(', ') + '.'
          : '';
        MailApp.sendEmail({
          to: job.email,
          subject: 'Set up your ClickfieldAI parent account',
          name: 'ClickfieldAI Transport',
          body: 'Your child\'s school uses ClickfieldAI for school transport updates.' + children +
            '\n\nOpen ' + job.portal + ' and choose “I have an invitation code”.\n\nEmail: ' + job.email +
            '\nOne-time code: ' + job.activationCode +
            '\n\nAfter verification, create your own password. You can then follow the bus, get stop and drop-off alerts, and message the class teacher.' +
            '\nIf the code expires, ask the class teacher to upload your details again.'
        });
        sent = true;
        importRequest_(endpoint, secret, { action: 'sent', id: job.id, claimId: job.claimId });
      } catch (issue) {
        if (!sent) importRequest_(endpoint, secret, { action: 'failed', id: job.id, claimId: job.claimId });
        // Do not log the email or activation code.
        throw new Error('Parent invitation delivery needs review (' + (sent ? 'acknowledgement failed' : 'mail not sent') + ').');
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function importRequest_(endpoint, secret, entry) {
  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + secret },
    payload: JSON.stringify(entry), followRedirects: false, muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    // Status codes only: never log bodies, which can contain addresses or one-time codes.
    throw new Error('The school portal returned HTTP ' + status + describeStatus_(status));
  }
  return JSON.parse(response.getContentText());
}

/**
 * Sends staff invitations queued by Management > Invite staff.
 * Install a time-driven trigger for this function under the school mail account.
 * Properties: STAFF_INVITE_ENDPOINT and IMPORT_SECRET.
 */
function processStaffInvites() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const config = PropertiesService.getScriptProperties();
    const base = (config.getProperty('APP_URL') || '').replace(/\/+$/, '');
    const endpoint = config.getProperty('STAFF_INVITE_ENDPOINT') || (base && base + '/api/invitations/staff-delivery');
    const secret = config.getProperty('IMPORT_SECRET');
    if (!endpoint || !endpoint.startsWith('https://') || !secret) {
      throw new Error('Configure script properties APP_URL (or STAFF_INVITE_ENDPOINT) and IMPORT_SECRET.');
    }
    const limit = Math.min(10, MailApp.getRemainingDailyQuota());
    for (let index = 0; index < limit; index++) {
      const job = importRequest_(endpoint, secret, { action: 'next' });
      if (job.action === 'empty') return;
      if (job.action === 'review') continue;
      let sent = false;
      try {
        MailApp.sendEmail({
          to: job.email,
          subject: 'Set up your ClickfieldAI staff account',
          name: 'ClickfieldAI Transport',
          body: 'Your school invited you to ClickfieldAI.\n\nOpen ' + job.portal +
            ' and choose “I have an invitation code”.\n\nEmail: ' + job.email +
            '\nOne-time code: ' + job.activationCode +
            '\n\nAfter verification, create your own password. If the code expires, ask management to invite the same email again.'
        });
        sent = true;
        importRequest_(endpoint, secret, { action: 'sent', id: job.id, claimId: job.claimId });
      } catch (issue) {
        if (!sent) {
          importRequest_(endpoint, secret, { action: 'failed', id: job.id, claimId: job.claimId });
        }
        // Do not log the email or activation code. Management can requeue after review.
        throw new Error('Staff invitation delivery needs review (' + (sent ? 'acknowledgement failed' : 'mail not sent') +
          '). Check the queue before re-inviting.');
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function describeStatus_(status) {
  if (status === 401) return ' (the secret does not match INVITATION_IMPORT_SECRET / NOTIFICATION_WORKER_SECRET on the deployment).';
  if (status === 404) return ' (check the endpoint URL and that the latest code is deployed).';
  if (status === 503) return ' (the deployment is missing environment variables; redeploy after setting them).';
  if (status >= 300 && status < 400) return ' (the URL redirects: remove any double slash or use the final https:// address).';
  return '.';
}

/**
 * Background jobs for ClickfieldAI. Script properties:
 *   APP_URL        https://YOUR-HOSTED-APP   (no trailing slash)
 *   WORKER_SECRET  the same value as NOTIFICATION_WORKER_SECRET on the deployment
 * Triggers: dispatchPushNotifications every minute; generateScheduledTrips once a day (e.g. 1–2 am).
 */
function dispatchPushNotifications() {
  const result = callJob_('/api/push/dispatch');
  if (result && Object.keys(result).length) console.log('Push deliveries: ' + JSON.stringify(result));
}

function generateScheduledTrips() {
  console.log('Scheduled trips: ' + JSON.stringify(callJob_('/api/schedules/generate')));
}

function callJob_(path) {
  const config = PropertiesService.getScriptProperties();
  const base = (config.getProperty('APP_URL') || '').replace(/\/+$/, '');
  const secret = config.getProperty('WORKER_SECRET');
  if (!base.startsWith('https://') || !secret) throw new Error('Configure script properties APP_URL and WORKER_SECRET.');
  const response = UrlFetchApp.fetch(base + path, {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + secret },
    payload: '{}', followRedirects: false, muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) throw new Error(path + ' returned HTTP ' + status + describeStatus_(status));
  return JSON.parse(response.getContentText() || '{}');
}
