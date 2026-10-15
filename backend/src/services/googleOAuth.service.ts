import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';

const GOOGLE_AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TRANSACTION_KEY_ENV = 'GOOGLE_OAUTH_TRANSACTION_ENCRYPTION_KEY';

export const GOOGLE_OAUTH_TRANSACTION_TTL_MS = 10 * 60 * 1000;

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
}

export const createRandomSecret = (): string => crypto.randomBytes(32).toString('base64url');

export const hashSecret = (value: string): string =>
  crypto.createHash('sha256').update(value).digest('base64url');

export const createPkceChallenge = (verifier: string): string =>
  crypto.createHash('sha256').update(verifier).digest('base64url');

const getTransactionEncryptionKey = (): Buffer => {
  const encodedKey = process.env[TRANSACTION_KEY_ENV];
  if (!encodedKey) throw new Error(`${TRANSACTION_KEY_ENV} is required for Google OAuth`);

  const key = Buffer.from(encodedKey, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encodedKey) {
    throw new Error(`${TRANSACTION_KEY_ENV} must be a base64-encoded 32-byte key`);
  }
  return key;
};

export const encryptTransactionSecret = (value: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getTransactionEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
};

export const decryptTransactionSecret = (encryptedValue: string): string => {
  const payload = Buffer.from(encryptedValue, 'base64url');
  if (payload.length < 29) throw new Error('Invalid encrypted OAuth transaction secret');

  const iv = payload.subarray(0, 12);
  const authTag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getTransactionEncryptionKey(), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
};

const getGoogleConfiguration = () => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error('Google OAuth server configuration is incomplete');
  }
  return { clientId, clientSecret, redirectUri };
};

const createGoogleClient = (): OAuth2Client => {
  const { clientId, clientSecret, redirectUri } = getGoogleConfiguration();
  return new OAuth2Client(clientId, clientSecret, redirectUri);
};

export const createGoogleAuthorizationUrl = (input: {
  state: string;
  nonce: string;
  codeChallenge: string;
}): string => {
  const { clientId, redirectUri } = getGoogleConfiguration();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTHORIZATION_ENDPOINT}?${query.toString()}`;
};

export const exchangeGoogleCode = async (
  code: string,
  codeVerifier: string,
  expectedNonce: string
): Promise<VerifiedGoogleIdentity> => {
  const { clientId } = getGoogleConfiguration();
  const client = createGoogleClient();
  const { tokens } = await client.getToken({ code, codeVerifier });
  if (!tokens.id_token) throw new Error('Google did not return an ID token');

  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
  const payload = ticket.getPayload();
  if (!payload || !payload.sub || payload.nonce !== expectedNonce) {
    throw new Error('Google ID token claims are invalid');
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(clientId) || typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error('Google ID token audience or expiry is invalid');
  }
  if (payload.email_verified !== true || !payload.email) {
    throw new Error('A verified Google email address is required');
  }
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) {
    throw new Error('Google ID token issuer is invalid');
  }

  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name,
    picture: payload.picture,
  };
};