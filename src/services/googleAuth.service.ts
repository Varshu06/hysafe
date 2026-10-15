import { AppState, AppStateStatus } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import api from './api';

WebBrowser.maybeCompleteAuthSession();

export interface GoogleAuthResponse {
  message: string;
  token: string;
  user: any;
}

export type GoogleFlowStartResult =
  | { status: 'onboarding' }
  | { status: 'linking' }
  | { status: 'completed'; response: GoogleAuthResponse };

export interface GoogleOnboardingData {
  name: string;
  phone: string;
  password: string;
  address: string;
  customerType: 'home' | 'shop' | 'hotel' | 'bank' | 'event';
}

export type GoogleOnboardingResult =
  | { status: 'linking' }
  | { status: 'completed'; response: GoogleAuthResponse };

let activePollingCredential: string | null = null;
let flowInProgress = false;

const waitForAppToBeActive = async (): Promise<void> => {
  if (AppState.currentState === 'active') return;

  await new Promise<void>((resolve) => {
    let subscription: ReturnType<typeof AppState.addEventListener>;
    const onChange = (state: AppStateStatus) => {
      if (state === 'active') {
        subscription.remove();
        resolve();
      }
    };
    subscription = AppState.addEventListener('change', onChange);
    if (AppState.currentState === 'active') {
      subscription.remove();
      resolve();
    }
  });
};

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const pollOnce = async (): Promise<any> => {
  if (!activePollingCredential) throw new Error('Google sign-in session is no longer available');
  const response = await api.post('/auth/google/poll', {
    pollingCredential: activePollingCredential,
  });
  return response.data;
};

const pollForAuthResponse = async (attempts = 20): Promise<GoogleAuthResponse> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await pollOnce();
    if (result.token && result.user) {
      activePollingCredential = null;
      return result as GoogleAuthResponse;
    }
    if (result.status === 'failed' || result.status === 'expired' || result.status === 'consumed') {
      activePollingCredential = null;
      throw new Error('Google sign-in could not be completed. Please try again.');
    }
    await delay(500);
  }
  throw new Error('Google sign-in could not be completed. Please try again.');
};

export const beginGoogleSignIn = async (): Promise<GoogleFlowStartResult> => {
  if (flowInProgress) throw new Error('A Google sign-in is already in progress');
  flowInProgress = true;

  try {
    const startResponse = await api.post('/auth/google/start');
    const { authorizationUrl, pollingCredential } = startResponse.data;
    if (typeof authorizationUrl !== 'string' || typeof pollingCredential !== 'string') {
      throw new Error('Google sign-in is not configured correctly');
    }
    activePollingCredential = pollingCredential;

    const browserResult = await WebBrowser.openBrowserAsync(authorizationUrl);
    if (browserResult.type !== 'opened') {
      activePollingCredential = null;
      throw new Error('Could not open the browser for Google sign-in');
    }

    const expiresAt = Date.now() + 10 * 60 * 1000;
    while (Date.now() < expiresAt) {
      await waitForAppToBeActive();
      await delay(2000);
      try {
        const result = await pollOnce();
        if (result.status === 'onboarding' || result.status === 'linking') {
          return { status: result.status };
        }
        if (result.token && result.user) {
          activePollingCredential = null;
          return { status: 'completed', response: result as GoogleAuthResponse };
        }
        if (result.status === 'failed' || result.status === 'expired' || result.status === 'consumed') {
          throw new Error('Google sign-in could not be completed. Please try again.');
        }
      } catch (error: any) {
        const status = error.response?.status;
        if (status && status < 500 && status !== 429) throw error;
      }
    }
    activePollingCredential = null;
    throw new Error('Google sign-in expired. Please try again.');
  } catch (error: any) {
    activePollingCredential = null;
    const message = error.response?.data?.message || error.message;
    throw new Error(message || 'Google sign-in failed');
  } finally {
    flowInProgress = false;
  }
};

export const completeGoogleOnboarding = async (data: GoogleOnboardingData): Promise<GoogleOnboardingResult> => {
  if (!activePollingCredential) throw new Error('Google sign-in session is no longer available');
  const response = await api.post('/auth/google/complete', {
    ...data,
    pollingCredential: activePollingCredential,
  });
  if (response.data.status === 'linking') return { status: 'linking' };
  return { status: 'completed', response: await pollForAuthResponse() };
};

export const linkExistingGoogleAccount = async (identifier: string, password: string): Promise<GoogleAuthResponse> => {
  if (!activePollingCredential) throw new Error('Google sign-in session is no longer available');
  await api.post('/auth/google/link', {
    identifier,
    password,
    pollingCredential: activePollingCredential,
  });
  return pollForAuthResponse();
};
