// Demo accounts made by scripts/demo.mjs use this email domain. Nothing is ever emailed to it:
// the accounts are created already confirmed. The simulator only drives buses whose scheduled
// crew are demo accounts, so real staff (even on @clickfieldai.com) are never simulated.
export const demoDomain = 'demo.clickfieldai.com';
// Earlier demo data used these domains; still recognised so a switch-over never breaks the demo.
export const demoDomains = [demoDomain, 'clickfieldai.test', 'schoollane.test'];

// One-tap test logins on the sign-in page. These only open demo accounts made by
// scripts/demo.mjs (never management). If DEMO_PASSWORD is changed when reseeding, set
// NEXT_PUBLIC_DEMO_PASSWORD to the same value.
export const demoPassword = process.env.NEXT_PUBLIC_DEMO_PASSWORD || '123456';
export const demoLogins = [
  { label: 'Driver', detail: 'Bus A', email: `busa.driver@${demoDomain}` },
  { label: 'Attender', detail: 'Bus A', email: `busa.attender@${demoDomain}` },
  { label: 'Teacher', detail: 'Class 5 A', email: `class5a.teacher@${demoDomain}` },
  { label: 'Parent', detail: 'Aarav', email: `aarav.parent@${demoDomain}` },
];

export const isDemoEmail =(email: string | null | undefined) =>
  !!email && demoDomains.some((domain) => email.toLowerCase().endsWith(`@${domain}`));
