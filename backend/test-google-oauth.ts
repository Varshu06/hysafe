import assert from 'assert';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { CustomerProfile } from './src/models/CustomerProfile.model';
import { GoogleOAuthTransaction } from './src/models/GoogleOAuthTransaction.model';
import { LoginActivity } from './src/models/LoginActivity.model';
import { Staff } from './src/models/Staff.model';
import { User } from './src/models/User.model';
import { login, register } from './src/controllers/auth.controller';
import { createStaff } from './src/controllers/admin.controller';
import authRoutes from './src/routes/auth.routes';
import {
  completeGoogleOnboarding,
  googleOAuthCallback,
  linkGoogleAccount,
  pollGoogleOAuth,
  startGoogleOAuth,
} from './src/controllers/googleOAuth.controller';
import { hashPassword } from './src/utils/bcrypt.util';
import {
  createGoogleAuthorizationUrl,
  createPkceChallenge,
  createRandomSecret,
  decryptTransactionSecret,
  encryptTransactionSecret,
  exchangeGoogleCode,
  hashSecret,
} from './src/services/googleOAuth.service';

const googleOAuthModule = require('./src/services/googleOAuth.service');

process.env.GOOGLE_CLIENT_ID = 'google-client-id-test';
process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret-test';
process.env.GOOGLE_REDIRECT_URI = 'https://example.test/api/auth/google/callback';
process.env.GOOGLE_OAUTH_TRANSACTION_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
process.env.JWT_SECRET = 'google-oauth-tests-only-jwt-secret-32-bytes';
process.env.WEB_APP_URL = 'https://web.example.test';

const originals: Array<{ target: any; key: string; value: any }> = [];
const replace = (target: any, key: string, value: any) => {
  originals.push({ target, key, value: target[key] });
  target[key] = value;
};

const makeResponse = () => {
  const response: { statusCode: number; body?: any; redirectStatus?: number; redirectUrl?: string } = { statusCode: 200 };
  return {
    response,
    res: {
      status(code: number) { response.statusCode = code; return this; },
      json(body: any) { response.body = body; return this; },
      set() { return this; },
      type() { return this; },
      send(body: any) { response.body = body; return this; },
      redirect(code: number, url: string) { response.redirectStatus = code; response.redirectUrl = url; return this; },
    },
  };
};

const invoke = async (handler: any, req: any) => {
  const { response, res } = makeResponse();
  await handler(req, res);
  return response;
};

const createTransaction = (overrides: Record<string, any> = {}) => ({
  _id: 'oauth-transaction-test',
  stateHash: hashSecret('state-test'),
  pollingCredentialHash: hashSecret('polling-credential-test-value-32-bytes'),
  encryptedCodeVerifier: encryptTransactionSecret(createRandomSecret()),
  nonce: 'nonce-test',
  clientPlatform: 'native',
  status: 'onboarding',
  expiresAt: new Date(Date.now() + 60_000),
  googleSub: 'google-sub-test',
  googleEmail: 'customer@example.test',
  googleName: 'Test Customer',
  googlePicture: undefined,
  ...overrides,
});

const testCryptoAndAuthorizationRequest = () => {
  const state = createRandomSecret();
  const secondState = createRandomSecret();
  assert.notEqual(state, secondState, 'OAuth state values are unpredictable and unique');
  assert.notEqual(hashSecret(state), state, 'only a hash is suitable for transaction storage');

  const verifier = createRandomSecret();
  assert.equal(createPkceChallenge(verifier), crypto.createHash('sha256').update(verifier).digest('base64url'));
  const encrypted = encryptTransactionSecret(verifier);
  assert.notEqual(encrypted, verifier, 'PKCE verifier is encrypted at rest');
  assert.equal(decryptTransactionSecret(encrypted), verifier);

  const url = new URL(createGoogleAuthorizationUrl({
    state,
    nonce: 'oidc-nonce-test',
    codeChallenge: createPkceChallenge(verifier),
  }));
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(url.searchParams.get('nonce'), 'oidc-nonce-test');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), process.env.GOOGLE_REDIRECT_URI);
  assert.equal(url.searchParams.has('client_secret'), false);
};

const testGoogleIdTokenVerification = async () => {
  const originalGetToken = OAuth2Client.prototype.getToken;
  const originalVerifyIdToken = OAuth2Client.prototype.verifyIdToken;
  let payload: any = {
    iss: 'https://accounts.google.com',
    sub: 'verified-google-sub',
    aud: process.env.GOOGLE_CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 300,
    email: 'verified@example.test',
    email_verified: true,
    nonce: 'expected-nonce',
    name: 'Verified User',
    picture: 'https://example.test/picture.png',
  };

  OAuth2Client.prototype.getToken = (async (options: any) => {
    assert.equal(options.code, 'authorization-code-test');
    assert.equal(options.codeVerifier, 'pkce-verifier-test');
    return { tokens: { id_token: 'signed-id-token-test' } } as any;
  }) as any;
  OAuth2Client.prototype.verifyIdToken = (async (options: any) => {
    assert.equal(options.idToken, 'signed-id-token-test');
    assert.equal(options.audience, process.env.GOOGLE_CLIENT_ID);
    return { getPayload: () => payload } as any;
  }) as any;

  try {
    const identity = await exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce');
    assert.equal(identity.sub, 'verified-google-sub');
    assert.equal(identity.email, 'verified@example.test');

    payload = { ...payload, nonce: 'wrong-nonce' };
    await assert.rejects(() => exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce'));
    payload = { ...payload, nonce: 'expected-nonce', email_verified: false };
    await assert.rejects(() => exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce'));
    payload = { ...payload, email_verified: true, aud: 'different-client-id' };
    await assert.rejects(() => exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce'));
    payload = { ...payload, aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) - 1 };
    await assert.rejects(() => exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce'));
    payload = { ...payload, exp: Math.floor(Date.now() / 1000) + 300, iss: 'https://attacker.example' };
    await assert.rejects(() => exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce'));

    OAuth2Client.prototype.verifyIdToken = (async () => { throw new Error('signature rejected'); }) as any;
    await assert.rejects(() => exchangeGoogleCode('authorization-code-test', 'pkce-verifier-test', 'expected-nonce'));
  } finally {
    OAuth2Client.prototype.getToken = originalGetToken;
    OAuth2Client.prototype.verifyIdToken = originalVerifyIdToken;
  }
};

const testCallbackReplayCannotMutateAdvancedTransaction = async () => {
  const transaction = createTransaction({ status: 'onboarding', clientPlatform: 'web' });
  let updateCount = 0;
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'updateOne', async () => { updateCount += 1; return { modifiedCount: 1 }; });

  const response = await invoke(googleOAuthCallback, {
    query: { state: 'state-test', code: 'replayed-code' },
  });
  assert.equal(response.redirectStatus, 303, 'callback returns to the fixed browser landing page');
  assert.equal(response.redirectUrl, 'https://web.example.test/google-return');
  assert.equal(updateCount, 0, 'a replay cannot change an advanced transaction');

  replace(GoogleOAuthTransaction, 'findOne', async () => createTransaction({ status: 'onboarding', clientPlatform: 'native' }));
  const nativeResponse = await invoke(googleOAuthCallback, {
    query: { state: 'state-test', code: 'replayed-code' },
  });
  assert.equal(nativeResponse.redirectUrl, 'https://example.test/api/auth/google/return', 'native return behavior is unchanged');
};

const testGoogleStartRequiresAndPersistsPlatform = async () => {
  let createdTransaction: any;
  replace(GoogleOAuthTransaction, 'create', async (transaction: any) => {
    createdTransaction = transaction;
    return { _id: 'oauth-start-test' };
  });

  const defaultPlatform = await invoke(startGoogleOAuth, { body: {} });
  assert.equal(defaultPlatform.statusCode, 201);
  assert.equal(createdTransaction.clientPlatform, 'native', 'an omitted platform defaults to native');

  createdTransaction = undefined;
  const webPlatform = await invoke(startGoogleOAuth, {
    body: { clientPlatform: 'web', redirectUrl: 'https://evil.example' },
  });
  assert.equal(webPlatform.statusCode, 201);
  assert.equal(createdTransaction.clientPlatform, 'web', 'web platform is accepted and persisted');
  assert.equal(
    new URL(webPlatform.body.authorizationUrl).searchParams.get('redirect_uri'),
    process.env.GOOGLE_REDIRECT_URI,
    'Google continues to return to the backend callback'
  );

  createdTransaction = undefined;
  const nativePlatform = await invoke(startGoogleOAuth, { body: { clientPlatform: 'native' } });
  assert.equal(nativePlatform.statusCode, 201);
  assert.equal(createdTransaction.clientPlatform, 'native', 'explicit native platform is accepted and persisted');

  createdTransaction = undefined;
  const invalid = await invoke(startGoogleOAuth, { body: { clientPlatform: 'other', redirectUrl: 'https://evil.example' } });
  assert.equal(invalid.statusCode, 400, 'unsupported client platforms are rejected');
  assert.equal(createdTransaction, undefined, 'invalid platform cannot create a transaction');
};

const testCallbackRejectsPrivilegedGoogleAccounts = async (role: 'staff' | 'admin') => {
  const state = `state-${role}`;
  const transaction: any = createTransaction({ status: 'pending', stateHash: hashSecret(state) });
  const privilegedUser: any = {
    _id: `privileged-${role}`,
    googleId: 'verified-google-sub',
    role,
    isActive: true,
    name: `Existing ${role}`,
  };

  replace(googleOAuthModule, 'exchangeGoogleCode', async () => ({
    sub: 'verified-google-sub',
    email: 'verified@example.test',
    name: 'Verified User',
  }));
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'processing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    Object.assign(transaction, update.$set);
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => query.googleId ? privilegedUser : null);
  let userByIdLookups = 0;
  replace(User, 'findById', async () => { userByIdLookups += 1; return privilegedUser; });

  const callback = await invoke(googleOAuthCallback, { query: { state, code: 'one-time-code' } });
  assert.equal(callback.redirectStatus, 303);
  assert.equal(transaction.status, 'failed', `${role} Google identity is rejected`);
  assert.equal(transaction.userId, undefined, `${role} account is never assigned to the OAuth transaction`);
  assert.equal(privilegedUser.name, `Existing ${role}`, 'existing privileged account is not changed');

  const polled = await invoke(pollGoogleOAuth, {
    body: { pollingCredential: 'polling-credential-test-value-32-bytes' },
  });
  assert.equal(polled.statusCode, 401, `${role} Google identity cannot be polled into a session`);
  assert.equal(polled.body?.token, undefined, 'privileged Google identity receives no Hysafe JWT');
  assert.equal(userByIdLookups, 0, 'privileged account is not looked up for token issuance');
};

const testEmailCollisionWithPrivilegedAccountIsRejected = async (role: 'staff' | 'admin') => {
  const state = `email-collision-${role}`;
  const transaction: any = createTransaction({ status: 'pending', stateHash: hashSecret(state) });
  const privilegedUser = { _id: `email-owner-${role}`, email: 'verified@example.test', role, isActive: true };
  replace(googleOAuthModule, 'exchangeGoogleCode', async () => ({
    sub: 'new-google-sub',
    email: 'verified@example.test',
    name: 'Verified User',
  }));
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'processing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    Object.assign(transaction, update.$set);
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => query.googleId ? null : privilegedUser);

  await invoke(googleOAuthCallback, { query: { state, code: 'one-time-code' } });
  assert.equal(transaction.status, 'failed', `${role} email collision is not offered for Google linking`);
  assert.equal(transaction.linkTargetUserId, undefined, 'privileged account is never used as a link target');
};

const testOnboardingCreatesOnlyRealCustomerData = async () => {
  const transaction = createTransaction({ status: 'onboarding' });
  let userData: any;
  let profileData: any;
  let created = false;
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'completing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    if (update.$set.status === 'completed') transaction.status = 'completed';
    if (update.$set.status === 'onboarding') transaction.status = 'onboarding';
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async () => null);
  replace(User, 'create', async (data: any) => {
    userData = data;
    created = true;
    return { _id: 'new-customer-test' };
  });
  replace(CustomerProfile, 'create', async (data: any) => { profileData = data; return data; });
  replace(CustomerProfile, 'deleteOne', async () => ({}));
  replace(User, 'deleteOne', async () => ({}));

  const response = await invoke(completeGoogleOnboarding, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      name: 'Real Customer',
      phone: '9876543210',
      password: 'chosen-password',
      address: '12 Sample Street',
      customerType: 'home',
    },
  });
  assert.equal(response.statusCode, 201);
  assert.equal(created, true);
  assert.equal(userData.phone, '9876543210');
  assert.equal(userData.password === 'chosen-password', false, 'password is hashed before persistence');
  assert.equal(userData.googleId, 'google-sub-test');
  assert.equal(userData.role, 'customer');
  assert.equal(profileData.address, '12 Sample Street');
  assert.equal(profileData.userId, 'new-customer-test');
  assert.equal(transaction.status, 'completed');
};

const testPhoneConflictOffersExplicitLink = async () => {
  const transaction: any = createTransaction({ status: 'onboarding' });
  const existingPhoneUser = { _id: 'existing-phone-user', isActive: true, role: 'customer', googleId: undefined };
  let createCount = 0;
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'completing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    transaction.status = update.$set.status;
    if (update.$set.linkTargetUserId) transaction.linkTargetUserId = update.$set.linkTargetUserId;
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => query.phone ? existingPhoneUser : null);
  replace(User, 'create', async () => { createCount += 1; return {}; });

  const response = await invoke(completeGoogleOnboarding, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      name: 'Another Customer',
      phone: '9876543210',
      password: 'chosen-password',
      address: '13 Sample Street',
      customerType: 'home',
    },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.status, 'linking');
  assert.equal(createCount, 0, 'an existing phone account is never duplicated');
  assert.equal(transaction.status, 'linking');
  assert.equal(transaction.linkTargetUserId, existingPhoneUser._id, 'link is pinned to the phone account presented');
};

const UNAVAILABLE_PHONE_MESSAGE = 'That phone number is unavailable. Use a different number.';

const onboardingBody = (phone: string) => ({
  pollingCredential: 'polling-credential-test-value-32-bytes',
  name: 'Another Customer',
  phone,
  password: 'chosen-password',
  address: '13 Sample Street',
  customerType: 'home',
});

// Stubs a stateful onboarding transaction where only the given phone number is already taken.
const stubOnboardingWithTakenPhone = (transaction: any, takenPhone: string, phoneOwner: any) => {
  const created: any[] = [];
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async (query: any, update: any) => {
    if (transaction.status !== query.status) return null;
    Object.assign(transaction, update.$set);
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (query: any, update: any) => {
    if (query.status && transaction.status !== query.status) return { modifiedCount: 0 };
    Object.assign(transaction, update.$set);
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => (query.phone === takenPhone ? phoneOwner : null));
  replace(User, 'create', async (data: any) => { created.push(data); return { _id: 'retried-customer' }; });
  replace(CustomerProfile, 'create', async (data: any) => data);
  replace(CustomerProfile, 'deleteOne', async () => ({}));
  replace(User, 'deleteOne', async () => ({}));
  return created;
};

const testPhoneAlreadyLinkedToOtherGoogleIsRetryable = async () => {
  const transaction: any = createTransaction({ status: 'onboarding' });
  const existingPhoneUser = { _id: 'existing-phone-user', isActive: true, role: 'customer', googleId: 'different-google-sub' };
  const created = stubOnboardingWithTakenPhone(transaction, '9876543210', existingPhoneUser);

  const conflict = await invoke(completeGoogleOnboarding, { body: onboardingBody('9876543210') });
  assert.equal(conflict.statusCode, 409, 'a second Google identity cannot claim the phone');
  assert.equal(conflict.body.message, UNAVAILABLE_PHONE_MESSAGE);
  assert.equal(transaction.status, 'onboarding', 'the verified Google identity can retry with another phone');
  assert.equal(transaction.linkTargetUserId, undefined, 'the conflicting account is never offered for linking');
  assert.equal(transaction.userId, undefined);
  assert.equal(created.length, 0, 'no account is created for a conflicting phone');
  assert.equal(existingPhoneUser.googleId, 'different-google-sub', 'the existing link is unchanged');

  const retried = await invoke(completeGoogleOnboarding, { body: onboardingBody('9876543299') });
  assert.equal(retried.statusCode, 201, 'retrying with an unused phone completes onboarding');
  assert.equal(transaction.status, 'completed');
  assert.equal(created.length, 1);
  assert.equal(created[0].phone, '9876543299');
  assert.equal(created[0].role, 'customer');
};

const testInactivePhoneAccountIsRetryable = async () => {
  const transaction: any = createTransaction({ status: 'onboarding' });
  const inactivePhoneUser = { _id: 'inactive-phone-user', isActive: false, role: 'customer', googleId: undefined };
  const created = stubOnboardingWithTakenPhone(transaction, '9876543210', inactivePhoneUser);

  const conflict = await invoke(completeGoogleOnboarding, { body: onboardingBody('9876543210') });
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.body.message, UNAVAILABLE_PHONE_MESSAGE);
  assert.equal(transaction.status, 'onboarding');
  assert.equal(transaction.linkTargetUserId, undefined, 'an inactive account is never offered for linking');
  assert.equal(created.length, 0);
};

const testPrivilegedPhoneAccountCannotEnterOnboardingLinking = async (role: 'staff' | 'admin') => {
  const transaction: any = createTransaction({ status: 'onboarding' });
  const privilegedPhoneUser: any = {
    _id: `phone-owner-${role}`,
    isActive: true,
    role,
    googleId: undefined,
    async save() { throw new Error('privileged account must not be saved'); },
  };
  const created = stubOnboardingWithTakenPhone(transaction, '9876543210', privilegedPhoneUser);

  const response = await invoke(completeGoogleOnboarding, { body: onboardingBody('9876543210') });
  assert.equal(response.statusCode, 409, `${role} phone account cannot be linked via onboarding`);
  assert.equal(response.body.message, UNAVAILABLE_PHONE_MESSAGE, `response does not reveal that the phone is a ${role} account`);
  assert.equal(response.body.token, undefined, 'no Hysafe JWT is issued');
  assert.equal(transaction.status, 'onboarding', 'the customer can retry with their own phone');
  assert.equal(transaction.linkTargetUserId, undefined, `${role} account is never a link target`);
  assert.equal(transaction.userId, undefined);
  assert.equal(created.length, 0);
  assert.equal(privilegedPhoneUser.googleId, undefined, `${role} account is unchanged`);
  assert.equal(privilegedPhoneUser.role, role);

  const linkAttempt = await invoke(linkGoogleAccount, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      identifier: '9876543210',
      password: 'chosen-password',
    },
  });
  assert.equal(linkAttempt.statusCode, 409, 'the link endpoint is unreachable while onboarding');
  assert.equal(privilegedPhoneUser.googleId, undefined);
};

const testPrivilegedPhoneAccountCannotBeLinked = async (role: 'staff' | 'admin') => {
  const transaction: any = createTransaction({ status: 'linking', linkTargetUserId: `existing-${role}` });
  let saveCount = 0;
  const user: any = {
    _id: `existing-${role}`,
    phone: '9876543210',
    password: await hashPassword('existing-password'),
    googleId: undefined,
    role,
    isActive: true,
    async save() { saveCount += 1; },
  };
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'completing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    Object.assign(transaction, update.$set);
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => query.googleId ? null : user);

  const response = await invoke(linkGoogleAccount, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      identifier: user.phone,
      password: 'existing-password',
    },
  });
  assert.equal(response.statusCode, 403, `${role} account linking is forbidden`);
  assert.equal(transaction.status, 'failed');
  assert.equal(user.googleId, undefined, 'privileged account remains unchanged');
  assert.equal(saveCount, 0, 'privileged account is never saved or linked');
};

const testExplicitLinkSupportsPhoneOnlyAccountWithPassword = async () => {
  const transaction = createTransaction({ status: 'linking', linkTargetUserId: 'existing-customer-test' });
  const passwordHash = await hashPassword('existing-password');
  const user: any = {
    _id: 'existing-customer-test',
    phone: '9876543210',
    password: passwordHash,
    role: 'customer',
    isActive: true,
    async save() {},
  };
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'completing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    transaction.status = update.$set.status;
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => query.googleId ? null : user);

  const wrongPassword = await invoke(linkGoogleAccount, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      identifier: user.phone,
      password: 'wrong-password',
    },
  });
  assert.equal(wrongPassword.statusCode, 401);
  assert.equal(user.googleId, undefined);

  transaction.status = 'linking';
  const linked = await invoke(linkGoogleAccount, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      identifier: user.phone,
      password: 'existing-password',
    },
  });
  assert.equal(linked.statusCode, 200);
  assert.equal(user.googleId, 'google-sub-test', 'link requires explicit password reauthentication');
  assert.equal(user.role, 'customer', 'linking preserves the existing role');
};

const testEmailCollisionCanOnlyLinkItsOwner = async () => {
  const transaction = createTransaction({ status: 'linking', linkTargetUserId: 'email-owner-test' });
  const wrongAccount: any = {
    _id: 'phone-account-test',
    email: undefined,
    phone: '9876543210',
    password: await hashPassword('existing-password'),
    role: 'customer',
    isActive: true,
    async save() {},
  };
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async () => {
    transaction.status = 'completing';
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    transaction.status = update.$set.status;
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => query.googleId ? null : wrongAccount);

  const response = await invoke(linkGoogleAccount, {
    body: {
      pollingCredential: 'polling-credential-test-value-32-bytes',
      identifier: wrongAccount.phone,
      password: 'existing-password',
    },
  });
  assert.equal(response.statusCode, 401, 'email collision cannot be linked to a different account');
  assert.equal(wrongAccount.googleId, undefined);
};

const stubLinkingTransaction = (transaction: any) => {
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async (query: any, update: any) => {
    if (transaction.status !== query.status) return null;
    Object.assign(transaction, update.$set);
    return transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    Object.assign(transaction, update.$set);
    return { modifiedCount: 1 };
  });
};

const testPrivilegedIdentifierWithoutPasswordRevealsNothing = async (role: 'staff' | 'admin') => {
  const transaction: any = createTransaction({ status: 'linking', linkTargetUserId: 'customer-link-target' });
  let saveCount = 0;
  const privilegedUser: any = {
    _id: `identifier-${role}`,
    phone: '9876543210',
    email: `${role}@example.test`,
    password: await hashPassword('privileged-password'),
    role,
    isActive: true,
    async save() { saveCount += 1; },
  };
  stubLinkingTransaction(transaction);
  replace(User, 'findOne', async (query: any) => (query.googleId ? null : privilegedUser));

  for (const identifier of [privilegedUser.phone, privilegedUser.email]) {
    const response = await invoke(linkGoogleAccount, {
      body: { pollingCredential: 'polling-credential-test-value-32-bytes', identifier, password: 'guessed-password' },
    });
    assert.equal(response.statusCode, 401, `${role} identifier gets the same answer as any unverified account`);
    assert.equal(response.body.message, 'Unable to verify that account');
    assert.equal(response.body.token, undefined);
    assert.equal(transaction.status, 'linking', 'the customer link remains retryable');
  }

  const correctPassword = await invoke(linkGoogleAccount, {
    body: { pollingCredential: 'polling-credential-test-value-32-bytes', identifier: privilegedUser.phone, password: 'privileged-password' },
  });
  assert.equal(correctPassword.statusCode, 401, `${role} account cannot replace the pinned customer link target`);
  assert.equal(privilegedUser.googleId, undefined);
  assert.equal(saveCount, 0, `${role} account is never saved`);
};

const testLinkWithoutPinnedTargetIsRejected = async () => {
  const transaction: any = createTransaction({ status: 'linking', linkTargetUserId: undefined });
  let saveCount = 0;
  const customer: any = {
    _id: 'unpinned-customer',
    phone: '9876543210',
    password: await hashPassword('existing-password'),
    role: 'customer',
    isActive: true,
    async save() { saveCount += 1; },
  };
  stubLinkingTransaction(transaction);
  replace(User, 'findOne', async (query: any) => (query.googleId ? null : customer));

  const response = await invoke(linkGoogleAccount, {
    body: { pollingCredential: 'polling-credential-test-value-32-bytes', identifier: customer.phone, password: 'existing-password' },
  });
  assert.equal(response.statusCode, 409, 'a link needs an account pinned by the callback or onboarding step');
  assert.equal(transaction.status, 'failed');
  assert.equal(customer.googleId, undefined);
  assert.equal(saveCount, 0);
};

const testEmailCollisionRequiresOwnerPassword = async () => {
  const state = 'email-collision-customer';
  const transaction: any = createTransaction({ status: 'pending', stateHash: hashSecret(state), linkTargetUserId: undefined });
  const emailOwner: any = {
    _id: 'email-owner-customer',
    email: 'verified@example.test',
    phone: '9876543210',
    password: await hashPassword('existing-password'),
    role: 'customer',
    isActive: true,
    googleId: undefined,
    async save() {},
  };
  replace(googleOAuthModule, 'exchangeGoogleCode', async () => ({
    sub: 'collision-google-sub',
    email: 'verified@example.test',
    name: 'Verified User',
  }));
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  stubLinkingTransaction(transaction);
  replace(User, 'findOne', async (query: any) => (query.googleId ? null : emailOwner));
  let tokenLookups = 0;
  replace(User, 'findById', async () => { tokenLookups += 1; return emailOwner; });

  await invoke(googleOAuthCallback, { query: { state, code: 'one-time-code' } });
  assert.equal(transaction.status, 'linking', 'a matching email only offers an explicit link');
  assert.equal(transaction.userId, undefined, 'a matching email never signs the user in');
  assert.equal(emailOwner.googleId, undefined, 'a matching email never links automatically');

  const polled = await invoke(pollGoogleOAuth, { body: { pollingCredential: 'polling-credential-test-value-32-bytes' } });
  assert.equal(polled.body.status, 'linking');
  assert.equal(polled.body.token, undefined);
  assert.equal(tokenLookups, 0);

  const wrongPassword = await invoke(linkGoogleAccount, {
    body: { pollingCredential: 'polling-credential-test-value-32-bytes', identifier: emailOwner.email, password: 'wrong-password' },
  });
  assert.equal(wrongPassword.statusCode, 401);
  assert.equal(emailOwner.googleId, undefined);

  const linked = await invoke(linkGoogleAccount, {
    body: { pollingCredential: 'polling-credential-test-value-32-bytes', identifier: emailOwner.email, password: 'existing-password' },
  });
  assert.equal(linked.statusCode, 200, 'the owner can link after proving their password');
  assert.equal(emailOwner.googleId, 'collision-google-sub');
  assert.equal(transaction.status, 'completed');
  assert.equal(transaction.userId, emailOwner._id);
};

const testCallbackSignsInLinkedCustomer = async () => {
  const state = 'linked-customer';
  const transaction: any = createTransaction({ status: 'pending', stateHash: hashSecret(state) });
  const customer: any = {
    _id: 'linked-customer-test',
    googleId: 'linked-google-sub',
    email: 'customer@example.test',
    phone: '9876543210',
    role: 'customer',
    isActive: true,
    toObject() { return { ...this }; },
  };
  replace(googleOAuthModule, 'exchangeGoogleCode', async () => ({
    sub: 'linked-google-sub',
    email: 'customer@example.test',
    name: 'Linked Customer',
  }));
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async (query: any, update: any) => {
    if (transaction.status !== query.status) return null;
    const preimage = { ...transaction };
    Object.assign(transaction, update.$set);
    return update.$set.status === 'consumed' ? preimage : transaction;
  });
  replace(GoogleOAuthTransaction, 'updateOne', async (_query: any, update: any) => {
    Object.assign(transaction, update.$set);
    return { modifiedCount: 1 };
  });
  replace(User, 'findOne', async (query: any) => (query.googleId === 'linked-google-sub' ? customer : null));
  replace(User, 'findById', async () => customer);
  replace(CustomerProfile, 'findOne', async () => ({ toObject: () => ({ address: 'Existing address' }) }));
  replace(LoginActivity, 'create', async () => ({}));

  await invoke(googleOAuthCallback, { query: { state, code: 'one-time-code' } });
  assert.equal(transaction.status, 'completed');
  assert.equal(transaction.userId, customer._id);

  const polled = await invoke(pollGoogleOAuth, { body: { pollingCredential: 'polling-credential-test-value-32-bytes' } });
  assert.equal(polled.statusCode, 200, 'a linked customer signs in with Google');
  assert.equal(typeof polled.body.token, 'string');
  assert.equal(polled.body.user.role, 'customer');
};

const testPollRefusesAccountThatBecamePrivileged = async (role: 'staff' | 'admin') => {
  const transaction: any = createTransaction({ status: 'completed', userId: `promoted-${role}` });
  const promoted: any = { _id: `promoted-${role}`, role, isActive: true, toObject() { return { ...this }; } };
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async (_query: any, update: any) => {
    const preimage = { ...transaction };
    Object.assign(transaction, update.$set);
    return preimage;
  });
  replace(User, 'findById', async () => promoted);
  let loginActivity = 0;
  replace(LoginActivity, 'create', async () => { loginActivity += 1; return {}; });

  const polled = await invoke(pollGoogleOAuth, { body: { pollingCredential: 'polling-credential-test-value-32-bytes' } });
  assert.equal(polled.statusCode, 401, `${role} account cannot collect a Google session`);
  assert.equal(polled.body.token, undefined, `no Hysafe JWT is issued to a ${role} account`);
  assert.equal(loginActivity, 0);
};

const testAdminStaffCreationRemainsAvailable = async () => {
  let createdUser: any;
  let createdStaff: any;
  replace(User, 'findOne', async () => null);
  replace(User, 'create', async (data: any) => {
    createdUser = { ...data, _id: 'admin-created-staff', toObject() { return { ...this }; } };
    return createdUser;
  });
  replace(Staff, 'create', async (data: any) => {
    createdStaff = { ...data, toObject() { return { ...this }; } };
    return createdStaff;
  });

  const response = await invoke(createStaff, {
    user: { userId: 'admin-test', role: 'admin' },
    body: { name: 'New Staff', phone: '9876543212', password: 'staff-password' },
  });
  assert.equal(response.statusCode, 201, 'admin staff signup remains available');
  assert.equal(createdUser.role, 'staff');
  assert.equal(createdUser.googleId, undefined, 'staff accounts are never Google-linked at creation');
  assert.equal(createdStaff.userId, 'admin-created-staff');
};

const testExpiredPollingTransactionIsRejected = async () => {
  const transaction = createTransaction({ status: 'completed', expiresAt: new Date(Date.now() - 1) });
  let userLookupCount = 0;
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'updateOne', async () => ({ modifiedCount: 1 }));
  replace(User, 'findById', async () => { userLookupCount += 1; return null; });

  const response = await invoke(pollGoogleOAuth, {
    body: { pollingCredential: 'polling-credential-test-value-32-bytes' },
  });
  assert.equal(response.statusCode, 410);
  assert.equal(userLookupCount, 0, 'expired transaction cannot issue a Hysafe token');
};

const testConcurrentPollingConsumesOnce = async () => {
  const transaction = createTransaction({ status: 'completed', userId: 'existing-customer-test' });
  const user: any = {
    _id: 'existing-customer-test',
    name: 'Existing Customer',
    email: 'customer@example.test',
    phone: '9876543210',
    role: 'customer',
    isActive: true,
    toObject() { return { ...this }; },
  };
  replace(GoogleOAuthTransaction, 'findOne', async () => transaction);
  replace(GoogleOAuthTransaction, 'findOneAndUpdate', async (_query: any, update: any) => {
    if (transaction.status !== 'completed') return null;
    const preimage = { ...transaction };
    transaction.status = update.$set.status;
    return preimage;
  });
  replace(User, 'findById', async () => user);
  replace(CustomerProfile, 'findOne', async () => ({ toObject: () => ({ address: 'Existing address' }) }));
  replace(LoginActivity, 'create', async () => ({}));

  const request = { body: { pollingCredential: 'polling-credential-test-value-32-bytes' } };
  const responses = await Promise.all([
    invoke(pollGoogleOAuth, request),
    invoke(pollGoogleOAuth, request),
  ]);
  assert.equal(
    responses.filter((response) => response.statusCode === 200).length,
    1,
    `expected one success; statuses=${responses.map((response) => response.statusCode).join(',')}`
  );
  assert.equal(
    responses.filter((response) => response.statusCode === 409 || response.statusCode === 410).length,
    1,
    `expected one replay conflict; statuses=${responses.map((response) => response.statusCode).join(',')}`
  );
  assert.equal(transaction.status, 'consumed');
  const successfulResponse = responses.find((response) => response.statusCode === 200);
  assert.equal(typeof successfulResponse?.body?.token, 'string', 'customer Google sign-in issues the Hysafe JWT');
  assert.equal(successfulResponse?.body?.user?.role, 'customer');
};

const testPhonePasswordLoginAndCustomerSignupRemainAvailable = async () => {
  const passwordHash = await hashPassword('existing-password');
  for (const role of ['customer', 'staff'] as const) {
    const user: any = {
      _id: `phone-login-${role}`,
      phone: '9876543210',
      email: `${role}@example.test`,
      password: passwordHash,
      role,
      isActive: true,
      toObject() {
        return {
          _id: this._id,
          phone: this.phone,
          email: this.email,
          role: this.role,
          isActive: this.isActive,
          password: this.password,
        };
      },
    };
    replace(User, 'findOne', async () => user);
    replace(CustomerProfile, 'findOne', async () => ({ toObject: () => ({ address: 'Customer address' }) }));
    replace(Staff, 'findOne', async () => ({ toObject: () => ({ isOnline: false }) }));
    replace(LoginActivity, 'create', async () => ({}));

    const response = await invoke(login, {
      body: { phone: user.phone, password: 'existing-password' },
      ip: '127.0.0.1',
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      get: () => 'Test Mobile',
    });
    assert.equal(response.statusCode, 200, `${role} phone/password login remains available`);
    assert.equal(response.body?.user?.role, role);
    assert.equal(typeof response.body?.token, 'string');
  }

  const authRouteNames = authRoutes.stack
    .map((layer: any) => layer.route)
    .filter(Boolean)
    .map((route: any) => `${Object.keys(route.methods).join(',')}:${route.path}`);
  assert(authRouteNames.some((route) => route.includes('register')), 'existing signup route remains registered');
  assert(authRouteNames.some((route) => route.includes('login')), 'existing login route remains registered');

  let createdUser: any;
  replace(User, 'findOne', async () => null);
  replace(User, 'create', async (data: any) => {
    createdUser = {
      ...data,
      _id: 'phone-signup-customer',
      isActive: true,
      toObject() { return { ...this }; },
    };
    return createdUser;
  });
  replace(CustomerProfile, 'create', async () => ({}));
  const signup = await invoke(register, {
    body: {
      name: 'Phone Signup Customer',
      email: 'phone-signup@example.test',
      phone: '9876543211',
      password: 'chosen-password',
      address: 'Signup address',
    },
  });
  assert.equal(signup.statusCode, 201, 'existing phone/password customer signup remains available');
  assert.equal(createdUser.role, 'customer');
};

const main = async () => {
  try {
    testCryptoAndAuthorizationRequest();
    await testGoogleIdTokenVerification();
    await testGoogleStartRequiresAndPersistsPlatform();
    await testCallbackReplayCannotMutateAdvancedTransaction();
    await testCallbackRejectsPrivilegedGoogleAccounts('staff');
    await testCallbackRejectsPrivilegedGoogleAccounts('admin');
    await testEmailCollisionWithPrivilegedAccountIsRejected('staff');
    await testEmailCollisionWithPrivilegedAccountIsRejected('admin');
    await testOnboardingCreatesOnlyRealCustomerData();
    await testPhoneConflictOffersExplicitLink();
    await testPhoneAlreadyLinkedToOtherGoogleIsRetryable();
    await testInactivePhoneAccountIsRetryable();
    await testPrivilegedPhoneAccountCannotEnterOnboardingLinking('staff');
    await testPrivilegedPhoneAccountCannotEnterOnboardingLinking('admin');
    await testPrivilegedPhoneAccountCannotBeLinked('staff');
    await testPrivilegedPhoneAccountCannotBeLinked('admin');
    await testPrivilegedIdentifierWithoutPasswordRevealsNothing('staff');
    await testPrivilegedIdentifierWithoutPasswordRevealsNothing('admin');
    await testLinkWithoutPinnedTargetIsRejected();
    await testExplicitLinkSupportsPhoneOnlyAccountWithPassword();
    await testEmailCollisionCanOnlyLinkItsOwner();
    await testEmailCollisionRequiresOwnerPassword();
    await testCallbackSignsInLinkedCustomer();
    await testPollRefusesAccountThatBecamePrivileged('staff');
    await testPollRefusesAccountThatBecamePrivileged('admin');
    await testExpiredPollingTransactionIsRejected();
    await testConcurrentPollingConsumesOnce();
    await testPhonePasswordLoginAndCustomerSignupRemainAvailable();
    await testAdminStaffCreationRemainsAvailable();
    console.log('Google OAuth security tests passed.');
  } finally {
    for (const original of originals.reverse()) original.target[original.key] = original.value;
  }
};

main().catch((error) => {
  console.error('Google OAuth security tests failed:', error);
  process.exitCode = 1;
});
