import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { cancelGoogleSignIn, resumeGoogleSignIn } from '../../src/services/googleAuth.service';
import type { GoogleReturnResult } from '../../src/services/googleAuth.service';
import { COLORS } from '../../src/utils/constants';

const getStatusMessage = (status: GoogleReturnResult['status']): string => {
  if (status === 'failed') return 'Google could not verify this sign-in. Please try again.';
  if (status === 'consumed') return 'This Google sign-in has already been used. Please start again.';
  return 'This Google sign-in has expired. Please start again.';
};

export default function GoogleReturnScreen() {
  const router = useRouter();
  const { acceptGoogleLogin } = useAuth();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('Completing Google sign-in...');
  const hasStarted = useRef(false);

  const resume = useCallback(async () => {
    setLoading(true);
    setMessage('Completing Google sign-in...');
    try {
      const result = await resumeGoogleSignIn();
      if (result.status === 'completed') {
        await acceptGoogleLogin(result.response);
        router.replace('/(customer)');
        return;
      }
      if (result.status === 'onboarding' || result.status === 'linking') {
        router.replace({
          pathname: '/(auth)/google-onboarding',
          params: { mode: result.status },
        });
        return;
      }
      setMessage(getStatusMessage(result.status));
    } catch (error: any) {
      setMessage(error.message || 'Could not resume Google sign-in. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [acceptGoogleLogin, router]);

  useEffect(() => {
    if (hasStarted.current) return;
    hasStarted.current = true;
    void resume();
  }, [resume]);

  return (
    <View style={styles.container}>
      {loading ? <ActivityIndicator size="large" color={COLORS.primary} /> : null}
      <Text style={styles.title}>Google sign-in</Text>
      <Text style={styles.message}>{message}</Text>
      {!loading ? (
        <TouchableOpacity style={styles.button} onPress={() => void resume()}>
          <Text style={styles.buttonText}>Try again</Text>
        </TouchableOpacity>
      ) : null}
      {!loading ? (
        <TouchableOpacity
          onPress={() => {
            cancelGoogleSignIn();
            router.replace('/(auth)/login');
          }}
        >
          <Text style={styles.link}>Back to login</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 28,
  },
  title: {
    marginTop: 20,
    color: COLORS.text,
    fontSize: 24,
    fontWeight: '700',
  },
  message: {
    marginTop: 10,
    marginBottom: 24,
    color: COLORS.textLight,
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
  },
  button: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 24,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  link: {
    marginTop: 18,
    color: COLORS.primary,
    fontSize: 15,
    fontWeight: '600',
  },
});
