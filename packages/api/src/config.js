import 'dotenv/config';

// Read once at start. A missing secret stops the start: there are no built-in defaults for secrets.
const required = (name, check = (v) => v.length >= 32, hint = 'at least 32 characters') => {
  const value = process.env[name] || '';
  if (!check(value)) {
    throw new Error(`${name} is not set or not valid (${hint}). See .env.example.`);
  }
  return value;
};

export const config = {
  sessionSecret: required('SESSION_SECRET'),
  encryptionKey: required('ENCRYPTION_KEY', (v) => /^[0-9a-f]{64}$/i.test(v), '64 hexadecimal characters'),
  production: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT) || 3001,
  webUrl: process.env.WEB_URL || 'http://localhost:3000',
  apiUrl: process.env.API_URL || process.env.WEB_URL || 'http://localhost:3001',
  // New accounts without an invitation. Set to "false" on a private install.
  signupEnabled: process.env.SIGNUP_ENABLED !== 'false',
  emailEnabled: Boolean(process.env.RESEND_API_KEY),
  // Folder with the built web app; when set, this process serves it too.
  webDist: process.env.WEB_DIST || '',
  runWorker: process.env.RUN_WORKER === 'true',
  // Repos, sites and so on whose findings never come in, separated by commas.
  refusedTargets: (process.env.IMPORT_REFUSE || '').split(',').map((s) => s.trim()).filter(Boolean),
  // Where a ticket number leads, for example https://tickets.example.com/{id}
  ticketUrl: process.env.TICKET_URL || '',
};
