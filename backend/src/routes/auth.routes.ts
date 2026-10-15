import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { register, login, getProfile, changePassword, forgotPassword, verifyOtp, resetPassword } from '../controllers/auth.controller';
import { deleteAccount } from '../controllers/customer.controller';
import { authenticate } from '../middleware/auth.middleware';
import { validateBody } from '../middleware/validation.middleware';
import { loginSchema, registerSchema } from '../validators/auth.validation';
import {
  completeGoogleOnboarding,
  googleOAuthCallback,
  googleOAuthReturnPage,
  linkGoogleAccount,
  pollGoogleOAuth,
  startGoogleOAuth,
} from '../controllers/googleOAuth.controller';

const router = Router();

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 5, // Limit to 5 request OTP attempts per IP
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many password reset requests. Please try again in 15 minutes.' },
});

const verifyOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10, // Limit to 10 OTP verification attempts per IP
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many OTP verification attempts. Please try again in 15 minutes.' },
});

const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 5, // Limit to 5 password reset attempts per IP
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many password reset attempts. Please try again in 15 minutes.' },
});

const googleStartLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many Google sign-in attempts. Please try again later.' },
});

const googleCallbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many Google callbacks. Please try again later.' },
});

const googlePollLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many Google sign-in status checks. Please slow down.' },
});

const googleFinishLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many Google account completion attempts. Please try again later.' },
});

const googleReturnLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});

router.post('/register', validateBody(registerSchema), register);
router.post('/login', validateBody(loginSchema), login);
router.post('/google/start', googleStartLimiter, startGoogleOAuth);
router.get('/google/callback', googleCallbackLimiter, googleOAuthCallback);
router.get('/google/return', googleReturnLimiter, googleOAuthReturnPage);
router.post('/google/poll', googlePollLimiter, pollGoogleOAuth);
router.post('/google/complete', googleFinishLimiter, completeGoogleOnboarding);
router.post('/google/link', googleFinishLimiter, linkGoogleAccount);
router.post('/forgot-password', forgotPasswordLimiter, forgotPassword);
router.post('/verify-otp', verifyOtpLimiter, verifyOtp);
router.post('/reset-password', resetPasswordLimiter, resetPassword);
router.get('/me', authenticate, getProfile);
router.put('/change-password', authenticate, changePassword);
router.delete('/account', authenticate, deleteAccount);

export default router;




