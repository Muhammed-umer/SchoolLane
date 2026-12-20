// Demo accounts made by scripts/demo.mjs use this email domain (it cannot receive mail).
// The simulator only drives buses whose scheduled crew are demo accounts.
export const demoDomain = 'schoollane.test';

export const isDemoEmail = (email: string | null | undefined) =>
  !!email && email.toLowerCase().endsWith(`@${demoDomain}`);
