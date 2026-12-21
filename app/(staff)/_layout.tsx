import { Feather } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLORS } from "../../src/utils/constants";
import { useTranslation } from "react-i18next";

export default function StaffLayout() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.textLight,
        tabBarStyle: {
          minHeight: 72 + insets.bottom,
          paddingBottom: 12 + insets.bottom,
          paddingTop: 8,
          backgroundColor: COLORS.secondary,
          borderTopColor: "#E2E8F0",
          borderTopWidth: 1,
        },
        tabBarLabelStyle: {
          fontWeight: "800",
          fontSize: 11,
          lineHeight: 14,
          textAlign: "center",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "New Orders",
          tabBarLabel: t("new"),
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Feather name="inbox" color={String(color)} size={size ?? 20} />
          ),
        }}
      />
      <Tabs.Screen
        name="ongoing"
        options={{
          title: "Ongoing",
          tabBarLabel: t("ongoing"),
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Feather name="truck" color={String(color)} size={size ?? 20} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarLabel: t("profile"),
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Feather name="user" color={String(color)} size={size ?? 20} />
          ),
        }}
      />
      <Tabs.Screen
        name="order-details/[id]"
        options={{
          href: null,
          tabBarStyle: { display: "none" },
          headerShown: false,
        }}
      />
    </Tabs>
  );
}
