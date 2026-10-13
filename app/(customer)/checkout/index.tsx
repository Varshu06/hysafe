import { Feather, Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { AddOns } from "../../../src/components/customer/AddOns";
import { AddressPickerModal } from "../../../src/components/customer/AddressPickerModal";
import AddressMap from "../../../src/components/customer/AddressMap";
import { BillDetailsModal } from "../../../src/components/customer/BillDetailsModal";
import { DeliveryTimeModal } from "../../../src/components/customer/DeliveryTimeModal";
import { DeliveryInstructionsSheet } from "../../../src/components/customer/DeliveryInstructionsSheet";
import { ReceiverDetailsModal } from "../../../src/components/customer/ReceiverDetailsModal";
import { useAuth } from "../../../src/context/AuthContext";
import { useCart } from "../../../src/context/CartContext";
import { useOrder } from "../../../src/context/OrderContext";
import { createOrder } from "../../../src/services/order.service";
import { getProductsByIds } from "../../../src/services/product.service";
import {
  addressStorage,
  SavedAddress,
} from "../../../src/utils/addressStorage";
import { haversineKm } from "../../../src/utils/geo";
import {
  COLORS,
  FACTORY_LOCATION,
  SERVICE_RADIUS_KM,
} from "../../../src/utils/constants";
import { useTranslation } from "react-i18next";
import { Order } from "../../../src/types/order.types";
import { Product } from "../../../src/types/product.types";
import { useProduct } from "../../../src/context/ProductContext";

export default function CheckoutScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const {
    items,
    incrementQuantity,
    decrementQuantity,
    getTotalPrice,
    clearCart,
    deliveryInstructions,
    setDeliveryInstructions,
  } = useCart();
  const { refreshOrders } = useOrder();
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [showOrderConfirmation, setShowOrderConfirmation] = useState(false);
  const [showServiceAreaWarning, setShowServiceAreaWarning] = useState(false);
  const [showPriceChangeWarning, setShowPriceChangeWarning] = useState(false);
  const [checkoutNotice, setCheckoutNotice] = useState<{ title: string; message: string } | null>(null);
  const [orderError, setOrderError] = useState("");
  const [pendingOrderData, setPendingOrderData] = useState<Partial<Order> | null>(null);
  const orderSubmissionLock = useRef(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [showDeliveryTime, setShowDeliveryTime] = useState(false);
  const [scheduledDate, setScheduledDate] = useState<Date>(new Date());
  const [scheduledTime, setScheduledTime] = useState({
    hour: "07",
    minute: "30",
    ampm: "AM" as const,
  });
  const [isScheduledDelivery, setIsScheduledDelivery] = useState(false);
  const [showAddressPicker, setShowAddressPicker] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(
    null,
  );
  const [showReceiverModal, setShowReceiverModal] = useState(false);
  const [receiverName, setReceiverName] = useState(
    () => user?.name || "Receiver",
  );
  const [receiverPhone, setReceiverPhone] = useState(() => {
    const raw = (user?.phone || "").replace(/[^0-9]/g, "");
    return raw ? raw.slice(-10) : "";
  });
  const [showBillDetails, setShowBillDetails] = useState(false);
  const [isEventOrder, setIsEventOrder] = useState(false);
  const [eventName, setEventName] = useState("");
  const [distanceFromFactory, setDistanceFromFactory] = useState<number | null>(
    null,
  );
  const [isWithinServiceArea, setIsWithinServiceArea] = useState<boolean>(true);
  const { products: availableProducts } = useProduct();
  // Load saved addresses
  const loadAddresses = useCallback(async () => {
    const addresses = await addressStorage.getAllAddresses(user);
    setSavedAddresses(addresses);
    const storedId = await addressStorage.getSelectedAddressId();
    const validId = storedId && addresses.some((address) => address.id === storedId) ? storedId : null;
    if (storedId && !validId) await addressStorage.setSelectedAddressId('');
    setSelectedAddressId(validId);
  }, [user]);

  useEffect(() => {
    loadAddresses();
  }, [loadAddresses]);

  // Refresh addresses when screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadAddresses();
    }, [loadAddresses]),
  );

  const subtotal = getTotalPrice();

  // Determine order-level delivery charge using available product data (max of deliveryCharge)
  const computeDeliveryCharge = () => {
    try {
      if (!items || items.length === 0) return 0;
      const charges = items.map((it) => {
        const p = availableProducts.find((ap) => ap.id === it.id);
        return Number(p?.deliveryCharge ?? it.deliveryCharge ?? 0);
      });
      return charges.length > 0 ? Math.max(...charges) : 0;
    } catch (e) {
      return 0;
    }
  };

  const deliveryCharge = computeDeliveryCharge();
  const totalPrice = subtotal + deliveryCharge;

  const getScheduledLabel = () => {
    const dateLabel = scheduledDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
    const timeLabel = `${scheduledTime.hour}:${scheduledTime.minute} ${scheduledTime.ampm}`;
    return `${dateLabel}, ${timeLabel}`;
  };
  const selectedAddress =
    savedAddresses.find((a) => a.id === selectedAddressId) ||
    null;
  const selectedAddressCoordinates = selectedAddress?.location &&
    Number.isFinite(selectedAddress.location.lat) &&
    Number.isFinite(selectedAddress.location.lng)
      ? { latitude: selectedAddress.location.lat, longitude: selectedAddress.location.lng }
      : null;

  const showCheckoutNotice = (title: string, message: string) => {
    setCheckoutNotice({ title, message });
  };

  // Calculate distance from factory and validate 5km radius
  React.useEffect(() => {
    if (selectedAddress?.location) {
      const distance = haversineKm(FACTORY_LOCATION, selectedAddress.location);
      setDistanceFromFactory(distance);
      setIsWithinServiceArea(
        distance !== null && distance <= SERVICE_RADIUS_KM,
      );
    } else {
      setDistanceFromFactory(null);
      setIsWithinServiceArea(true); // Assume valid if no location data
    }
  }, [selectedAddress]);

  const prepareOrderConfirmation = async () => {
    if (!selectedAddress) {
      showCheckoutNotice(t("Error"), t("pleaseSelectDeliveryAddress"));
      return;
    }

    if (items.length === 0) {
      showCheckoutNotice(t("Error"), t("emptyCart"));
      return;
    }

    if (isPlacingOrder) {
      return;
    }

    setIsPlacingOrder(true);
    try {
      // Calculate total quantity
      const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
      const cartProductIds = items.map((item) => item.id);

      let latestProducts: Map<string, Product>;
      try {
        latestProducts = await getProductsByIds(cartProductIds);
      } catch (error: any) {
        showCheckoutNotice(
          t("unableToVerifyCart"),
          t("verifyCartConnectionError"),
        );
        return;
      }

      // Validate stock and availability per item
      for (const item of items) {
        const latestProduct = latestProducts.get(item.id);
        if (!latestProduct) {
          showCheckoutNotice(
            t("productUnavailable"),
            t("productNoLongerAvailable", { product: item.name }),
          );
          return;
        }

        if (latestProduct.comingSoon || latestProduct.availabilityState === "coming_soon") {
          showCheckoutNotice(
            t("comingSoon"),
            t("productComingSoonMessage", { product: latestProduct.name }),
          );
          return;
        }

        if (latestProduct.available === false) {
          showCheckoutNotice(
            t("productUnavailable"),
            t("productUnavailableMessage", { product: latestProduct.name }),
          );
          return;
        }

        if (Number(latestProduct.quantity) === 0) {
          showCheckoutNotice(
            t("outOfStock"),
            t("outOfStockMessage", { product: latestProduct.name }),
          );
          return;
        }

        if (Number(latestProduct.quantity) < item.quantity) {
          showCheckoutNotice(
            t("insufficientQuantity"),
            t("insufficientQuantityMessage", {
              available: latestProduct.quantity,
              product: latestProduct.name,
            }),
          );
          return;
        }
      }

      const changedProducts = items.reduce(
        (acc, item) => {
          const latestProduct = latestProducts.get(item.id);
          if (!latestProduct) {
            return acc;
          }

          const priceChanged = item.price !== latestProduct.price;
          const deliveryChanged =
            item.deliveryCharge !== latestProduct.deliveryCharge;

          if (priceChanged || deliveryChanged) {
            acc.push({
              productName: latestProduct.name,
              oldPrice: item.price,
              newPrice: latestProduct.price,
              oldDeliveryCharge: item.deliveryCharge,
              newDeliveryCharge: latestProduct.deliveryCharge,
            });
          }
          return acc;
        },
        [] as Array<{
          productName: string;
          oldPrice: number;
          newPrice: number;
          oldDeliveryCharge: number;
          newDeliveryCharge: number;
        }>,
      );

      // Prepare order data with latest backend prices and charges
      const orderData: Partial<Order> = {
        quantity: totalQuantity,
        items: items.map((item) => {
          const latestProduct = latestProducts.get(item.id)!;
          return {
            productId: latestProduct.id,
            productName: latestProduct.name,
            quantity: item.quantity,
            price: latestProduct.price,
            deliveryCharge: latestProduct.deliveryCharge,
          };
        }),
        deliveryAddress: selectedAddress.fullAddress || selectedAddress.address,
        location: selectedAddress.location,
        paymentMethod: "offline",
        notes: deliveryInstructions || "",
        deliveryCharge: deliveryCharge,
        deliverySlot: isScheduledDelivery
          ? new Date(
            `${scheduledDate.toISOString().split("T")[0]}T${scheduledTime.hour}:${scheduledTime.minute}:00`,
          ).toISOString()
          : undefined,
        isEventOrder: isEventOrder,
        eventName: isEventOrder ? eventName : undefined,
        receiverName: receiverName,
        receiverPhone: receiverPhone ? `+91${receiverPhone}` : undefined,
        paymentTerms: "one-time",
        isRecurring: false,
      };

      setPendingOrderData(orderData);
      setOrderError("");
      if (changedProducts.length > 0) setShowPriceChangeWarning(true);
      else setShowOrderConfirmation(true);
    } catch (error: any) {
      showCheckoutNotice(
        t("Error"),
        error.message || t("failedToPlaceOrder"),
      );
    } finally {
      setIsPlacingOrder(false);
    }
  };

  const confirmOrder = async () => {
    if (!pendingOrderData || orderSubmissionLock.current) return;
    orderSubmissionLock.current = true;
    setIsPlacingOrder(true);
    setOrderError("");
    try {
      const response = await createOrder(pendingOrderData);
      if (!response.success || !response.order) {
        throw new Error((response as any).message || t("failedToPlaceOrder"));
      }
      setShowOrderConfirmation(false);
      setPendingOrderData(null);
      clearCart();
      try { await refreshOrders(); } catch { /* Home refreshes the real order list on focus. */ }
      router.replace("/(customer)");
    } catch (error: any) {
      setOrderError(error.message || t("failedToPlaceOrder"));
    } finally {
      orderSubmissionLock.current = false;
      setIsPlacingOrder(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <Feather name="arrow-left" size={24} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t("checkout")}</Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Cart Items */}
        {items.length === 0 ? (
          <View style={styles.emptyCart}>
            <Text style={styles.emptyCartText}>{t("emptyCart")}</Text>
            <TouchableOpacity
              style={styles.browseBtn}
              onPress={() => router.push("/(customer)/products")}
            >
              <Text style={styles.browseBtnText}>{t("browseProducts")}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          items.map((item) => (
            <LinearGradient
              key={item.id}
              colors={["#FFFFFF", "#F8FCFF"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.mainItemContainer}
            >
              <View style={styles.itemRow}>
                <Text style={styles.itemName}>{item.name}</Text>
                <View style={styles.quantityRow}>
                  <View style={styles.counter}>
                    <TouchableOpacity
                      onPress={() => decrementQuantity(item.id)}
                    >
                      <Text style={styles.counterBtn}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.count}>{item.quantity}</Text>
                    <TouchableOpacity
                      onPress={() => incrementQuantity(item.id)}
                    >
                      <Text style={styles.counterBtn}>+</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.itemPrice}>
                    ₹{item.price * item.quantity}
                  </Text>
                </View>
              </View>
            </LinearGradient>
          ))
        )}

        {/* Delivery and Bill Details Card */}
        {items.length > 0 && (
          <LinearGradient
            colors={["#FFFFFF", "#F8FCFF"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.detailsCard}
          >
            {/* Delivery Time */}
            <View style={styles.detailRow}>
              <Ionicons name="car-outline" size={20} color="#102841" />
              <View style={styles.detailContent}>
                <Text style={styles.detailTitle}>
                  {isScheduledDelivery
                    ? `${t("scheduled")}: ${getScheduledLabel()}`
                    : `${t("deliveryIn1hr2hrs")}`}
                </Text>
                <TouchableOpacity
                  onPress={() => setShowDeliveryTime(true)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.detailLink}>
                    {isScheduledDelivery
                      ? `${t("changeDeliveryTime")}`
                      : `${t("notNowSetDeliveryTime")}`}
                  </Text>
                </TouchableOpacity>
                {/* Event/Wedding Order Toggle */}
                <TouchableOpacity
                  onPress={() => setIsEventOrder(!isEventOrder)}
                  style={styles.eventToggle}
                  activeOpacity={0.85}
                >
                  <View
                    style={[
                      styles.checkbox,
                      isEventOrder && styles.checkboxChecked,
                    ]}
                  >
                    {isEventOrder && (
                      <Ionicons name="checkmark" size={14} color="white" />
                    )}
                  </View>
                  <Text style={styles.eventLabel}>
                    {t("eventWeddingOrder")}
                  </Text>
                </TouchableOpacity>
                {/* Event Name Input - Shows when event toggle is ON */}
                {isEventOrder && (
                  <View style={styles.eventNameContainer}>
                    <TextInput
                      style={styles.eventNameInput}
                      placeholder={t("eventNamePlaceholder")}
                      placeholderTextColor={COLORS.textLight}
                      value={eventName}
                      onChangeText={setEventName}
                    />
                  </View>
                )}
              </View>
            </View>

            {/* Delivery Address */}
            <TouchableOpacity
              style={styles.detailRow}
              activeOpacity={0.85}
              onPress={() => setShowAddressPicker(true)}
            >
              <Ionicons name="home-outline" size={20} color="#102841" />
              <View style={styles.detailContent}>
                <Text style={styles.detailTitle}>{t("deliveryAtHome")}</Text>
                <Text style={styles.detailSubtext} numberOfLines={1}>
                  {selectedAddress?.address || t("selectDeliveryAddress")}
                </Text>
                {/* 5km Radius Validation */}
                {distanceFromFactory !== null && (
                  <View style={styles.distanceInfo}>
                    <Ionicons
                      name={
                        isWithinServiceArea ? "checkmark-circle" : "warning"
                      }
                      size={14}
                      color={
                        isWithinServiceArea ? COLORS.success : COLORS.error
                      }
                    />
                    <Text
                      style={[
                        styles.distanceText,
                        !isWithinServiceArea && styles.distanceTextError,
                      ]}
                      numberOfLines={2}
                    >
                      {isWithinServiceArea
                        ? t("withinServiceArea", { dist: distanceFromFactory.toFixed(1) })
                        : t("outsideServiceArea", { dist: distanceFromFactory.toFixed(1) })}
                    </Text>
                  </View>
                )}
                <TouchableOpacity onPress={() => setShowInstructions(true)}>
                  <Text style={styles.detailLink}>
                    {deliveryInstructions || t("addDeliveryInstructions")}
                  </Text>
                </TouchableOpacity>
              </View>
              <Feather name="chevron-right" size={20} color="#94A3B8" />
            </TouchableOpacity>
            <View style={styles.addressMapCard}>
              <Text style={styles.addressMapTitle}>Delivery location</Text>
              {selectedAddressCoordinates ? (
                <View style={styles.addressMapFrame}>
                  <AddressMap
                    latitude={selectedAddressCoordinates.latitude}
                    longitude={selectedAddressCoordinates.longitude}
                    interactive={false}
                    height={190}
                    onLocationChange={() => {}}
                  />
                </View>
              ) : (
                <Text style={styles.addressMapUnavailable}>No saved map location for this address.</Text>
              )}
            </View>

            {/* Contact Person */}
            <TouchableOpacity
              style={styles.detailRow}
              activeOpacity={0.85}
              onPress={() => setShowReceiverModal(true)}
            >
              <Ionicons name="call-outline" size={20} color="#102841" />
              <View style={styles.detailContent}>
                <Text style={styles.detailTitle}>
                  {receiverName}
                  {receiverPhone ? `, +91 ${receiverPhone}` : ""}
                </Text>
              </View>
              <Feather name="chevron-right" size={20} color="#94A3B8" />
            </TouchableOpacity>

            {/* Recurring plans support one checkout product only. */}
            {items.length === 1 ? <View style={styles.detailRow}>
              <Ionicons name="repeat-outline" size={20} color="#102841" />
              <View style={styles.detailContent}>
                <Text style={styles.detailTitle}>{t("recurringDelivery")}</Text>
                <Text style={styles.detailSubtext}>
                  {t("recurringDeliveryDescription")}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => router.push({ pathname: "/(customer)/recurring-delivery/setup", params: { instruction: deliveryInstructions } })}
                style={styles.toggleSwitch}
              >
                <View style={styles.switch}><View style={styles.switchThumb} /></View>
              </TouchableOpacity>
            </View> : null}

            <View style={styles.detailRow}>
              <Ionicons name="cash-outline" size={20} color="#102841" />
              <View style={styles.detailContent}>
                <Text style={styles.detailTitle}>{t("cash")}</Text>
                <Text style={styles.detailSubtext}>{t("codDescription")}</Text>
              </View>
            </View>

            {/* Total Bill */}
            <TouchableOpacity
              style={styles.detailRowLast}
              activeOpacity={0.85}
              onPress={() => setShowBillDetails(true)}
            >
              <Ionicons name="receipt-outline" size={20} color="#102841" />
              <View style={styles.detailContent}>
                <Text style={styles.detailTitle}>
                  {t("totalBill")} ₹{totalPrice}
                </Text>
              </View>
              <Feather name="chevron-right" size={20} color="#94A3B8" />
            </TouchableOpacity>
          </LinearGradient>
        )}
      </ScrollView>

      {items.length > 0 && (
        <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
          <TouchableOpacity
            style={[
              styles.payButton,
              isPlacingOrder && styles.payButtonDisabled,
            ]}
            onPress={async () => {
              // Warn but allow orders outside service area
              if (!isWithinServiceArea && distanceFromFactory !== null) {
                setShowServiceAreaWarning(true);
                return;
              }

              void prepareOrderConfirmation();
            }}
            disabled={isPlacingOrder}
          >
            <Text
              style={styles.payButtonText}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {isPlacingOrder
                ? t("placingOrder")
                : !isWithinServiceArea && distanceFromFactory !== null
                  ? `${t("proceed")} (${distanceFromFactory.toFixed(1)} km)`
                  : `${t("placeOrder")} - ₹${totalPrice}`}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <DeliveryInstructionsSheet
        visible={showInstructions}
        onClose={() => setShowInstructions(false)}
        onSave={(val) => setDeliveryInstructions(val)}
        initial={deliveryInstructions}
      />

      <AddressPickerModal
        visible={showAddressPicker}
        addresses={savedAddresses}
        selectedId={selectedAddressId}
        onClose={() => setShowAddressPicker(false)}
        onSelect={async (addr) => {
          setSelectedAddressId(addr.id);
          // Save as selected address
          await addressStorage.setSelectedAddressId(addr.id);
          // Refresh addresses in case user added a new one
          const addresses = await addressStorage.getAllAddresses(user);
          setSavedAddresses(addresses);
        }}
        onAddNew={() => {
          setShowAddressPicker(false);
          router.push("/(customer)/address/search");
        }}
      />

      <ReceiverDetailsModal
        visible={showReceiverModal}
        initialName={receiverName}
        initialPhone={receiverPhone}
        onClose={() => setShowReceiverModal(false)}
        onConfirm={({ name, phone }) => {
          setReceiverName(name);
          setReceiverPhone(phone);
        }}
      />

      <BillDetailsModal
        visible={showBillDetails}
        items={items}
        onClose={() => setShowBillDetails(false)}
        deliveryFee={deliveryCharge}
      />

      <DeliveryTimeModal
        visible={showDeliveryTime}
        selectedDate={scheduledDate}
        selectedTime={scheduledTime as any}
        isEventOrder={isEventOrder}
        onClose={() => setShowDeliveryTime(false)}
        onConfirm={({ date, time, isEvent }) => {
          setScheduledDate(date);
          setScheduledTime(time as any);
          setIsScheduledDelivery(true);
          setIsEventOrder(isEvent || false);
        }}
      />

      <Modal
        visible={showOrderConfirmation}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isPlacingOrder) {
            setShowOrderConfirmation(false);
            setPendingOrderData(null);
          }
        }}
      >
        <View style={styles.confirmationOverlay}>
          <View style={styles.confirmationCard}>
            <Text style={styles.confirmationTitle}>{t("confirmOrder", { defaultValue: "Confirm order" })}</Text>
            <View style={styles.confirmationItems}>
              {pendingOrderData?.items?.map((item: any, index: number) => (
                <Text key={`${item.productId || item.productName}-${index}`} style={styles.confirmationItem}>
                  {item.productName} × {item.quantity}
                </Text>
              ))}
            </View>
            <Text style={styles.confirmationLabel}>{t("deliveryAddress", { defaultValue: "Delivery address" })}</Text>
            <Text style={styles.confirmationAddress}>{selectedAddress?.fullAddress || selectedAddress?.address}</Text>
            <Text style={styles.confirmationTotal}>{t("totalBill")} ₹{pendingOrderData?.items?.reduce((sum: number, item: any) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0)! + Number(pendingOrderData?.deliveryCharge || 0)}</Text>
            {orderError ? <Text accessibilityRole="alert" style={styles.confirmationError}>{orderError}</Text> : null}
            <View style={styles.confirmationActions}>
              <TouchableOpacity
                style={styles.confirmationCancel}
                disabled={isPlacingOrder}
                onPress={() => {
                  setShowOrderConfirmation(false);
                  setPendingOrderData(null);
                }}
              ><Text style={styles.confirmationCancelText}>{t("cancel")}</Text></TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmationSubmit, isPlacingOrder && styles.payButtonDisabled]}
                disabled={isPlacingOrder}
                onPress={() => void confirmOrder()}
              ><Text style={styles.confirmationSubmitText}>{isPlacingOrder ? t("placingOrder") : t("confirmOrder", { defaultValue: "Confirm Order" })}</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={showServiceAreaWarning} transparent animationType="fade" onRequestClose={() => setShowServiceAreaWarning(false)}>
        <View style={styles.confirmationOverlay}>
          <View style={styles.confirmationCard}>
            <Text style={styles.confirmationTitle}>{t("addressOutsideServiceArea")}</Text>
            <Text style={styles.confirmationAddress}>{t("outsideServiceAreaWarning", { dist: distanceFromFactory?.toFixed(1), limit: SERVICE_RADIUS_KM })}</Text>
            <View style={styles.confirmationActions}>
              <TouchableOpacity style={styles.confirmationCancel} onPress={() => setShowServiceAreaWarning(false)}><Text style={styles.confirmationCancelText}>{t("cancel")}</Text></TouchableOpacity>
              <TouchableOpacity style={styles.confirmationSubmit} onPress={() => { setShowServiceAreaWarning(false); void prepareOrderConfirmation(); }}><Text style={styles.confirmationSubmitText}>{t("proceed")}</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={showPriceChangeWarning} transparent animationType="fade" onRequestClose={() => { setShowPriceChangeWarning(false); setPendingOrderData(null); }}>
        <View style={styles.confirmationOverlay}>
          <View style={styles.confirmationCard}>
            <Text style={styles.confirmationTitle}>{t("cartUpdated")}</Text>
            <Text style={styles.confirmationAddress}>{t("cartPriceChangedWarning")}</Text>
            <View style={styles.confirmationActions}>
              <TouchableOpacity style={styles.confirmationCancel} onPress={() => { setShowPriceChangeWarning(false); setPendingOrderData(null); }}><Text style={styles.confirmationCancelText}>{t("cancel")}</Text></TouchableOpacity>
              <TouchableOpacity style={styles.confirmationSubmit} onPress={() => { setShowPriceChangeWarning(false); setShowOrderConfirmation(true); }}><Text style={styles.confirmationSubmitText}>{t("continue")}</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={checkoutNotice !== null} transparent animationType="fade" onRequestClose={() => setCheckoutNotice(null)}>
        <View style={styles.confirmationOverlay}>
          <View style={styles.confirmationCard}>
            <Text style={styles.confirmationTitle}>{checkoutNotice?.title}</Text>
            <Text style={styles.confirmationAddress}>{checkoutNotice?.message}</Text>
            <View style={styles.confirmationActions}>
              <TouchableOpacity style={styles.confirmationSubmit} onPress={() => setCheckoutNotice(null)}><Text style={styles.confirmationSubmitText}>{t("ok")}</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  confirmationOverlay: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.55)", justifyContent: "center", alignItems: "center", padding: 20 },
  confirmationCard: { width: "100%", maxWidth: 440, borderRadius: 14, backgroundColor: "#FFFFFF", padding: 22 },
  confirmationTitle: { color: "#102841", fontSize: 20, fontWeight: "700", marginBottom: 18 },
  confirmationItems: { marginBottom: 16, gap: 5 },
  confirmationItem: { color: "#334155", fontSize: 14 },
  confirmationLabel: { color: "#64748B", fontSize: 13, marginBottom: 5 },
  confirmationAddress: { color: "#102841", fontSize: 15, marginBottom: 18 },
  confirmationTotal: { color: "#102841", fontSize: 18, fontWeight: "700", marginBottom: 22 },
  confirmationActions: { flexDirection: "row", justifyContent: "flex-end", gap: 12 },
  confirmationCancel: { paddingHorizontal: 16, paddingVertical: 12 },
  confirmationCancelText: { color: "#334155", fontWeight: "600" },
  confirmationSubmit: { paddingHorizontal: 18, paddingVertical: 12, borderRadius: 8, backgroundColor: "#102841" },
  confirmationSubmitText: { color: "#FFFFFF", fontWeight: "700" },
  confirmationError: { color: "#B91C1C", fontSize: 13, marginBottom: 14 },
  container: {
    flex: 1,
    backgroundColor: COLORS.accent,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingBottom: 16,
    backgroundColor: COLORS.accent,
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 3,
    position: "relative",
  },
  backButton: {
    padding: 16,
    top: 16,
    position: "absolute",
    left: 20,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: COLORS.text,
    textAlign: "center",
  },
  placeholder: {
    width: 40,
    position: "absolute",
    right: 20,
  },
  content: {
    padding: 20,
    paddingBottom: 120,
  },
  emptyCart: {
    alignItems: "center",
    justifyContent: "center",
    padding: 40,
  },
  emptyCartText: {
    fontSize: 16,
    color: "#64748B",
    marginBottom: 16,
  },
  browseBtn: {
    backgroundColor: "#102841",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
  },
  browseBtnText: {
    color: "white",
    fontWeight: "bold",
  },
  mainItemContainer: {
    overflow: "hidden",
    marginVertical: 8,
    padding: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "#C6DCEB",
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  itemName: {
    fontSize: 16,
    fontWeight: "500",
    color: "#102841",
    flex: 1,
    marginRight: 12,
  },
  quantityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  counter: {
    flexDirection: "row",
    backgroundColor: "#102841",
    borderRadius: 8,
    alignItems: "center",
    paddingHorizontal: 4,
    paddingVertical: 4,
    gap: 8,
  },
  counterBtn: {
    color: "white",
    fontSize: 18,
    fontWeight: "600",
    paddingHorizontal: 8,
  },
  count: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
    minWidth: 20,
    textAlign: "center",
  },
  itemPrice: {
    fontSize: 16,
    fontWeight: "600",
    color: "#102841",
  },
  detailsCard: {
    overflow: "hidden",
    marginVertical: 12,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#D5EAF7",
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 20,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderStyle: "dashed",
    borderBottomColor: "#C6DCEB",
  },
  addressMapCard: {
    marginTop: -8,
    marginBottom: 18,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D5EAF7",
    backgroundColor: "#FFFFFF",
  },
  addressMapTitle: {
    marginBottom: 8,
    fontSize: 13,
    fontWeight: "600",
    color: "#102841",
  },
  addressMapFrame: {
    overflow: "hidden",
    borderRadius: 8,
  },
  addressMapUnavailable: {
    paddingVertical: 14,
    fontSize: 12,
    color: COLORS.textLight,
  },
  detailRowLast: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 0,
  },
  detailContent: {
    flex: 1,
    marginLeft: 12,
  },
  detailTitle: {
    fontSize: 15,
    fontWeight: "500",
    color: "#102841",
    marginBottom: 4,
  },
  detailSubtext: {
    fontSize: 13,
    color: "#64748B",
    marginBottom: 4,
  },
  detailLink: {
    fontSize: 12,
    color: "#102841",
    textDecorationLine: "underline",
  },
  footer: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#102841",
    paddingHorizontal: 20,
    paddingTop: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  paymentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  gpayLogo: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#FFFFFF",
    color: "#102841",
    fontSize: 12,
    fontWeight: "bold",
    textAlign: "center",
    lineHeight: 32,
  },
  paymentTextContainer: {
    flex: 1,
  },
  payVia: {
    fontSize: 10,
    color: "#94A3B8",
  },
  gpay: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  payButton: {
    backgroundColor: "#FFFFFF",
    paddingVertical: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#FFFFFF",
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  payButtonText: {
    color: "#102841",
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
  },
  payButtonDisabled: {
    opacity: 0.6,
    backgroundColor: COLORS.error,
  },
  eventToggle: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    gap: 8,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: COLORS.text,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  checkboxChecked: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  eventLabel: {
    fontSize: 13,
    color: COLORS.text,
    fontWeight: "500",
  },
  eventNameContainer: {
    marginTop: 8,
    width: "100%",
  },
  eventNameInput: {
    backgroundColor: "#F8FAFC",
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    color: COLORS.text,
  },
  distanceInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
    marginBottom: 4,
  },
  distanceText: {
    fontSize: 12,
    color: COLORS.success,
    fontWeight: "500",
  },
  distanceTextError: {
    color: COLORS.error,
  },
  toggleSwitch: {
    marginLeft: 12,
  },
  switch: {
    width: 50,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#E2E8F0",
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  switchActive: {
    backgroundColor: COLORS.primary,
  },
  switchThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  switchThumbActive: {
    transform: [{ translateX: 22 }],
  },
  frequencyOptions: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
  },
  frequencyLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.text,
    marginBottom: 8,
  },
  frequencyButtons: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
  },
  frequencyButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  frequencyButtonSelected: {
    backgroundColor: "#E0F2FE",
    borderColor: COLORS.primary,
  },
  frequencyButtonText: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.text,
  },
  frequencyButtonTextSelected: {
    color: COLORS.primary,
    fontWeight: "600",
  },
});
