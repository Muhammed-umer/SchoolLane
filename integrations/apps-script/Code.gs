// Standalone Google Apps Script. Install a time-driven trigger for processParentInvites.
// Sheet columns: Student ID | Parent email | Status | Request ID | Processed at | Issue
// Staff enter verified addresses and student IDs. Set status to Resend for an explicit renewal.
function processParentInvites() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const config = PropertiesService.getScriptProperties();
    const sheetIds = JSON.parse(config.getProperty('SPREADSHEET_IDS') || '[]');
    const endpoint = config.getProperty('INVITE_ENDPOINT');
    const secret = config.getProperty('IMPORT_SECRET');
    if (!endpoint || !endpoint.startsWith('https://') || !secret || !sheetIds.length) throw new Error('Configure the invitation integration first.');
    let remaining = Math.min(25, MailApp.getRemainingDailyQuota());
    sheetIds.forEach(function(sheetId) {
      const sheet = SpreadsheetApp.openById(sheetId).getSheetByName('Invitations');
      if (!sheet || sheet.getLastRow() < 2 || remaining <= 0) return;
      const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getDisplayValues();
      for (let i = 0; i < rows.length && remaining > 0; i++) {
        const [studentId, email, state, priorRequest] = rows[i];
        const resend = state === 'Resend';
        if (!studentId || !email || (state && state !== 'Pending' && !resend)) continue;
        const row = i + 2;
        const requestId = resend || !priorRequest ? Utilities.getUuid() : priorRequest;
        const entry = { sheetId, studentId: studentId.trim(), email: email.trim(), requestId, resend };
        sheet.getRange(row, 3, 1, 4).setValues([['Pending', requestId, '', '']]);
        SpreadsheetApp.flush();
        try {
          const result = importRequest_(endpoint, secret, entry);
          if (result.action === 'review') throw new Error('A previous send needs review. Use Resend to issue a new code.');
          if (result.action === 'send') {
            MailApp.sendEmail({ to: entry.email, subject: 'Set up your SchoolLane account', name: 'SchoolLane Transport', body:
              'Open ' + result.portal + ' and choose “I have an invitation code”.\n\nEmail: ' + entry.email +
              '\nOne-time code: ' + result.activationCode + '\n\nAfter verification you will set your own password.' });
            remaining--;
            importRequest_(endpoint, secret, Object.assign({}, entry, { action: 'sent' }));
          }
          sheet.getRange(row, 3, 1, 4).setValues([[result.action === 'send' ? 'Sent' : 'Linked', requestId, new Date(), '']]);
        } catch (error) {
          // Keep the original error body and the one-time code out of the spreadsheet and execution logs.
          sheet.getRange(row, 3, 1, 4).setValues([['Needs review', requestId, new Date(), 'Verify this row and check whether mail was sent before using Resend.']]);
        }
      }
    });
  } finally {
    lock.releaseLock();
  }
}

function importRequest_(endpoint, secret, entry) {
  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + secret },
    payload: JSON.stringify(entry), followRedirects: false, muteHttpExceptions: true,
  });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) throw new Error('The school portal rejected this row.');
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
    const endpoint = config.getProperty('STAFF_INVITE_ENDPOINT');
    const secret = config.getProperty('IMPORT_SECRET');
    if (!endpoint || !endpoint.startsWith('https://') || !secret) {
      throw new Error('Configure STAFF_INVITE_ENDPOINT and IMPORT_SECRET.');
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
          subject: 'Set up your SchoolLane staff account',
          name: 'SchoolLane Transport',
          body: 'Your school invited you to SchoolLane.\n\nOpen ' + job.portal +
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
        throw new Error('Staff invitation delivery needs review. Check the queue before re-inviting.');
      }
    }
  } finally {
    lock.releaseLock();
  }
}
