import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import {
  cancelGoogleSignIn,
  completeGoogleOnboarding,
  linkExistingGoogleAccount,
  GoogleOnboardingData,
} from '../../src/services/googleAuth.service';
import { COLORS } from '../../src/utils/constants';

type CustomerType = GoogleOnboardingData['customerType'];
const CUSTOMER_TYPES: CustomerType[] = ['home', 'shop', 'hotel', 'bank', 'event'];

export default function GoogleOnboardingScreen() {
  const router = useRouter();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const { acceptGoogleLogin } = useAuth();
  const [isLinking, setIsLinking] = useState(mode === 'linking');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [address, setAddress] = useState('');
  const [customerType, setCustomerType] = useState<CustomerType>('home');
  const [loading, setLoading] = useState(false);
  const [phoneConflict, setPhoneConflict] = useState(false);

  const submit = async () => {
    if (isLinking) {
      if (!identifier.trim() || !password) {
        Alert.alert('Missing details', 'Enter the email or phone and password for your existing Hysafe account.');
        return;
      }
    } else {
      const cleanPhone = phone.replace(/\D/g, '');
      if (!name.trim() || cleanPhone.length !== 10 || !address.trim()) {
        Alert.alert('Missing details', 'Enter your name, 10-digit phone number, and delivery address.');
        return;
      }
      if (password.length < 6) {
        Alert.alert('Password too short', 'Choose a password with at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        Alert.alert('Passwords do not match', 'Enter the same password in both password fields.');
        return;
      }
    }

    try {
      setLoading(true);
      if (isLinking) {
        const response = await linkExistingGoogleAccount(identifier.trim(), password);
        await acceptGoogleLogin(response);
        return;
      }

      const onboardingResult = await completeGoogleOnboarding({
            name: name.trim(),
            phone: phone.replace(/\D/g, ''),
            password,
            address: address.trim(),
            customerType,
          });
      if (onboardingResult.status === 'linking') {
        setIdentifier(phone.replace(/\D/g, ''));
        setPassword('');
        setIsLinking(true);
        Alert.alert('Existing account found', 'Enter your current Hysafe password to link this Google account.');
        return;
      }
      await acceptGoogleLogin(onboardingResult.response);
    } catch (error: any) {
      if (
        error.response?.status === 409 &&
        error.response?.data?.message === 'That phone number is unavailable. Use a different number.'
      ) {
        setPhoneConflict(true);
        return;
      }
      Alert.alert('Google sign-in failed', error.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            cancelGoogleSignIn();
            router.replace('/(auth)/login');
          }}
          accessibilityLabel="Back to login"
        >
          <Feather name="arrow-left" size={20} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{isLinking ? 'Link your Hysafe account' : 'Create Your HySafe Account'}</Text>
        <Text style={styles.subtitle}>
          {isLinking
            ? 'Confirm your existing account with its password. Your account role and phone login will stay unchanged.'
            : 'Add your customer details and choose a Hysafe password. The phone number is not verified.'}
        </Text>

        {isLinking ? (
          <>
            <TextInput
              style={styles.input}
              value={identifier}
              onChangeText={setIdentifier}
              placeholder="Account email or phone number"
              placeholderTextColor={COLORS.textLight}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Existing Hysafe password"
              placeholderTextColor={COLORS.textLight}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
          </>
        ) : (
          <>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Full name"
              placeholderTextColor={COLORS.textLight}
              autoCapitalize="words"
            />
            <View style={styles.phoneInput}>
              <Text style={styles.countryCode}>+91</Text>
              <TextInput
                style={styles.phoneField}
                value={phone}
                onChangeText={(value) => {
                  setPhone(value);
                  setPhoneConflict(false);
                }}
                placeholder="10-digit phone number"
                placeholderTextColor={COLORS.textLight}
                keyboardType="phone-pad"
                maxLength={14}
              />
            </View>
            {phoneConflict ? (
              <View style={styles.phoneConflict}>
                <Text style={styles.phoneConflictTitle}>This mobile number is already registered with HySafe.</Text>
                <Text style={styles.phoneConflictText}>
                  Please log in to your existing account using your phone number and password instead.
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    cancelGoogleSignIn();
                    router.replace('/(auth)/login');
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.phoneConflictLink}>Log in to existing account</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            <TextInput
              style={styles.input}
              value={address}
              onChangeText={setAddress}
              placeholder="Delivery address"
              placeholderTextColor={COLORS.textLight}
              multiline
            />
            <Text style={styles.label}>Customer type</Text>
            <View style={styles.typeRow}>
              {CUSTOMER_TYPES.map((type) => (
                <TouchableOpacity
                  key={type}
                  onPress={() => setCustomerType(type)}
                  style={[styles.typeButton, customerType === type && styles.typeButtonSelected]}
                >
                  <Text style={[styles.typeText, customerType === type && styles.typeTextSelected]}>
                    {type[0].toUpperCase() + type.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Create password (at least 6 characters)"
              placeholderTextColor={COLORS.textLight}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TextInput
              style={styles.input}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Confirm password"
              placeholderTextColor={COLORS.textLight}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
          </>
        )}

        <TouchableOpacity style={[styles.submitButton, loading && styles.disabled]} onPress={submit} disabled={loading}>
          {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.submitText}>{isLinking ? 'Link account' : 'Create HySafe Account'}</Text>}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { flexGrow: 1, padding: 24, paddingTop: 40 },
  backButton: { width: 44, height: 44, justifyContent: 'center', marginBottom: 12 },
  title: { color: COLORS.text, fontSize: 26, fontWeight: '700', marginBottom: 10 },
  subtitle: { color: COLORS.textLight, fontSize: 15, lineHeight: 22, marginBottom: 24 },
  input: {
    minHeight: 54,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    color: COLORS.text,
    fontSize: 16,
    marginBottom: 14,
  },
  phoneInput: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    marginBottom: 14,
    paddingHorizontal: 14,
  },
  phoneConflict: {
    marginTop: -6,
    marginBottom: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
  },
  phoneConflictTitle: { color: '#991B1B', fontSize: 14, fontWeight: '700', marginBottom: 4 },
  phoneConflictText: { color: '#7F1D1D', fontSize: 13, lineHeight: 19, marginBottom: 8 },
  phoneConflictLink: { color: '#1D4ED8', fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  countryCode: { color: COLORS.text, fontWeight: '600', paddingRight: 12 },
  phoneField: { flex: 1, color: COLORS.text, fontSize: 16 },
  label: { color: COLORS.text, fontWeight: '600', marginBottom: 8 },
  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  typeButton: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9 },
  typeButtonSelected: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  typeText: { color: COLORS.text, fontSize: 14 },
  typeTextSelected: { color: '#FFFFFF', fontWeight: '600' },
  submitButton: {
    minHeight: 54,
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  submitText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.65 },
});
