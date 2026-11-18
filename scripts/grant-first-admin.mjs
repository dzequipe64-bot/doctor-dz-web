import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { execFileSync } from 'node:child_process';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const projectId = process.env.FIREBASE_PROJECT_ID;
const email = process.argv[2]?.trim().toLowerCase();
const useGcloudCredential = process.argv.includes('--gcloud');

if (!projectId || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: FIREBASE_PROJECT_ID=<project-id> node scripts/grant-first-admin.mjs <verified-email> [--gcloud]');
  process.exit(1);
}

let credential;
if (useGcloudCredential) {
  try {
    execFileSync('gcloud', ['auth', 'print-access-token'], { stdio: 'ignore' });
  } catch (error) {
    console.error('Could not use the active gcloud account. Run gcloud auth login and try again.');
    process.exit(1);
  }

  credential = {
    async getAccessToken() {
      const accessToken = execFileSync('gcloud', ['auth', 'print-access-token'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (!accessToken) {
        throw new Error('gcloud returned an empty access token.');
      }
      return { access_token: accessToken, expires_in: 3600 };
    },
  };
} else {
  credential = applicationDefault();
}

const app = initializeApp({
  credential,
  projectId,
});
const auth = getAuth(app);

let account;
try {
  account = await auth.getUserByEmail(email);
} catch {
  console.error('Could not find the Firebase account for that email.');
  process.exitCode = 1;
  await app.delete();
  process.exit();
}

if (account.disabled || !account.emailVerified) {
  console.error('The Firebase account must be enabled and its email must be verified.');
  await app.delete();
  process.exit(1);
}

const readline = createInterface({ input, output });
try {
  const confirmation = await readline.question(
    `Type GRANT ADMIN TO ${email} to add the initial admin claim in Firebase project ${projectId}: `,
  );
  if (confirmation !== `GRANT ADMIN TO ${email}`) {
    console.error('Confirmation did not match; no changes were made.');
    process.exitCode = 1;
  } else {
    const claims = account.customClaims ?? {};
    if (claims.admin === true) {
      console.log('This account already has the admin claim; no changes were made.');
    } else {
      await auth.setCustomUserClaims(account.uid, { ...claims, admin: true });
      console.log('Admin claim granted. Sign out and sign in again, then configure TOTP at /admin/login.');
      console.log('The admin API still checks that this account has a ready Doctor DZ profile.');
    }
  }
} finally {
  readline.close();
  await app.delete();
}
