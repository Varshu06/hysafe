import { Request, Response } from 'express';
import { CustomerProfile } from '../models/CustomerProfile.model';
import { GoogleOAuthTransaction } from '../models/GoogleOAuthTransaction.model';
import { LoginActivity } from '../models/LoginActivity.model';
import { User } from '../models/User.model';
import { comparePassword, hashPassword } from '../utils/bcrypt.util';
import { generateToken } from '../utils/jwt.util';
import { normalizeIndianMobilePhone } from '../utils/phone.util';
import {
  createGoogleAuthorizationUrl,
  createPkceChallenge,
  createRandomSecret,
  decryptTransactionSecret,
  encryptTransactionSecret,
  exchangeGoogleCode,
  GOOGLE_OAUTH_TRANSACTION_TTL_MS,
  hashSecret,
  VerifiedGoogleIdentity,
} from '../services/googleOAuth.service';

const GOOGLE_RETURN_PATH = '/api/auth/google/return';
const WEB_RETURN_PATH = '/google-return';

const getReturnUrl = (): string => {
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;
  if (!redirectUri) throw new Error('Google OAuth callback is not configured');
  const returnUrl = new URL(redirectUri);
  if (returnUrl.protocol !== 'https:') throw new Error('Google OAuth callback must use HTTPS');
  returnUrl.pathname = GOOGLE_RETURN_PATH;
  returnUrl.search = '';
  returnUrl.hash = '';
  return returnUrl.toString();
};

const getWebReturnUrl = (): string => {
  const configuredUrl = process.env.WEB_APP_URL?.trim();
  if (!configuredUrl) throw new Error('WEB_APP_URL is not configured');

  const returnUrl = new URL(configuredUrl);
  if (
    returnUrl.protocol !== 'https:' ||
    returnUrl.username ||
    returnUrl.password ||
    returnUrl.search ||
    returnUrl.hash ||
    (returnUrl.pathname !== '/' && returnUrl.pathname !== '')
  ) {
    throw new Error('WEB_APP_URL must be an HTTPS origin without a path, query, or fragment');
  }
  returnUrl.pathname = WEB_RETURN_PATH;
  return returnUrl.toString();
};

const redirectToReturnPage = (res: Response, clientPlatform?: 'web' | 'native'): void => {
  if (clientPlatform === 'web') {
    try {
      res.redirect(303, getWebReturnUrl());
    } catch {
      res
        .set({
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        })
        .status(503)
        .type('text')
        .send('HySafe sign-in is temporarily unavailable. Return to HySafe and try again.');
    }
    return;
  }

  try {
    res.redirect(303, getReturnUrl());
  } catch {
    sendReturnPage(res);
  }
};

const sendReturnPage = (res: Response): void => {
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
  res.status(200).type('html').send(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>HySafe sign-in</title></head>' +
      '<body style="font:16px sans-serif;padding:32px"><h1>Return to HySafe</h1><p>You can close this browser page and return to the app.</p></body></html>'
  );
};

const markTransactionFailed = async (transactionId: unknown, failureCode: string): Promise<void> => {
  await GoogleOAuthTransaction.updateOne(
    { _id: transactionId, expiresAt: { $gt: new Date() } },
    { $set: { status: 'failed', failureCode } }
  );
};

const completeTransaction = async (transactionId: unknown, userId: unknown): Promise<boolean> => {
  const result = await GoogleOAuthTransaction.updateOne(
    { _id: transactionId, status: 'completing', expiresAt: { $gt: new Date() } },
    { $set: { status: 'completed', userId } }
  );
  return result.modifiedCount === 1;
};

const getAuthResponseForUser = async (user: any) => {
  if (!user || !user.isActive || user.role !== 'customer') {
    throw new Error('Google OAuth is only available to active customer accounts');
  }
  const profile = await CustomerProfile.findOne({ userId: user._id });

  const { password: _password, ...userResponse } = user.toObject();
  const userWithProfile = { ...userResponse, ...(profile?.toObject() || {}) };
  const token = generateToken({ userId: user._id.toString(), role: user.role });

  try {
    await LoginActivity.create({
      userId: user._id,
      deviceInfo: 'Mobile Device',
      ipAddress: 'Unknown',
      userAgent: 'Google OAuth',
      location: 'Unknown',
      loginAt: new Date(),
    });
  } catch {
    // Login activity is best-effort and must not block authentication.
  }

  return { message: 'Google authentication successful', token, user: userWithProfile };
};

export const startGoogleOAuth = async (req: Request, res: Response) => {
  const clientPlatform = req.body?.clientPlatform === undefined ? 'native' : req.body.clientPlatform;
  if (clientPlatform !== 'web' && clientPlatform !== 'native') {
    return res.status(400).json({ message: 'A valid Google sign-in platform is required' });
  }

  try {
    if (clientPlatform === 'web') getWebReturnUrl();

    const state = createRandomSecret();
    const nonce = createRandomSecret();
    const codeVerifier = createRandomSecret();
    const pollingCredential = createRandomSecret();
    const expiresAt = new Date(Date.now() + GOOGLE_OAUTH_TRANSACTION_TTL_MS);

    const transaction = await GoogleOAuthTransaction.create({
      stateHash: hashSecret(state),
      pollingCredentialHash: hashSecret(pollingCredential),
      encryptedCodeVerifier: encryptTransactionSecret(codeVerifier),
      nonce,
      clientPlatform,
      status: 'pending',
      expiresAt,
    });
    const authorizationUrl = createGoogleAuthorizationUrl({
      state,
      nonce,
      codeChallenge: createPkceChallenge(codeVerifier),
    });

    res.status(201).json({
      transactionId: transaction._id.toString(),
      pollingCredential,
      authorizationUrl,
      expiresAt,
    });
  } catch {
    res.status(503).json({ message: 'Google sign-in is temporarily unavailable' });
  }
};

export const googleOAuthCallback = async (req: Request, res: Response) => {
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const providerError = typeof req.query.error === 'string' ? req.query.error : '';
  if (!state) return redirectToReturnPage(res);

  let transaction: any;
  try {
    const stateHash = hashSecret(state);
    const existing = await GoogleOAuthTransaction.findOne({ stateHash });
    if (!existing) return redirectToReturnPage(res);
    if (existing.expiresAt.getTime() <= Date.now() || existing.status !== 'pending') {
      return redirectToReturnPage(res, existing.clientPlatform);
    }

    transaction = await GoogleOAuthTransaction.findOneAndUpdate(
      { _id: existing._id, stateHash, status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { status: 'processing' } },
      { new: true }
    );
    if (!transaction) return redirectToReturnPage(res, existing.clientPlatform);

    if (providerError || !code) {
      await markTransactionFailed(transaction._id, 'provider_denied');
      return redirectToReturnPage(res, transaction.clientPlatform);
    }

    const verifier = decryptTransactionSecret(transaction.encryptedCodeVerifier);
    const { sub, email, name, picture } = await exchangeGoogleCode(code, verifier, transaction.nonce);
    const identityFields = {
      googleSub: sub,
      googleEmail: email,
      googleName: name,
      googlePicture: picture,
    };

    const existingGoogleUser = await User.findOne({ googleId: sub });
    if (existingGoogleUser) {
      if (!existingGoogleUser.isActive || existingGoogleUser.role !== 'customer') {
        await GoogleOAuthTransaction.updateOne(
          { _id: transaction._id, status: 'processing', expiresAt: { $gt: new Date() } },
          {
            $set: {
              ...identityFields,
              status: 'failed',
              failureCode: existingGoogleUser.isActive ? 'account_role_not_supported' : 'account_inactive',
            },
          }
        );
      } else {
        await GoogleOAuthTransaction.updateOne(
          { _id: transaction._id, status: 'processing', expiresAt: { $gt: new Date() } },
          { $set: { ...identityFields, status: 'completed', userId: existingGoogleUser._id } }
        );
      }
    } else {
      const emailOwner = await User.findOne({ email });
      if (emailOwner && (!emailOwner.isActive || emailOwner.role !== 'customer')) {
        await GoogleOAuthTransaction.updateOne(
          { _id: transaction._id, status: 'processing', expiresAt: { $gt: new Date() } },
          {
            $set: {
              ...identityFields,
              status: 'failed',
              failureCode: emailOwner.isActive ? 'account_role_not_supported' : 'account_inactive',
            },
          }
        );
      } else {
        await GoogleOAuthTransaction.updateOne(
          { _id: transaction._id, status: 'processing', expiresAt: { $gt: new Date() } },
          {
            $set: {
              ...identityFields,
              status: emailOwner ? 'linking' : 'onboarding',
              ...(emailOwner ? { linkTargetUserId: emailOwner._id } : {}),
            },
          }
        );
      }
    }
  } catch {
    if (transaction?._id) await markTransactionFailed(transaction._id, 'verification_failed').catch(() => undefined);
  }

  redirectToReturnPage(res, transaction?.clientPlatform);
};

export const pollGoogleOAuth = async (req: Request, res: Response) => {
  const pollingCredential = req.body?.pollingCredential;
  if (typeof pollingCredential !== 'string' || pollingCredential.length < 32) {
    return res.status(400).json({ message: 'Invalid polling credential' });
  }

  const credentialHash = hashSecret(pollingCredential);
  const transaction: any = await GoogleOAuthTransaction.findOne({ pollingCredentialHash: credentialHash });
  if (!transaction) return res.status(404).json({ status: 'expired' });
  if (transaction.expiresAt.getTime() <= Date.now()) {
    await markTransactionFailed(transaction._id, 'expired');
    return res.status(410).json({ status: 'expired' });
  }

  if (['pending', 'processing', 'completing'].includes(transaction.status)) {
    return res.json({ status: 'pending' });
  }
  if (transaction.status === 'onboarding') {
    return res.json({ status: 'onboarding', name: transaction.googleName || undefined });
  }
  if (transaction.status === 'linking') return res.json({ status: 'linking' });
  if (transaction.status === 'failed') return res.status(401).json({ status: 'failed' });
  if (transaction.status !== 'completed') return res.status(410).json({ status: 'consumed' });

  const consumed: any = await GoogleOAuthTransaction.findOneAndUpdate(
    {
      _id: transaction._id,
      pollingCredentialHash: credentialHash,
      status: 'completed',
      expiresAt: { $gt: new Date() },
    },
    { $set: { status: 'consumed', consumedAt: new Date() } },
    { new: false }
  );
  if (!consumed) return res.status(409).json({ status: 'consumed' });

  const user = await User.findById(consumed.userId);
  if (!user || !user.isActive || user.role !== 'customer') {
    return res.status(401).json({ message: 'Google sign-in is only available to active customer accounts' });
  }
  return res.json(await getAuthResponseForUser(user));
};

export const completeGoogleOnboarding = async (req: Request, res: Response) => {
  const pollingCredential = req.body?.pollingCredential;
  const phone = normalizeIndianMobilePhone(req.body?.phone);
  const password = req.body?.password;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  const customerType = req.body?.customerType;

  if (typeof pollingCredential !== 'string' || pollingCredential.length < 32) {
    return res.status(400).json({ message: 'Invalid polling credential' });
  }
  if (!phone || !/^\d{10}$/.test(phone) || typeof password !== 'string' || password.length < 6 || !name || !address) {
    return res.status(400).json({ message: 'Name, valid phone, password, and address are required' });
  }
  if (!['home', 'shop', 'hotel', 'bank', 'event'].includes(customerType)) {
    return res.status(400).json({ message: 'A valid customer type is required' });
  }

  const credentialHash = hashSecret(pollingCredential);
  const transaction: any = await GoogleOAuthTransaction.findOneAndUpdate(
    { pollingCredentialHash: credentialHash, status: 'onboarding', expiresAt: { $gt: new Date() } },
    { $set: { status: 'completing' } },
    { new: true }
  );
  if (!transaction) return res.status(409).json({ status: 'expired', message: 'This sign-in transaction is no longer available' });

  let createdUser: any;
  try {
    const [googleOwner, emailOwner, phoneOwner] = await Promise.all([
      User.findOne({ googleId: transaction.googleSub }),
      User.findOne({ email: transaction.googleEmail }),
      User.findOne({ phone }),
    ]);

    if (googleOwner) {
      if (!googleOwner.isActive || googleOwner.role !== 'customer') {
        await GoogleOAuthTransaction.updateOne(
          { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
          {
            $set: {
              status: 'failed',
              failureCode: googleOwner.isActive ? 'account_role_not_supported' : 'account_inactive',
            },
          }
        );
        return res.status(403).json({ status: 'failed', message: 'Google sign-in is only available to active customer accounts' });
      }
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
        { $set: { status: 'completed', userId: googleOwner._id } }
      );
      return res.json({ status: 'completed' });
    }

    if (emailOwner && (!emailOwner.isActive || emailOwner.role !== 'customer')) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
        {
          $set: {
            status: 'failed',
            failureCode: emailOwner.isActive ? 'account_role_not_supported' : 'account_inactive',
          },
        }
      );
      return res.status(403).json({ status: 'failed', message: 'Google sign-in is only available to active customer accounts' });
    }

    // The verified Google identity is not at fault here, only the phone number typed during onboarding.
    // Return to onboarding so another number can be tried; nothing is created or linked, and one
    // response for every unavailable phone avoids revealing whether it belongs to a staff or admin account.
    if (phoneOwner && (!phoneOwner.isActive || phoneOwner.role !== 'customer' || phoneOwner.googleId)) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
        { $set: { status: 'onboarding' } }
      );
      return res.status(409).json({ message: 'That phone number is unavailable. Use a different number.' });
    }

    const linkTarget = emailOwner || phoneOwner || null;
    if (linkTarget?.isActive) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
        { $set: { status: 'linking', linkTargetUserId: linkTarget._id } }
      );
      return res.json({ status: 'linking' });
    }

    if (googleOwner || emailOwner || phoneOwner) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
        { $set: { status: 'onboarding' } }
      );
      return res.status(409).json({ message: 'That phone number or account is unavailable' });
    }

    createdUser = await User.create({
      email: transaction.googleEmail,
      phone,
      password: await hashPassword(password),
      name,
      googleId: transaction.googleSub,
      picture: transaction.googlePicture,
      role: 'customer',
    });
    await CustomerProfile.create({
      userId: createdUser._id,
      name,
      address,
      customerType,
      paymentTerms: 'one-time',
      defaultPaymentMethod: 'offline',
    });

    if (!(await completeTransaction(transaction._id, createdUser._id))) {
      await CustomerProfile.deleteOne({ userId: createdUser._id });
      await User.deleteOne({ _id: createdUser._id });
      return res.status(410).json({ status: 'expired', message: 'This sign-in transaction has expired' });
    }
    return res.status(201).json({ status: 'completed' });
  } catch (error: any) {
    if (createdUser?._id) {
      await CustomerProfile.deleteOne({ userId: createdUser._id }).catch(() => undefined);
      await User.deleteOne({ _id: createdUser._id }).catch(() => undefined);
    }
    await GoogleOAuthTransaction.updateOne(
      { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
      { $set: { status: 'onboarding' } }
    ).catch(() => undefined);
    if (error?.code === 11000) return res.status(409).json({ message: 'That phone number or Google account is already in use' });
    return res.status(500).json({ message: 'Google account setup failed' });
  }
};

export const linkGoogleAccount = async (req: Request, res: Response) => {
  const pollingCredential = req.body?.pollingCredential;
  const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const password = req.body?.password;
  if (typeof pollingCredential !== 'string' || pollingCredential.length < 32 || !identifier || typeof password !== 'string') {
    return res.status(400).json({ message: 'Sign-in details are required' });
  }

  const credentialHash = hashSecret(pollingCredential);
  const transaction: any = await GoogleOAuthTransaction.findOneAndUpdate(
    { pollingCredentialHash: credentialHash, status: 'linking', expiresAt: { $gt: new Date() } },
    { $set: { status: 'completing' } },
    { new: true }
  );
  if (!transaction) return res.status(409).json({ status: 'expired', message: 'This sign-in transaction is no longer available' });

  try {
    // A link is only ever offered for one pinned customer account; without it there is nothing safe to link.
    if (!transaction.linkTargetUserId) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing' },
        { $set: { status: 'failed', failureCode: 'link_target_missing' } }
      );
      return res.status(409).json({ status: 'failed', message: 'This sign-in transaction is no longer available' });
    }

    const accountQuery = identifier.includes('@')
      ? { email: identifier.toLowerCase() }
      : { phone: normalizeIndianMobilePhone(identifier) };
    const user: any = await User.findOne(accountQuery);
    // Ownership is proven before the role is checked, so an identifier alone never reveals an account's role.
    if (
      !user ||
      !user.isActive ||
      user._id.toString() !== transaction.linkTargetUserId.toString() ||
      !(await comparePassword(password, user.password))
    ) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing' },
        { $set: { status: 'linking' } }
      );
      return res.status(401).json({ message: 'Unable to verify that account' });
    }
    if (user.role !== 'customer') {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing' },
        { $set: { status: 'failed', failureCode: 'account_role_not_supported' } }
      );
      return res.status(403).json({ status: 'failed', message: 'Google sign-in is only available to customer accounts' });
    }

    const existingLink: any = await User.findOne({ googleId: transaction.googleSub });
    if (existingLink && existingLink._id.toString() !== user._id.toString()) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing' },
        { $set: { status: 'failed', failureCode: 'google_account_already_linked' } }
      );
      return res.status(409).json({ status: 'failed', message: 'That Google account is already linked' });
    }
    if (user.googleId && user.googleId !== transaction.googleSub) {
      await GoogleOAuthTransaction.updateOne(
        { _id: transaction._id, status: 'completing' },
        { $set: { status: 'linking' } }
      );
      return res.status(409).json({ message: 'That Hysafe account is linked to another Google account' });
    }

    user.googleId = transaction.googleSub;
    if (!user.name && transaction.googleName) user.name = transaction.googleName;
    if (transaction.googlePicture) user.picture = transaction.googlePicture;
    await user.save();
    if (!(await completeTransaction(transaction._id, user._id))) {
      return res.status(410).json({ status: 'expired', message: 'This sign-in transaction has expired' });
    }
    return res.json({ status: 'completed' });
  } catch {
    await GoogleOAuthTransaction.updateOne(
      { _id: transaction._id, status: 'completing', expiresAt: { $gt: new Date() } },
      { $set: { status: 'linking' } }
    ).catch(() => undefined);
    return res.status(500).json({ message: 'Google account linking failed' });
  }
};

export const googleOAuthReturnPage = (_req: Request, res: Response) => sendReturnPage(res);
