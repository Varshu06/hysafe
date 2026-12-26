import { AppState, AppStateStatus, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import api from './api';

WebBrowser.maybeCompleteAuthSession();

export interface GoogleAuthResponse {
  message: string;
  token: string;
  user: any;
}

export type GoogleFlowStartResult =
  | { status: 'redirecting' }
  | { status: 'onboarding' }
  | { status: 'linking' }
  | { status: 'completed'; response: GoogleAuthResponse };

export type GoogleReturnResult =
  | { status: 'onboarding' }
  | { status: 'linking' }
  | { status: 'failed' }
  | { status: 'expired' }
  | { status: 'consumed' }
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
const WEB_POLLING_CREDENTIAL_KEY = 'hysafe_google_oauth_polling_credential';

const getWebSessionStorage = (): Storage => {
  try {
    return window.sessionStorage;
  } catch {
    throw new Error('This browser cannot securely resume Google sign-in. Please enable session storage and try again.');
  }
};

const clearPollingCredential = (): void => {
  activePollingCredential = null;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    getWebSessionStorage().removeItem(WEB_POLLING_CREDENTIAL_KEY);
  }
};

const clearPollingCredentialForTerminalError = (error: any): void => {
  const status = error.response?.data?.status;
  if (status === 'failed' || status === 'expired' || status === 'consumed') {
    clearPollingCredential();
  }
};

const getActivePollingCredential = (): string | null => {
  if (!activePollingCredential && Platform.OS === 'web' && typeof window !== 'undefined') {
    activePollingCredential = getWebSessionStorage().getItem(WEB_POLLING_CREDENTIAL_KEY);
  }
  return activePollingCredential;
};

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
  const pollingCredential = getActivePollingCredential();
  if (!pollingCredential) throw new Error('Google sign-in session is no longer available');
  const response = await api.post('/auth/google/poll', {
    pollingCredential,
  });
  return response.data;
};

const pollForAuthResponse = async (attempts = 20): Promise<GoogleAuthResponse> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let result: any;
    try {
      result = await pollOnce();
    } catch (error: any) {
      const status = error.response?.status;
      if (status === 401 || status === 404 || status === 409 || status === 410) {
        clearPollingCredential();
      }
      throw error;
    }
    if (result.token && result.user) {
      clearPollingCredential();
      return result as GoogleAuthResponse;
    }
    if (result.status === 'failed' || result.status === 'expired' || result.status === 'consumed') {
      clearPollingCredential();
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
    const clientPlatform = Platform.OS === 'web' ? 'web' : 'native';
    const startResponse = await api.post('/auth/google/start', { clientPlatform });
    const { authorizationUrl, pollingCredential } = startResponse.data;
    if (typeof authorizationUrl !== 'string' || typeof pollingCredential !== 'string') {
      throw new Error('Google sign-in is not configured correctly');
    }
    if (clientPlatform === 'web') {
      getWebSessionStorage().setItem(WEB_POLLING_CREDENTIAL_KEY, pollingCredential);
      activePollingCredential = pollingCredential;
      window.location.assign(authorizationUrl);
      return { status: 'redirecting' };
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
          clearPollingCredential();
          return { status: 'completed', response: result as GoogleAuthResponse };
        }
        if (result.status === 'failed' || result.status === 'expired' || result.status === 'consumed') {
          clearPollingCredential();
          throw new Error('Google sign-in could not be completed. Please try again.');
        }
      } catch (error: any) {
        const status = error.response?.status;
        if (status && status < 500 && status !== 429) throw error;
      }
    }
    clearPollingCredential();
    throw new Error('Google sign-in expired. Please try again.');
  } catch (error: any) {
    clearPollingCredential();
    const message = error.response?.data?.message || error.message;
    throw new Error(message || 'Google sign-in failed');
  } finally {
    flowInProgress = false;
  }
};

export const resumeGoogleSignIn = async (): Promise<GoogleReturnResult> => {
  if (Platform.OS !== 'web') throw new Error('Google return is only available in a web browser');

  const pollingCredential = getActivePollingCredential();
  if (!pollingCredential) return { status: 'expired' };

  const expiresAt = Date.now() + 10 * 60 * 1000;
  while (Date.now() < expiresAt) {
    try {
      const result = await pollOnce();
      if (result.token && result.user) {
        clearPollingCredential();
        return { status: 'completed', response: result as GoogleAuthResponse };
      }
      if (result.status === 'onboarding' || result.status === 'linking') {
        return { status: result.status };
      }
      if (result.status === 'failed' || result.status === 'expired' || result.status === 'consumed') {
        clearPollingCredential();
        return { status: result.status };
      }
    } catch (error: any) {
      const status = error.response?.status;
      if (status === 401 || status === 404 || status === 409 || status === 410) {
        clearPollingCredential();
        if (status === 401) return { status: 'failed' };
        if (status === 409) return { status: 'consumed' };
        return { status: 'expired' };
      }
      throw error;
    }
    await delay(1000);
  }

  clearPollingCredential();
  return { status: 'expired' };
};

export const completeGoogleOnboarding = async (data: GoogleOnboardingData): Promise<GoogleOnboardingResult> => {
  const pollingCredential = getActivePollingCredential();
  if (!pollingCredential) throw new Error('Google sign-in session is no longer available');
  let response;
  try {
    response = await api.post('/auth/google/complete', {
      ...data,
      pollingCredential,
    });
  } catch (error: any) {
    clearPollingCredentialForTerminalError(error);
    throw error;
  }
  if (response.data.status === 'linking') return { status: 'linking' };
  return { status: 'completed', response: await pollForAuthResponse() };
};

export const linkExistingGoogleAccount = async (identifier: string, password: string): Promise<GoogleAuthResponse> => {
  const pollingCredential = getActivePollingCredential();
  if (!pollingCredential) throw new Error('Google sign-in session is no longer available');
  try {
    await api.post('/auth/google/link', {
      identifier,
      password,
      pollingCredential,
    });
  } catch (error: any) {
    clearPollingCredentialForTerminalError(error);
    throw error;
  }
  return pollForAuthResponse();
};

export const cancelGoogleSignIn = (): void => {
  clearPollingCredential();
};
