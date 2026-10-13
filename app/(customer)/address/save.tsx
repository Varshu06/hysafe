import { Feather, Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addressStorage } from '../../../src/utils/addressStorage';
import AddressMap from '../../../src/components/customer/AddressMap';

interface LocationData {
  latitude: number;
  longitude: number;
  street: string;
  city: string;
  region: string;
  postalCode: string;
  name: string;
  fullAddress: string;
}

export default function SaveAddressScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const params = useLocalSearchParams();
  const routeValue = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
  const latitudeParam = routeValue(params.latitude);
  const longitudeParam = routeValue(params.longitude);
  const streetParam = routeValue(params.street) || '';
  const cityParam = routeValue(params.city) || '';
  const regionParam = routeValue(params.region) || '';
  const postalCodeParam = routeValue(params.postalCode) || '';
  const nameParam = routeValue(params.name) || '';
  const fullAddressParam = routeValue(params.fullAddress) || '';
  const typeParam = routeValue(params.type);
  const editParam = routeValue(params.edit);
  
  const [locationData, setLocationData] = useState<LocationData | null>(null);
  const [houseNumber, setHouseNumber] = useState('');
  const [apartmentRoad, setApartmentRoad] = useState('');
  const [saveAs, setSaveAs] = useState('Home');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [saveAsName, setSaveAsName] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const previousPrefillAddress = useRef<string | null>(null);
  const mapPreviewHeight = Math.min(220, Math.max(140, windowHeight * 0.25));
  const hasValidCoordinates = Boolean(locationData) && Number.isFinite(locationData?.latitude) && Number.isFinite(locationData?.longitude) && Math.abs(locationData!.latitude) <= 90 && Math.abs(locationData!.longitude) <= 180;

  useEffect(() => {
    const latitude = Number(latitudeParam);
    const longitude = Number(longitudeParam);
    if (!latitudeParam || !longitudeParam || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      setLocationData((current) => current === null ? current : null);
      if (editParam === 'true') {
        setApartmentRoad((current) => current === previousPrefillAddress.current ? '' : current);
        previousPrefillAddress.current = null;
      }
      return;
    }

    const nextLocation: LocationData = {
      latitude,
      longitude,
      street: streetParam,
      city: cityParam,
      region: regionParam,
      postalCode: postalCodeParam,
      name: nameParam,
      fullAddress: fullAddressParam,
    };
    setLocationData((current) => {
      if (current && Object.keys(nextLocation).every((key) => current[key as keyof LocationData] === nextLocation[key as keyof LocationData])) return current;
      return nextLocation;
    });

    if (typeof typeParam === 'string') {
        const knownTypes = ['Home', 'Work', 'Friends and Family', 'Others'];
        if (knownTypes.includes(typeParam)) setSaveAs(typeParam);
        else { setSaveAs('Others'); setSaveAsName(typeParam); }
    }
    if (editParam === 'true') {
      setApartmentRoad((current) => current === previousPrefillAddress.current || previousPrefillAddress.current === null ? fullAddressParam : current);
      previousPrefillAddress.current = fullAddressParam;
    }
  }, [latitudeParam, longitudeParam, streetParam, cityParam, regionParam, postalCodeParam, nameParam, fullAddressParam, typeParam, editParam]);

  const getShortAddress = () => {
    if (!locationData) return 'Location unavailable';
    return locationData.name || locationData.street || 'Selected location';
  };

  const getFullAddress = () => {
    if (!locationData) return 'Go back and choose a location.';
    return locationData.fullAddress || `${locationData.latitude.toFixed(5)}, ${locationData.longitude.toFixed(5)}`;
  };

  const handleSave = async () => {
    if (!locationData || !Number.isFinite(locationData.latitude) || !Number.isFinite(locationData.longitude) || Math.abs(locationData.latitude) > 90 || Math.abs(locationData.longitude) > 180) {
      const message = 'The selected location is missing or invalid. Go back and choose a location again.';
      setError(message);
      if (Platform.OS !== 'web') Alert.alert(t('error'), message);
      return;
    }
    const placeSummary = editParam === 'true' ? '' : locationData.fullAddress.trim();
    const fullAddress = [houseNumber.trim(), apartmentRoad.trim(), placeSummary].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join(', ');
    if (!fullAddress) {
      const message = 'Enter a house or area address, or choose a searched place with an address summary.';
      setError(message);
      if (Platform.OS !== 'web') Alert.alert(t('addressRequired'), message);
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const addressIdParam = routeValue(params.addressId);
      const addressId = editParam === 'true' && addressIdParam ? addressIdParam : `addr-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      await addressStorage.addAddress({
        id: addressId,
        type: saveAs === 'Others' ? (saveAsName.trim() || 'Others') : saveAs,
        address: fullAddress.length > 30 ? `${fullAddress.slice(0, 30)}...` : fullAddress,
        fullAddress,
        location: { lat: locationData.latitude, lng: locationData.longitude },
      });
      if (editParam !== 'true') await addressStorage.setSelectedAddressId(addressId);
      router.replace('/(customer)');
    } catch (saveError) {
      console.error('Error saving address:', saveError);
      const message = 'Could not save this address. Please check your connection and try again.';
      setError(message);
      if (Platform.OS !== 'web') Alert.alert(t('error'), message);
    } finally {
      setIsSaving(false);
    }
  };

  const getTagIcon = (tag: string) => {
    switch (tag) {
      case 'Home': return '🏠';
      case 'Work': return '💼';
      case 'Friends and Family': return '👥';
      case 'Others': return '📍';
      default: return '📍';
    }
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <TouchableOpacity 
          style={styles.backButton}
          onPress={() => router.back()}
        >
          <Feather name="arrow-left" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Save Address</Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView 
        style={styles.content}
        contentContainerStyle={[styles.contentContainer, { paddingBottom: insets.bottom + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        {Platform.OS === 'web' && (hasValidCoordinates ? (
          <View style={[styles.mapPreview, { height: mapPreviewHeight }]}>
            <AddressMap
              latitude={locationData!.latitude}
              longitude={locationData!.longitude}
              onLocationChange={() => {}}
              interactive={false}
              showZoomControls={false}
              markerVisible
              height={mapPreviewHeight}
            />
          </View>
        ) : (
          <View style={[styles.mapPreviewFallback, { height: mapPreviewHeight }]}>
            <Ionicons name="location-outline" size={24} color="#94A3B8" />
            <Text style={styles.mapPreviewFallbackText}>Map preview unavailable. Go back and confirm a location.</Text>
          </View>
        ))}
        {/* Location Info */}
        <View style={styles.locationInfo}>
          <View style={styles.locationIconContainer}>
            <Ionicons name="location-sharp" size={24} color="#3B82F6" />
          </View>
          <View style={styles.locationTextContainer}>
            <Text style={styles.locationTitle}>{getShortAddress()}</Text>
            <Text style={styles.locationAddress} numberOfLines={2}>
              {getFullAddress()}
            </Text>
          </View>
        </View>

        {/* Information Box */}
        <View style={styles.infoBox}>
          <Text style={styles.infoText}>
            The more accurate your address, the quicker we can reach you!
          </Text>
        </View>

        {/* Form Inputs */}
        <View style={styles.form}>
          <TextInput 
            placeholder="House / Flat / Block number."
            style={styles.input}
            placeholderTextColor="#94A3B8"
            value={houseNumber}
            onChangeText={setHouseNumber}
          />
          <TextInput 
            placeholder="Apartment / Road / Area (Recommended)"
            style={styles.input}
            placeholderTextColor="#94A3B8"
            value={apartmentRoad}
            onChangeText={setApartmentRoad}
          />
        </View>
        {saveAs === 'Others' && <TextInput placeholder="Enter a name for this address" style={styles.input} placeholderTextColor="#94A3B8" value={saveAsName} onChangeText={setSaveAsName} />}

        {/* Save As Section */}
        <Text style={styles.saveAsLabel}>Save As</Text>
        <View style={styles.tagsContainer}>
          {['Home', 'Work', 'Friends and Family', 'Others'].map((tag) => (
            <TouchableOpacity 
              key={tag} 
              style={[styles.tag, saveAs === tag && styles.activeTag]}
              onPress={() => setSaveAs(tag)}
            >
              <Text style={styles.tagIcon}>{getTagIcon(tag)}</Text>
              <Text style={[styles.tagText, saveAs === tag && styles.activeTagText]}>
                {tag}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Receiver's Phone Number Section - Only show for Work or Friends and Family */}
        {(saveAs === 'Work' || saveAs === 'Friends and Family') && (
          <View style={styles.receiverPhoneSection}>
            <Text style={styles.receiverPhoneLabel}>Receiver's phone number(optional)</Text>
            <Text style={styles.receiverPhoneHint}>
              we will call on 9342981843, if you are unavailable on this number
            </Text>
            <TextInput
              placeholder="Enter receiver's phone number"
              style={styles.input}
              placeholderTextColor="#94A3B8"
              value={receiverPhone}
              onChangeText={setReceiverPhone}
              keyboardType="phone-pad"
            />
          </View>
        )}

        {error ? <Text accessibilityRole="alert" style={{ color: '#FCA5A5', marginBottom: 12 }}>{error}</Text> : null}

        {/* Save Address Button */}
        <TouchableOpacity 
          style={styles.saveButton}
          onPress={() => void handleSave()}
          disabled={isSaving}
        >
          <Text style={styles.saveButtonText}>{isSaving ? 'Saving…' : 'Save Address'}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: '#0F172A',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 3,
    position: 'relative',
  },
  backButton: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8,
    position: 'absolute',
    left: 16,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  placeholder: {
    width: 40,
    position: 'absolute',
    right: 16,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  mapPreview: {
    width: '100%',
    overflow: 'hidden',
    borderRadius: 10,
    marginBottom: 16,
  },
  mapPreviewFallback: {
    width: '100%',
    backgroundColor: '#1E293B',
    borderRadius: 10,
    marginBottom: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  mapPreviewFallbackText: {
    color: '#CBD5E1',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
  },
  locationInfo: {
    flexDirection: 'row',
    marginBottom: 16,
  },
  locationIconContainer: {
    marginRight: 12,
    marginTop: 2,
  },
  locationTextContainer: {
    flex: 1,
  },
  locationTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: 'white',
    marginBottom: 4,
  },
  locationAddress: {
    fontSize: 14,
    color: '#94A3B8',
    lineHeight: 20,
  },
  infoBox: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
    marginBottom: 20,
  },
  infoText: {
    fontSize: 14,
    color: '#0C4A6E',
    lineHeight: 20,
  },
  form: {
    marginBottom: 20,
  },
  input: {
    backgroundColor: '#1E293B',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: 'white',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#334155',
  },
  saveAsLabel: {
    fontSize: 16,
    fontWeight: 'bold',
    color: 'white',
    marginBottom: 12,
  },
  tagsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 24,
    gap: 8,
  },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#475569',
    marginRight: 8,
    marginBottom: 8,
  },
  activeTag: {
    backgroundColor: 'white',
    borderColor: '#0F172A',
  },
  tagIcon: {
    fontSize: 16,
    marginRight: 6,
  },
  tagText: {
    fontSize: 14,
    color: '#94A3B8',
    fontWeight: '500',
  },
  activeTagText: {
    color: '#0F172A',
    fontWeight: '600',
  },
  receiverPhoneSection: {
    marginBottom: 24,
  },
  receiverPhoneLabel: {
    fontSize: 15,
    color: '#94A3B8',
    marginBottom: 6,
    fontWeight: '500',
  },
  receiverPhoneHint: {
    fontSize: 12,
    color: '#64748B',
    marginBottom: 12,
    lineHeight: 16,
  },
  saveButton: {
    backgroundColor: '#0EA5E9',
    paddingVertical: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 0,
  },
  saveButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
});










