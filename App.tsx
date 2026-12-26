import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as LocalAuthentication from 'expo-local-authentication';
import * as ExpoLinking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons as ExpoIonicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WebView } from 'react-native-webview';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { supabase } from './lib/supabase';
import { createServerReportedError, formatErrorForUser, type ClientErrorReport } from './lib/errorReporting';
import { PRIVACY_POLICY_LAST_UPDATED, PRIVACY_POLICY_SECTIONS } from './legal/privacy';
import { TERMS_LAST_UPDATED, TERMS_SECTIONS } from './legal/terms';
import {
  getLoginErrorMessage,
  INVALID_EMAIL_ADDRESS_MESSAGE,
  INVALID_NIGERIAN_PHONE_MESSAGE,
  isValidNigerianMobileNumber,
  isValidEmailAddress,
  normalizeNigerianMobileNumber,
} from './supabase/functions/_shared/auth-validation';
import { decodeAndValidateImage } from './supabase/functions/_shared/image-validation';
import { createContext, useContext, type ComponentProps, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable as NativePressable,
  type PressableProps,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, SafeAreaProvider } from 'react-native-safe-area-context';

WebBrowser.maybeCompleteAuthSession();
const SUPPORT_EMAIL = 'support@getbuy.com.ng';
const SUPPORT_PHONE = '09031100058';
const SUPPORT_ADDRESS = 'Cheif palace Abuja';
const THEME_PREFERENCE_STORAGE_KEY = 'getbuy-theme-preference';
const PAYMENT_SIMULATOR_AVAILABLE = __DEV__;
const EMAIL_OTP_MAX_LENGTH = 6;
const EMAIL_OTP_EXPIRY_MINUTES = 10;
const isValidEmailOtp = (token: string) => /^\d{6}$/.test(token);
const WEB_PUSH_PUBLIC_KEY = typeof Constants.expoConfig?.extra?.webPushVapidPublicKey === 'string'
  ? Constants.expoConfig.extra.webPushVapidPublicKey
  : undefined;
const SUPABASE_FUNCTION_ORIGIN = process.env.EXPO_PUBLIC_SUPABASE_URL
  ? new URL(process.env.EXPO_PUBLIC_SUPABASE_URL).origin
  : '';
type ThemePreference = 'system' | 'light' | 'dark';
type AppThemeContextValue = {
  styles: ReturnType<typeof createAppStyles>;
  isDark: boolean;
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => Promise<void>;
};
const AppThemeContext = createContext<AppThemeContextValue | null>(null);
let styles: ReturnType<typeof createAppStyles>;

const darkTextColors: Record<string, string> = {
  '#143A73': '#E2ECFA',
  '#0F3D6E': '#DBEAFE',
  '#1D4E89': '#C9DFFF',
  '#1B2B40': '#E5EAF0',
  '#173F71': '#DBEAFE',
  '#466A8B': '#B6C5D8',
  '#536A86': '#AAB8C8',
  '#6B7F99': '#9CACBF',
  '#7D91A8': '#91A3B8',
  '#71839A': '#91A3B8',
  '#667C96': '#AAB8C8',
  '#8193A8': '#AAB8C8',
  '#276533': '#91D3A0',
  '#368544': '#91D3A0',
  '#0F6B46': '#73D4AA',
  '#9F3030': '#F2A0A0',
  '#A63131': '#F2A0A0',
  '#B14C4C': '#F2A0A0',
  '#B42318': '#FF9C91',
};

function mapDarkThemeColor(color: string, property: string) {
  const normalized = color.toUpperCase();
  if (property === 'color') {
    if (darkTextColors[normalized]) return darkTextColors[normalized];
    if (normalized === '#FFF' || normalized === '#FFFFFF') return color;
  }
  const hex = normalized.length === 4
    ? `#${normalized.slice(1).split('').map((digit) => digit + digit).join('')}`
    : normalized;
  if (!/^#[A-F0-9]{6}$/.test(hex)) return color;
  const red = parseInt(hex.slice(1, 3), 16) / 255;
  const green = parseInt(hex.slice(3, 5), 16) / 255;
  const blue = parseInt(hex.slice(5, 7), 16) / 255;
  const luminance = (0.2126 * red) + (0.7152 * green) + (0.0722 * blue);
  if (property === 'backgroundColor') {
    if (luminance > 0.86) return '#172235';
    if (luminance > 0.63) return '#24364D';
  }
  if (property.startsWith('border') && luminance > 0.62) return '#3A4B61';
  if (property === 'color' && luminance < 0.28) {
    const maximum = Math.max(red, green, blue);
    const saturation = maximum === 0 ? 0 : (maximum - Math.min(red, green, blue)) / maximum;
    if (saturation < 0.25) return '#D5DFEC';
    if (red > green * 1.4 && red > blue * 1.4) return '#FF9C91';
    if (green > red * 1.2 && green > blue * 1.2) return '#91D3A0';
    if (blue > red * 1.2 && blue > green * 1.2) return '#A9CFFF';
    if (red > blue * 1.4 && green > blue * 1.3) return '#FFD16A';
    return '#D5DFEC';
  }
  return color;
}

function createAppStyles(isDark: boolean) {
  if (!isDark) return lightStyleDefinitions;
  const darkDefinitions = Object.fromEntries(
    Object.entries(lightStyleDefinitions).map(([styleName, style]) => [
      styleName,
      Object.fromEntries(Object.entries(style).map(([property, value]) => [
        property,
        typeof value === 'string' && /^(color|backgroundColor|border.*Color|shadowColor)$/.test(property)
          ? mapDarkThemeColor(value, property)
          : value,
      ])),
    ]),
  ) as typeof lightStyleDefinitions;
  return StyleSheet.create(darkDefinitions);
}

function useAppTheme() {
  const theme = useContext(AppThemeContext);
  if (!theme) throw new Error('GetBuy theme context is unavailable.');
  return theme;
}

function Ionicons(props: ComponentProps<typeof ExpoIonicons>) {
  const { isDark } = useAppTheme();
  return (
    <ExpoIonicons
      {...props}
      color={isDark && typeof props.color === 'string' ? mapDarkThemeColor(props.color, 'color') : props.color}
    />
  );
}

function getMonnifyReturnUrl() {
  if (Platform.OS === 'web') return 'browser';
  const returnUrl = new URL(ExpoLinking.createURL('monnify-return'));
  if (returnUrl.protocol === 'getbuy:' && returnUrl.hostname === 'monnify-return' && !returnUrl.pathname) {
    returnUrl.pathname = '/';
  }
  return returnUrl.toString();
}
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

type Role = 'buyer' | 'seller' | 'delivery' | 'admin';
type SupportChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_type: 'customer' | 'staff' | 'bot';
  body: string;
  created_at: string;
};
type PublicProductReview = {
  rating: number;
  review: string;
  created_at: string;
  buyer_label: string;
};
type PublicProductRatingSummary = {
  product_id: string;
  average_rating: number | string;
  review_count: number;
};
type Order = {
  id: string;
  dbId: string;
  assignedDeliveryId: string | null;
  status: string;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  paymentSimulated: boolean;
  deliveryProofUrl?: string;
  buyerConfirmedAt: string | null;
  deliveryAddress: string;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  deliveryDate: string;
  deliverySlot: string;
  promoCode: string | null;
  promoDiscount: number;
  deliveryFulfillments: OrderDeliveryFulfillment[];
  createdAt: string;
  items: Product[];
  reviews: StoreReview[];
  riderReview: RiderReview | null;
  productReviews: ProductReview[];
  issues: OrderIssue[];
};
type ProductReview = {
  orderItemId: string;
  rating: number;
  review: string;
};
type StoreReview = {
  storeId: string;
  rating: number;
  review: string;
};
type RiderReview = {
  rating: number;
  review: string;
};
type PublicStoreReview = {
  rating: number;
  review: string;
  created_at: string;
  buyer_label: string;
};
type PublicStoreRatingSummary = {
  store_id: string;
  average_rating: number | string;
  review_count: number;
};
type ChatMessage = {
  id: string;
  thread_id: string;
  sender_id: string;
  message: string;
  created_at: string;
};

type MarketplaceAlert = {
  id: string;
  product_id: string | null;
  alert_type: 'back_in_stock' | 'low_stock' | 'price_changed';
  message: string;
  read_at: string | null;
  created_at: string;
};
type OrderIssue = {
  id: string;
  issueType: string;
  description: string;
  status: string;
  adminNote: string;
  createdAt: string;
};
type SellerOrderItem = {
  id: string;
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  unit: string;
  variantId: string | null;
  blendingRequested: boolean;
  blendingFee: number;
  blendingNote: string;
  substitutionStatus?: string;
};
type SellerOrder = {
  dbId: string;
  id: string;
  items: string[];
  orderItems: SellerOrderItem[];
  status: string;
  deliveryAddress: string;
  deliveryDate: string;
  deliverySlot: string;
  promoCode: string | null;
  promoDiscount: number;
  total: number;
  assignedDeliveryId: string | null;
};

type DeliveryOrder = {
  id: string;
  orderId: string;
  fulfillmentId: string | null;
  primaryRiderId: string | null;
  status: string;
  deliveryAddress: string;
  deliveryDate: string;
  deliverySlot: string;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  paymentSimulated: boolean;
  assignedToCurrent: boolean;
  buyerName: string;
  buyerDirections: string;
  pickupDetails: string;
  itemsSummary: string;
  marketArea: string;
  deliveryFee: number;
  updatedAt: string;
};
type OrderDeliveryFulfillment = {
  orderId: string;
  id: string;
  marketArea: string;
  pickupDetails: string;
  riderId: string | null;
  riderName: string;
  recommendedFee: number;
  offeredFee: number | null;
  status: string;
};
type DeliveryProofDraft = {
  uri: string;
  base64: string;
  mimeType: string;
};
type RiderRemittance = {
  order_id: string;
  expected_amount: number;
  status: string;
  transfer_reference: string;
};
type CollectionAccount = { bank_name: string; account_name: string; account_number: string };
type PayoutHistoryItem = {
  order_id: string;
  payout_type: string;
  amount: number;
  status: string;
  transfer_reference: string;
  paid_at: string | null;
  remittance_status: string;
};
type PayoutBank = {
  code: string;
  name: string;
};
type SellerPayoutSummary = {
  awaiting_reconciliation: number;
  ready_for_payout: number;
  paid_to_date: number;
};
type SellerMonnifySettlement = {
  split_id: string;
  order_id: string;
  store_name: string;
  amount: number;
  payment_reference: string | null;
  buyer_paid_at: string | null;
  split_status: string;
  settlement_status: string;
  settlement_reference: string | null;
  settlement_confirmed_at: string | null;
};
type RiderPayoutSummary = {
  earned_today: number;
  awaiting_reconciliation: number;
  ready_for_payout: number;
  paid_to_date: number;
  transfer_processing: number;
};
type RiderLocation = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  updatedAt: string;
};
type AddressCoordinates = {
  latitude: number;
  longitude: number;
};
type AddressSuggestion = {
  placeId: string;
  displayName: string;
  area: string;
  primaryText: string;
};
type DeliveryDashboardRow = {
  id: string;
  order_id?: string;
  fulfillment_id?: string;
  status: string;
  delivery_address: string;
  total: number | string;
  assigned_delivery_id: string | null;
  buyer_name: string | null;
  buyer_directions: string | null;
  pickup_details: string | null;
  items_summary: string | null;
  market_area?: string | null;
  delivery_fee?: number | string | null;
  fulfillment_status?: string | null;
  primary_rider_id?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  payment_simulated?: boolean | null;
  delivery_date?: string | null;
  delivery_slot?: string | null;
  updated_at: string;
};
type DeliveryPaymentRow = {
  id: string;
  payment_method: string;
  payment_status: string;
  payment_simulated: boolean;
};
type SellerDashboardOrderRow = {
  order_id: string;
  status: string;
  delivery_address: string;
  total: number | string;
  assigned_delivery_id: string | null;
  items_summary: string | null;
};
type Screen =
  | 'welcome'
  | 'roleChoice'
  | 'auth'
  | 'create'
  | 'emailVerified'
  | 'signin'
  | 'verifySignup'
  | 'ninVerification'
  | 'forgotPassword'
  | 'verifyRecovery'
  | 'newPassword'
  | 'location'
  | 'sellerSetup'
  | 'complete'
  | 'dashboard'
  | 'cart'
  | 'orders'
  | 'sellerDashboard'
  | 'deliverySetup'
  | 'deliveryDashboard'
  | 'adminSetup'
  | 'adminDashboard'
  | 'profile'
  | 'saved'
  | 'productDetail'
  | 'storefront'
  | 'orderChat'
  | 'supportChat'
  | 'checkout'
  | 'orderSuccess'
  | 'tracking'
  | 'notifications'
  | 'support'
  | 'terms'
  | 'privacy'
  | 'ninVerificationSuccess'
  | 'bulkProducts'
  | 'addProduct';
type AppNavigationState = {
  screen: Screen;
  role: Role | null;
  isGuestBrowsing: boolean;
  cartCount: number;
  navigate: (screen: Screen) => void;
};
type NavigationTab = {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  destination: Screen;
  active: boolean;
};

let appNavigationState: AppNavigationState | null = null;
const appNavigationListeners = new Set<() => void>();

function subscribeToAppNavigation(listener: () => void) {
  appNavigationListeners.add(listener);
  return () => appNavigationListeners.delete(listener);
}

function publishAppNavigation(state: AppNavigationState) {
  appNavigationState = state;
  appNavigationListeners.forEach((listener) => listener());
}

function getAppNavigationSnapshot() {
  return appNavigationState;
}

function getNavigationTabs(navigation: AppNavigationState): NavigationTab[] {
  const { screen, role, isGuestBrowsing } = navigation;
  if (role === 'seller') {
    return [
      { label: 'Overview', icon: 'grid-outline', destination: 'sellerDashboard', active: screen === 'sellerDashboard' },
      { label: 'Listings', icon: 'pricetag-outline', destination: 'addProduct', active: screen === 'addProduct' || screen === 'bulkProducts' },
      { label: 'Profile', icon: 'person-outline', destination: 'profile', active: screen === 'profile' },
    ];
  }
  if (role === 'delivery') {
    return [
      { label: 'Jobs', icon: 'bicycle-outline', destination: 'deliveryDashboard', active: screen === 'deliveryDashboard' || screen === 'orders' || screen === 'tracking' },
      { label: 'Profile', icon: 'person-outline', destination: 'profile', active: screen === 'profile' },
    ];
  }
  return [
    { label: 'Home', icon: 'home-outline', destination: 'dashboard', active: ['dashboard', 'saved', 'productDetail', 'storefront', 'notifications', 'support', 'supportChat', 'terms'].includes(screen) },
    { label: isGuestBrowsing ? 'Sign in' : 'Orders', icon: isGuestBrowsing ? 'log-in-outline' : 'receipt-outline', destination: isGuestBrowsing ? 'signin' : 'orders', active: screen === 'orders' || screen === 'tracking' || screen === 'orderChat' },
    { label: 'Cart', icon: 'cart-outline', destination: 'cart', active: screen === 'cart' || screen === 'checkout' },
    { label: isGuestBrowsing ? 'Sign up' : 'Profile', icon: 'person-outline', destination: isGuestBrowsing ? 'create' : 'profile', active: screen === 'profile' },
  ];
}

const screensWithoutNavigation: Screen[] = [
  'welcome',
  'roleChoice',
  'auth',
  'create',
  'signin',
  'verifySignup',
  'ninVerification',
  'forgotPassword',
  'verifyRecovery',
  'newPassword',
  'location',
  'sellerSetup',
  'deliverySetup',
  'complete',
  'orderSuccess',
  'adminSetup',
  'adminDashboard',
];
type Product = {
  id?: string;
  storeId?: string;
  storeArea?: string;
  orderItemId?: string;
  name: string;
  store: string;
  price: string;
  category: string;
  imageUrl?: string;
  quantity?: string;
  unit?: string;
  variants?: ProductVariant[];
  orderVariantId?: string;
  orderVariantLabel?: string;
  orderCustomQuantity?: boolean;
  description?: string;
  isAvailable?: boolean;
  storeVerified?: boolean;
  storeCategory?: string;
  blendingAvailable?: boolean;
  blendingFee?: number;
  blendingRequested?: boolean;
  blendingFeeApplied?: number;
  blendingNote?: string;
  priceUpdatedAt?: string;
  substitutionOffer?: {
    status: string;
    product: Product;
    quantity: number;
    unitPrice: number;
    priceDifference: number;
    paymentId: string | null;
    paymentStatus: string | null;
  };
};
type ProductVariant = {
  id: string;
  name: string;
  unit: string;
  price: number;
  stock: number;
};
type ProductVariantDraft = {
  id: string;
  name: string;
  unit: string;
  price: string;
  stock: string;
};
type CartLine = {
  key: string;
  product: Product;
  quantity: number;
  variant?: ProductVariant;
  customQuantity: boolean;
  blendingRequested: boolean;
  blendingNote: string;
};
type BulkProductDraft = {
  id: string;
  imageUri: string;
  imageBase64: string;
  imageMimeType: string;
  name: string;
  category: string;
  price: string;
  quantity: string;
  unit: string;
};
const PRODUCT_CATEGORIES = [
  'Vegetables',
  'Fruits',
  'Tubers & Roots',
  'Rice & Grains',
  'Beans & Legumes',
  'Swallow Flours',
  'Noodles & Pasta',
  'Cooking Oils',
  'Herbs & Spices',
  'Beef & Goat',
  'Poultry & Eggs',
  'Seafood',
  'Bread & Bakery',
  'Dairy & Alternatives',
  'Seasonings & Spices',
  'Cereals & Oats',
  'Drinks',
  'Laundry & Dishes',
  'Household Surface Care',
  'Hygiene & Toiletries',
  'Hair & Skin Care',
  'Baby Care',
  'Baby Food',
  'Rice Dishes',
  'Soups & Swallows',
  'Protein Add-ons',
  'Snacks & Pastries',
  'Grills & Platters',
  'Salads',
  'Platters & Combos',
  'Other Produce',
  'Pantry',
  'Produce',
  'Packaged Goods',
  'Kitchen Utensils',
] as const;
const PACKAGED_PRODUCT_CATEGORIES = [
  'Rice & Grains',
  'Beans & Legumes',
  'Swallow Flours',
  'Noodles & Pasta',
  'Cooking Oils',
  'Seasonings & Spices',
  'Herbs & Spices',
  'Cereals & Oats',
  'Drinks',
  'Baby Food',
  'Pantry',
] as const;
const MARKETPLACE_CATEGORY_GROUPS = [
  {
    label: 'Shop by type',
    categories: ['All', 'Food', 'Kitchen Utensils', 'Restaurants'],
  },
  {
    label: 'Fresh Grocery Categories',
    categories: [
      'Vegetables',
      'Fruits',
      'Tubers & Roots',
      'Beef & Goat',
      'Poultry & Eggs',
      'Seafood',
      'Bread & Bakery',
      'Dairy & Alternatives',
      'Other Produce',
      'Produce',
    ],
  },
  {
    label: 'Household, Personal Care & Baby',
    categories: [
      'Laundry & Dishes',
      'Household Surface Care',
      'Hygiene & Toiletries',
      'Hair & Skin Care',
      'Baby Care',
      'Baby Food',
    ],
  },
  {
    label: 'Restaurant Delivery Categories',
    categories: [
      'Rice Dishes',
      'Soups & Swallows',
      'Protein Add-ons',
      'Snacks & Pastries',
      'Grills & Platters',
      'Salads',
      'Platters & Combos',
    ],
  },
] as const;
const MARKETPLACE_PAGE_SIZE = 24;
const FOOD_CATEGORIES = new Set([
  'vegetables',
  'fruits',
  'tubers & roots',
  'rice & grains',
  'beans & legumes',
  'swallow flours',
  'noodles & pasta',
  'cooking oils',
  'herbs & spices',
  'beef & goat',
  'poultry & eggs',
  'seafood',
  'bread & bakery',
  'dairy & alternatives',
  'seasonings & spices',
  'cereals & oats',
  'drinks',
  'baby food',
  'rice dishes',
  'soups & swallows',
  'protein add-ons',
  'snacks & pastries',
  'grills & platters',
  'salads',
  'platters & combos',
  'other produce',
  'pantry',
  'produce',
  'packaged goods',
]);
const PACKAGED_GOOD_CATEGORIES = new Set([
  'rice & grains',
  'beans & legumes',
  'swallow flours',
  'noodles & pasta',
  'cooking oils',
  'herbs & spices',
  'seasonings & spices',
  'cereals & oats',
  'drinks',
  'dairy & alternatives',
  'baby food',
  'pantry',
  'packaged goods',
]);
const matchesMarketplaceCategory = (product: Product, selectedCategory: string) => {
  const productCategory = product.category.trim().toLowerCase();
  const storeCategory = product.storeCategory?.trim().toLowerCase() || '';
  if (selectedCategory === 'All') return true;
  if (selectedCategory === 'Food') return FOOD_CATEGORIES.has(productCategory);
  if (selectedCategory === 'Packaged Goods') return PACKAGED_GOOD_CATEGORIES.has(productCategory);
  if (selectedCategory === 'Restaurants') {
    return /restaurant|cafe|eatery|food vendor/.test(`${storeCategory} ${productCategory}`);
  }
  if (selectedCategory === 'Kitchen Utensils') {
    return /kitchen|utensil|cookware|kitchenware/.test(productCategory);
  }
  return productCategory === selectedCategory.toLowerCase();
};
const normalizeMarketArea = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();
const matchesLocalMarket = (product: Product, buyerArea: string, buyerLocation: string) => {
  const storeArea = normalizeMarketArea(product.storeArea || '');
  if (!storeArea) return false;
  const preferredAreas = buyerArea.split(/[,;·]/).map(normalizeMarketArea).filter(Boolean);
  if (preferredAreas.length) return preferredAreas.some((part) => ` ${storeArea} `.includes(` ${part} `));

  const locationParts = buyerLocation.split(/[,;·]/).map(normalizeMarketArea).filter(Boolean);
  return locationParts.some((part) => ` ${storeArea} `.includes(` ${part} `));
};
const PRODUCT_UNITS = ['kg', 'basket', 'bunch', 'bundle', 'item', 'tuber', 'crate', 'bag', 'sack', 'loaf', 'pack', 'bottle', 'carton', 'tray', 'portion'] as const;
const PRODUCT_PRICE_REVIEW_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const isProductPriceStale = (priceUpdatedAt?: string) => {
  if (!priceUpdatedAt) return false;
  const updatedAt = new Date(priceUpdatedAt).getTime();
  return Number.isFinite(updatedAt) && Date.now() - updatedAt >= PRODUCT_PRICE_REVIEW_AGE_MS;
};
type ProductWithStoreRow = {
  id: string;
  store_id: string;
  name: string;
  price: number;
  unit: string;
  category: string;
  image_url: string | null;
  description: string | null;
  stock_quantity: number;
  is_available: boolean;
  variant_options?: ProductVariant[] | null;
  blending_available?: boolean;
  blending_fee?: number | string;
  price_updated_at?: string;
  stores: Array<{ name: string; category: string }> | { name: string; category: string } | null;
};
type MarketplaceProductRow = {
  id: string;
  store_id: string;
  name: string;
  price: number;
  unit: string;
  category: string;
  image_url: string | null;
  description: string | null;
  stock_quantity: number;
  variant_options: ProductVariant[] | null;
  store_name: string;
  store_category: string;
  store_market_area: string;
  store_verified: boolean;
  created_at: string;
  blending_available?: boolean;
  blending_fee?: number | string;
};
type AdminIssue = {
  id: string;
  order_id: string;
  buyer_id: string;
  issue_type: string;
  description: string;
  status: string;
  admin_note: string;
  created_at: string;
};
type StoreVerificationRequest = {
  store_id: string;
  store_name: string;
  category: string;
  market_area: string;
  pickup_details: string;
  description: string;
  owner_name: string;
  owner_email: string;
  requested_at: string;
  storefront_photo_path: string | null;
  seller_id_path: string | null;
  storefront_photo_url?: string;
  seller_id_url?: string;
};
type RiderVerificationRequest = {
  verification_id: string;
  rider_id: string;
  rider_name: string;
  rider_email: string;
  plate_number: string;
  plate_photo_path: string | null;
  roadworthiness_photo_path: string | null;
  driver_license_photo_path: string | null;
  requested_at: string;
  plate_photo_url?: string;
  roadworthiness_photo_url?: string;
  driver_license_photo_url?: string;
};
type VerificationPhotoKey = 'storefront' | 'sellerId' | 'plate' | 'roadworthiness' | 'driverLicense';
type VerificationPhoto = { uri: string; base64: string; mimeType: string };
type AdminOrderRow = {
  id: string;
  status: string;
  total: number;
  payment_method: string;
  delivery_address: string;
  created_at: string;
  assigned_delivery_id: string | null;
  buyer_name: string;
  rider_name: string;
  item_count: number;
};
type AdminStoreRow = {
  id: string;
  name: string;
  category: string;
  market_area: string;
  owner_id: string;
  owner_name: string;
  product_count: number;
  verification_status: string;
  created_at: string;
};
type AdminProductRow = {
  id: string;
  name: string;
  category: string;
  price: number;
  unit: string;
  stock_quantity: number;
  is_available: boolean;
  created_at: string;
  store_name: string;
  store_id: string;
};
type AdminUserRow = {
  id: string;
  full_name: string;
  role: Role;
  area: string;
  created_at: string;
};
type AdminRiderRow = {
  id: string;
  full_name: string;
  vehicle_type: string;
  is_available: boolean;
  created_at: string;
  verification_status: string;
  plate_number: string | null;
};
type AdminDashboardSnapshot = {
  metrics: {
    buyers: number;
    stores: number;
    pending_verification: number;
    live_orders: number;
    available_riders: number;
    pending_rider_verification: number;
  };
  orders: AdminOrderRow[];
  stores: AdminStoreRow[];
  products: AdminProductRow[];
  users: AdminUserRow[];
  delivery_partners: AdminRiderRow[];
};
type AppNotification = {
  id: string;
  user_id: string;
  order_id: string | null;
  event_type: string;
  event_key: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
};
type InventoryAnalytics = {
  product_id: string;
  units_sold_30d: number;
  sales_30d: number;
  last_sold_at: string | null;
};
type RiderHistoryItem = {
  order_id: string;
  status: string;
  delivered_at: string | null;
  delivery_date: string;
  delivery_slot: string;
  total: number;
  payment_method: string;
  remittance_status: string;
  rider_payout: number;
  buyer_confirmed_at: string | null;
};
type CancellationRequest = {
  id: string;
  order_id: string;
  buyer_id: string;
  reason: string;
  status: string;
  admin_note: string;
  created_at: string;
};
type RefundRequest = {
  id: string;
  order_id: string;
  buyer_id: string;
  amount: number;
  status: string;
  provider_reference: string | null;
  admin_note: string;
  created_at: string;
};

function CartProductImage({ imageUrl }: { imageUrl?: string }) {
  const [hasImageError, setHasImageError] = useState(false);

  useEffect(() => {
    setHasImageError(false);
  }, [imageUrl]);

  return (
    <View style={styles.cartProductImageFrame}>
      {imageUrl && !hasImageError ? (
        <Image
          accessibilityLabel="Product photo"
          onError={() => setHasImageError(true)}
          resizeMode="cover"
          source={{ uri: imageUrl }}
          style={styles.cartProductImage}
        />
      ) : (
        <Ionicons color="#5C7FA9" name="image-outline" size={25} />
      )}
    </View>
  );
}

function StoreVerifiedMark() {
  return (
    <View style={styles.storeVerifiedMark}>
      <Ionicons color="#0F6B46" name="checkmark-circle" size={14} />
      <Text style={styles.storeVerifiedText}>Verified</Text>
    </View>
  );
}

function AdminStatusPill({ label }: { label: string }) {
  const normalizedLabel = label.toLowerCase();
  const isPositive = ['verified', 'completed', 'available', 'listed', 'ready'].includes(normalizedLabel);
  const isPending = ['pending', 'pending review', 'preparing', 'accepted'].includes(normalizedLabel);
  return (
    <View style={[styles.adminStatusPill, isPositive ? styles.adminStatusPositive : isPending ? styles.adminStatusPending : styles.adminStatusNeutral]}>
      <Text style={[styles.adminStatusText, isPositive ? styles.adminStatusPositiveText : isPending ? styles.adminStatusPendingText : styles.adminStatusNeutralText]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function VerificationPhotoPicker({
  label,
  photo,
  onPress,
}: {
  label: string;
  photo?: VerificationPhoto;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.verificationPhotoPicker}>
      {photo ? (
        <Image accessibilityLabel={label} source={{ uri: photo.uri }} style={styles.verificationPhotoPreview} />
      ) : (
        <View style={styles.verificationPhotoPlaceholder}>
          <Ionicons color="#1D4E89" name="camera-outline" size={23} />
        </View>
      )}
      <View style={styles.verificationPhotoCopy}>
        <Text style={styles.verificationPhotoLabel}>{label}</Text>
        <Text style={styles.verificationPhotoAction}>{photo ? 'Photo added · tap to change' : 'Add photo'}</Text>
      </View>
      <Ionicons color="#536A86" name={photo ? 'checkmark-circle' : 'add-circle-outline'} size={21} />
    </Pressable>
  );
}

function CategoryDropdown({
  value,
  onChange,
}: {
  value: string;
  onChange: (category: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <View style={styles.categoryDropdown}>
      <Text style={styles.fieldLabel}>Product category</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: isOpen }}
        onPress={() => setIsOpen((open) => !open)}
        style={styles.categoryDropdownTrigger}
      >
        <Text style={styles.categoryDropdownValue}>{value || 'Select a category'}</Text>
        <Ionicons color="#143A73" name={isOpen ? 'chevron-up' : 'chevron-down'} size={20} />
      </Pressable>
      {isOpen ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          style={styles.categoryDropdownOptions}
        >
          {PRODUCT_CATEGORIES.map((category) => (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: value === category }}
              key={category}
              onPress={() => {
                onChange(category);
                setIsOpen(false);
              }}
              style={[styles.categoryDropdownOption, value === category && styles.categoryDropdownOptionSelected]}
            >
              <Text style={[styles.categoryDropdownOptionText, value === category && styles.categoryDropdownOptionTextSelected]}>
                {category}
              </Text>
              {value === category ? <Ionicons color="#286446" name="checkmark" size={18} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

function RiderMap({
  location,
  destination,
}: {
  location: RiderLocation;
  destination: AddressCoordinates | null;
}) {
  const webViewRef = useRef<WebView<{}>>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(false);
  const initialDestination = destination
    ? `L.marker([${destination.latitude},${destination.longitude}]).addTo(map).bindPopup('Delivery address')`
    : 'null';
  const initialHtml = useRef(`<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
  <style>html,body,#map{height:100%;margin:0} .leaflet-control-attribution{font-size:10px}</style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    const map = L.map('map').setView([${location.latitude},${location.longitude}], 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    const riderMarker = L.marker([${location.latitude},${location.longitude}]).addTo(map);
    riderMarker.bindPopup('Delivery rider');
    let destinationMarker = ${initialDestination};
    if (destinationMarker) {
      map.fitBounds(L.latLngBounds([riderMarker.getLatLng(), destinationMarker.getLatLng()]), { padding: [28, 28] });
    }
    window.updateMapLocations = function(latitude, longitude, destinationLatitude, destinationLongitude) {
      const riderPosition = [latitude, longitude];
      riderMarker.setLatLng(riderPosition);
      if (destinationLatitude !== null && destinationLongitude !== null) {
        const destinationPosition = [destinationLatitude, destinationLongitude];
        if (destinationMarker) {
          destinationMarker.setLatLng(destinationPosition);
        } else {
          destinationMarker = L.marker(destinationPosition).addTo(map).bindPopup('Delivery address');
        }
        map.fitBounds(L.latLngBounds([riderPosition, destinationPosition]), { padding: [28, 28] });
      } else {
        if (destinationMarker) {
          map.removeLayer(destinationMarker);
          destinationMarker = null;
        }
        map.setView(riderPosition, map.getZoom());
      }
    };
  </script>
</body>
</html>`).current;

  useEffect(() => {
    if (!mapLoaded) return;
    webViewRef.current?.injectJavaScript(
      `window.updateMapLocations(${location.latitude},${location.longitude},${destination?.latitude ?? 'null'},${destination?.longitude ?? 'null'}); true;`,
    );
  }, [destination?.latitude, destination?.longitude, location.latitude, location.longitude, mapLoaded]);

  if (mapError) {
    return (
      <View style={[styles.riderMap, styles.riderMapError]}>
        <Text style={styles.deliveryEmptyText}>The map could not be loaded. Check your internet connection and try again.</Text>
      </View>
    );
  }

  return (
    <WebView<{}> ref={webViewRef}
      originWhitelist={['*']}
      onLoadEnd={() => setMapLoaded(true)}
      onError={() => setMapError(true)}
      onHttpError={() => setMapError(true)}
      javaScriptEnabled
      source={{ html: initialHtml }}
      style={styles.riderMap}
    />
  );
}

function getErrorMessage(error: unknown, fallback: string) {
  return formatErrorForUser(error, fallback, 'marketplace', fallback, sendClientErrorReport);
}

async function sendClientErrorReport(report: ClientErrorReport) {
  const { error } = await supabase.functions.invoke('log-client-error', { body: report });
  if (error) throw error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function throwFunctionError(error: unknown): Promise<never> {
  if (isRecord(error) && error.context instanceof Response) {
    const body: unknown = await error.context.clone().json().catch(() => null);
    if (isRecord(body) && typeof body.error_id === 'string' && typeof body.error === 'string') {
      throw createServerReportedError(body.error_id, body.error);
    }
  }
  throw error;
}

async function uploadSecureImage(input: {
  base64: string;
  mimeType: string | null | undefined;
  purpose: 'profile-photo' | 'product-image' | 'verification-document' | 'delivery-proof';
  documentType?: 'storefront' | 'seller_id' | 'plate' | 'roadworthiness' | 'driver_license';
  orderId?: string;
}) {
  const image = decodeAndValidateImage(input.base64, input.mimeType);
  const buffer = new ArrayBuffer(image.bytes.byteLength);
  new Uint8Array(buffer).set(image.bytes);
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: image.mimeType }), `image.${image.extension}`);
  form.append('purpose', input.purpose);
  if (input.documentType) form.append('document_type', input.documentType);
  if (input.orderId) form.append('order_id', input.orderId);

  const { data, error } = await supabase.functions.invoke('secure-image-upload', { body: form });
  if (error) await throwFunctionError(error);
  if (!isRecord(data) || typeof data.path !== 'string') {
    throw new Error('The image upload service returned an invalid response.');
  }
  return {
    path: data.path,
    publicUrl: typeof data.public_url === 'string' ? data.public_url : undefined,
  };
}

function decodeBase64Url(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function getFunctionErrorMessage(error: unknown, fallback: string) {
  if (typeof error === 'object' && error !== null && 'context' in error) {
    const context = (error as { context?: unknown }).context;
    if (context && typeof context === 'object') {
      const responseLike = context as {
        clone?: () => unknown;
        text?: () => Promise<string>;
        status?: number;
      };
      const cloned = typeof responseLike.clone === 'function' ? responseLike.clone() : context;
      if (cloned && typeof cloned === 'object' && 'text' in cloned
        && typeof (cloned as { text?: unknown }).text === 'function') {
        const text = await (cloned as { text: () => Promise<string> }).text().catch(() => '');
        if (text.trim()) {
          try {
            const body: unknown = JSON.parse(text);
            if (isRecord(body) && typeof body.error_id === 'string' && typeof body.error === 'string') {
              return getErrorMessage(createServerReportedError(body.error_id, body.error), fallback);
            }
            if (typeof body === 'object' && body !== null) {
              for (const key of ['error', 'message'] as const) {
                const detail = (body as Record<string, unknown>)[key];
                if (typeof detail === 'string' && detail.trim()) return detail;
              }
            }
          } catch {
            return text.trim();
          }
          return text.trim();
        }
        if (typeof responseLike.status === 'number') {
          return `Edge Function request failed (HTTP ${responseLike.status}).`;
        }
      }
      if (isRecord(context)) {
        for (const key of ['error', 'message', 'body', 'data'] as const) {
          const detail = context[key];
          if (typeof detail === 'string' && detail.trim()) return detail;
          if (detail && typeof detail === 'object') {
            for (const nestedKey of ['error', 'message'] as const) {
              const nestedDetail = (detail as Record<string, unknown>)[nestedKey];
              if (typeof nestedDetail === 'string' && nestedDetail.trim()) return nestedDetail;
            }
          }
        }
      }
    }
  }
  if (error instanceof Error && error.message
    && error.message !== 'Edge Function returned a non-2xx status code') {
    return error.message;
  }
  return getErrorMessage(error, fallback);
}

async function getCurrentAuthenticatedUser() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session?.user) return null;
  const { data: authData, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  return authData.user;
}

function getDeliveryLocationError(error: unknown) {
  const errorCode = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';
  const message = error instanceof Error
    ? error.message
    : isRecord(error) && typeof error.message === 'string'
      ? error.message
      : '';
  const normalizedMessage = message.toLowerCase();

  let fallback = 'Unable to publish rider location. Check location permission and your connection.';
  if (
    errorCode === '42P01'
    || errorCode === 'PGRST205'
    || normalizedMessage.includes('delivery_order_locations')
      && (normalizedMessage.includes('schema cache') || normalizedMessage.includes('does not exist'))
  ) {
    fallback = 'Rider tracking is temporarily unavailable. Please contact support.';
  } else if (errorCode === '42501' || normalizedMessage.includes('row-level security')) {
    fallback = 'Unable to share rider location. Confirm this rider is assigned to the active order.';
  }
  return getErrorMessage(error, fallback);
}

function parsePriceAmount(price: string) {
  const amount = Number(price.replace(/,/g, '').match(/[0-9]+(?:\.[0-9]+)?/)?.[0] || 0);
  return Number.isFinite(amount) ? amount : 0;
}

function getRefundNextStep(refund: RefundRequest) {
  if (refund.status === 'pending_manual') {
    return 'GetBuy support needs to send the refund. You do not need to submit another request.';
  }
  if (refund.status === 'processing') {
    return 'GetBuy support is processing the refund. Check your original payment account for the transfer.';
  }
  if (refund.status === 'refunded') {
    return refund.provider_reference
      ? `GetBuy marked this refund complete. Transfer reference: ${refund.provider_reference}.`
      : 'GetBuy marked this refund complete. Check your original payment account.';
  }
  if (refund.status === 'rejected') {
    return 'GetBuy could not approve this refund. Contact support if you need help with the decision.';
  }
  return 'GetBuy support will update this refund here.';
}

function getAcceptedSubstitutionMessage(order: Order, item: Product) {
  const difference = Number(item.substitutionOffer?.priceDifference || 0);
  if (!difference) return `Replacement approved: ${item.name}`;
  const amount = formatCurrency(Math.abs(difference));
  if (order.paymentSimulated) {
    return `Test price adjustment of ${amount} applied; no money was moved.`;
  }
  if (order.paymentMethod !== 'monnify') {
    return `Replacement approved. Cash due at delivery changed by ${difference > 0 ? '+' : '−'}${amount}.`;
  }
  return difference > 0
    ? `Replacement approved. Additional payment of ${amount} is confirmed.`
    : `Replacement approved. GetBuy support completed your ${amount} refund.`;
}

function getProductUnitPrice(product: Product) {
  return parsePriceAmount(product.price);
}

function getCartLineUnitPrice(line: CartLine) {
  return (line.variant?.price ?? getProductUnitPrice(line.product))
    + (line.blendingRequested ? Number(line.product.blendingFee || 0) : 0);
}

function getCartSubtotal(lines: CartLine[]) {
  return lines.reduce((sum, line) => sum + getCartLineUnitPrice(line) * line.quantity, 0);
}

function getCartPickupCount(lines: CartLine[]) {
  return new Set(lines.map((line) =>
    line.product.storeArea?.trim().toLowerCase() || 'unspecified market',
  )).size;
}

function isKubwaDeliveryAddress(address: string) {
  return address.toLowerCase().includes('kubwa');
}

function getDeliveryFee(address: string) {
  return isKubwaDeliveryAddress(address) ? 1000 : 2000;
}

function getCartCount(lines: CartLine[]) {
  return lines.length;
}

function getDeliveryWindowLabel(slot: string) {
  if (slot === 'morning') return '8am–12pm';
  if (slot === 'afternoon') return '12pm–4pm';
  if (slot === 'evening') return '4pm–8pm';
  return slot;
}

function getLagosDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || '';
  const date = new Date(Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day')) + offsetDays, 12));
  return date.toISOString().slice(0, 10);
}

function getLagosHour() {
  return Number(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date()).find((item) => item.type === 'hour')?.value || '0');
}

function isDeliverySlotAvailable(slot: 'morning' | 'afternoon' | 'evening', date: string) {
  if (date !== getLagosDate()) return true;
  const hour = getLagosHour();
  if (slot === 'morning') return hour < 12;
  if (slot === 'afternoon') return hour < 16;
  return hour < 20;
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function mapMarketplaceProductRow(product: MarketplaceProductRow): Product {
  return {
    id: product.id,
    storeId: product.store_id,
    storeArea: product.store_market_area,
    name: product.name,
    store: product.store_name || 'Local seller',
    storeCategory: product.store_category,
    price: `${formatCurrency(Number(product.price))} / ${product.unit}`,
    category: product.category,
    imageUrl: product.image_url || undefined,
    description: product.description || undefined,
    quantity: String(product.stock_quantity),
    unit: product.unit,
    variants: product.variant_options || [],
    isAvailable: true,
    storeVerified: product.store_verified,
    blendingAvailable: product.blending_available || false,
    blendingFee: Number(product.blending_fee || 0),
  };
}

function AppContent() {
  const { preference, setPreference } = useAppTheme();
  const { width: windowWidth } = useWindowDimensions();
  const productCardWidth = windowWidth < 360 ? '100%' : windowWidth >= 1200 ? '23.5%' : windowWidth >= 760 ? '31.5%' : '48%';
  const isSupabaseConfigured = Boolean(
    process.env.EXPO_PUBLIC_SUPABASE_URL &&
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  );
  const [showSplash, setShowSplash] = useState(true);
  const [screen, setScreen] = useState<Screen>('welcome');
  const [role, setRole] = useState<Role | null>('buyer');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isGuestBrowsing, setIsGuestBrowsing] = useState(false);
  const [hasRegisteredAccount, setHasRegisteredAccount] = useState(false);
  const [termsReturnScreen, setTermsReturnScreen] = useState<Screen>('welcome');
  const [privacyReturnScreen, setPrivacyReturnScreen] = useState<Screen>('welcome');
  const [rememberLogin, setRememberLogin] = useState(false);
  const [name, setName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [surname, setSurname] = useState('');
  const [profilePhotoPath, setProfilePhotoPath] = useState<string | null>(null);
  const [profilePhotoVersion, setProfilePhotoVersion] = useState(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isEmailInvalid, setIsEmailInvalid] = useState(false);
  const [signupStep, setSignupStep] = useState<1 | 2>(1);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signupPhone, setSignupPhone] = useState('');
  const [ninNumber, setNinNumber] = useState('');
  const [ninConsent, setNinConsent] = useState(false);
  const [signupCode, setSignupCode] = useState('');
  const [signupNotice, setSignupNotice] = useState('');
  const [hasAcceptedTerms, setHasAcceptedTerms] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [isSubmittingRecovery, setIsSubmittingRecovery] = useState(false);
  const [isSendingRecoveryCode, setIsSendingRecoveryCode] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [location, setLocation] = useState('');
  const [selectedAddressCoordinates, setSelectedAddressCoordinates] = useState<AddressCoordinates | null>(null);
  const [area, setArea] = useState('');
  const [directions, setDirections] = useState('');
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [isLoadingAddressSuggestions, setIsLoadingAddressSuggestions] = useState(false);
  const [isResolvingAddressSuggestion, setIsResolvingAddressSuggestion] = useState(false);
  const [addressSuggestionError, setAddressSuggestionError] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeCategory, setStoreCategory] = useState('');
  const [storeArea, setStoreArea] = useState('');
  const [pickupDetails, setPickupDetails] = useState('');
  const [storeDescription, setStoreDescription] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [isBuyerCategoryDropdownOpen, setIsBuyerCategoryDropdownOpen] = useState(false);
  const [expandedBuyerCategoryGroup, setExpandedBuyerCategoryGroup] = useState<string | null>(null);
  const [verifiedStoresOnly, setVerifiedStoresOnly] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedCartKeys, setSelectedCartKeys] = useState<Set<string>>(new Set());
  const [selectedProductVariantId, setSelectedProductVariantId] = useState<string | null>(null);
  const [customProductQuantity, setCustomProductQuantity] = useState('');
  const [productDetailBlendingRequested, setProductDetailBlendingRequested] = useState(false);
  const [isPromoSheetVisible, setIsPromoSheetVisible] = useState(false);
  const [productDetail, setProductDetail] = useState<Product | null>(null);
  const [productDetailReturnScreen, setProductDetailReturnScreen] = useState<Screen>('dashboard');
  const [storefrontReturnScreen, setStorefrontReturnScreen] = useState<Screen>('productDetail');
  const [storefrontReviews, setStorefrontReviews] = useState<PublicStoreReview[]>([]);
  const [isLoadingStorefrontReviews, setIsLoadingStorefrontReviews] = useState(false);
  const [storefrontReviewsError, setStorefrontReviewsError] = useState('');
  const [storeRatingSummaries, setStoreRatingSummaries] = useState<Record<string, { average: number; count: number }>>({});
  const [storeRatingError, setStoreRatingError] = useState('');
  const [productReviews, setProductReviews] = useState<PublicProductReview[]>([]);
  const [productReviewsError, setProductReviewsError] = useState('');
  const [productRatingSummaries, setProductRatingSummaries] = useState<Record<string, { average: number; count: number }>>({});
  const [productRatingError, setProductRatingError] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [pendingNotificationOrderId, setPendingNotificationOrderId] = useState<string | null>(null);
  const [pendingMonnifyReturnOrderId, setPendingMonnifyReturnOrderId] = useState<string | null>(null);
  const [saved, setSaved] = useState<Product[]>([]);
  const [deliverySlot, setDeliverySlot] = useState<'morning' | 'afternoon' | 'evening'>('morning');
  const [deliveryDate, setDeliveryDate] = useState(() => getLagosDate());
  const [cancellationReasons, setCancellationReasons] = useState<Record<string, string>>({});
  const [cancellationRequests, setCancellationRequests] = useState<CancellationRequest[]>([]);
  const [refundRequests, setRefundRequests] = useState<RefundRequest[]>([]);
  const [promoCode, setPromoCode] = useState('');
  const [promoDiscount, setPromoDiscount] = useState(0);
  const [promoMessage, setPromoMessage] = useState('');
  const [isApplyingPromo, setIsApplyingPromo] = useState(false);
  const [sellerPromoCode, setSellerPromoCode] = useState('');
  const [sellerPromoActive, setSellerPromoActive] = useState(false);
  const [isSavingPromo, setIsSavingPromo] = useState(false);
  const [productStockAlertIds, setProductStockAlertIds] = useState<Set<string>>(new Set());
  const [marketplaceAlerts, setMarketplaceAlerts] = useState<MarketplaceAlert[]>([]);
  const [riderPhone, setRiderPhone] = useState('');
  const [riderSharesPhone, setRiderSharesPhone] = useState(false);
  const [isSavingRiderPhone, setIsSavingRiderPhone] = useState(false);
  const [chatThreadId, setChatThreadId] = useState<string | null>(null);
  const [chatOrderId, setChatOrderId] = useState('');
  const [chatReturnScreen, setChatReturnScreen] = useState<Screen>('orders');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [isLoadingChat, setIsLoadingChat] = useState(false);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [chatError, setChatError] = useState('');
  const [supportChatId, setSupportChatId] = useState<string | null>(null);
  const [supportChatStatus, setSupportChatStatus] = useState<'open' | 'closed'>('open');
  const [supportChatMessages, setSupportChatMessages] = useState<SupportChatMessage[]>([]);
  const [supportChatDraft, setSupportChatDraft] = useState('');
  const [isLoadingSupportChat, setIsLoadingSupportChat] = useState(false);
  const [isSendingSupportChat, setIsSendingSupportChat] = useState(false);
  const [supportChatError, setSupportChatError] = useState('');
  const [isCallingDeliveryContact, setIsCallingDeliveryContact] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'bank_transfer' | 'card'>('bank_transfer');
  const [usePaymentSimulator, setUsePaymentSimulator] = useState(false);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [isEditingCheckoutAddress, setIsEditingCheckoutAddress] = useState(false);
  const [isRequestingCancellation, setIsRequestingCancellation] = useState(false);
  const [orderSuccessOrderId, setOrderSuccessOrderId] = useState('');
  const [orderSuccessMessage, setOrderSuccessMessage] = useState('');
  const [orderSuccessPaid, setOrderSuccessPaid] = useState(false);
  const [isConfirmingReceived, setIsConfirmingReceived] = useState(false);
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const [paymentCheckMessage, setPaymentCheckMessage] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [deliveryStatus, setDeliveryStatus] = useState<'Available' | 'Offline'>('Offline');
  const [inventory, setInventory] = useState<Product[]>([]);
  const [newProductName, setNewProductName] = useState('');
  const [newProductPrice, setNewProductPrice] = useState('');
  const [newProductImage, setNewProductImage] = useState<string | null>(null);
  const [newProductImageBase64, setNewProductImageBase64] = useState<string | null>(null);
  const [newProductImageMimeType, setNewProductImageMimeType] = useState('image/jpeg');
  const [newProductQuantity, setNewProductQuantity] = useState('');
  const [newProductVariants, setNewProductVariants] = useState<ProductVariantDraft[]>([]);
  const [newProductUnit, setNewProductUnit] = useState('kg');
  const [newProductCategory, setNewProductCategory] = useState('Produce');
  const [newProductDescription, setNewProductDescription] = useState('');
  const [newProductBlendingAvailable, setNewProductBlendingAvailable] = useState(false);
  const [newProductBlendingFee, setNewProductBlendingFee] = useState('');
  const [newProductAvailable, setNewProductAvailable] = useState(true);
  const [bulkProductDrafts, setBulkProductDrafts] = useState<BulkProductDraft[]>([]);
  const [bulkProductError, setBulkProductError] = useState('');
  const [isSavingBulkProducts, setIsSavingBulkProducts] = useState(false);
  const [serviceArea, setServiceArea] = useState('');
  const [isGettingCurrentLocation, setIsGettingCurrentLocation] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [sellerOrders, setSellerOrders] = useState<SellerOrder[]>([]);
  const [inventoryAnalytics, setInventoryAnalytics] = useState<InventoryAnalytics[]>([]);
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [isSavingBulkStock, setIsSavingBulkStock] = useState(false);
  const [sellerReviews, setSellerReviews] = useState<Array<{ rating: number; review: string; created_at: string }>>([]);
  const [submittingSubstitutionId, setSubmittingSubstitutionId] = useState('');
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, { rating: number; review: string }>>({});
  const [submittingReviewKey, setSubmittingReviewKey] = useState('');
  const [substitutionQuantityDrafts, setSubstitutionQuantityDrafts] = useState<Record<string, string>>({});
  const [issueType, setIssueType] = useState('missing_item');
  const [issueDescription, setIssueDescription] = useState('');
  const [isSubmittingIssue, setIsSubmittingIssue] = useState(false);
  const [adminIssues, setAdminIssues] = useState<AdminIssue[]>([]);
  const [adminIssueNotes, setAdminIssueNotes] = useState<Record<string, string>>({});
  const [adminCancellationRequests, setAdminCancellationRequests] = useState<CancellationRequest[]>([]);
  const [adminRefundRequests, setAdminRefundRequests] = useState<RefundRequest[]>([]);
  const [adminCancellationNotes, setAdminCancellationNotes] = useState<Record<string, string>>({});
  const [adminRefundDrafts, setAdminRefundDrafts] = useState<Record<string, { status: string; reference: string; note: string }>>({});
  const [adminSnapshot, setAdminSnapshot] = useState<AdminDashboardSnapshot | null>(null);
  const [adminTab, setAdminTab] = useState<'overview' | 'orders' | 'stores' | 'products' | 'people' | 'issues'>('overview');
  const [adminSearch, setAdminSearch] = useState('');
  const [isLoadingAdminSnapshot, setIsLoadingAdminSnapshot] = useState(false);
  const [adminProductBusyId, setAdminProductBusyId] = useState<string | null>(null);
  const [adminRefreshKey, setAdminRefreshKey] = useState(0);
  const [riderVerificationRequests, setRiderVerificationRequests] = useState<RiderVerificationRequest[]>([]);
  const [isSubmittingVerification, setIsSubmittingVerification] = useState(false);
  const [verificationPhotos, setVerificationPhotos] = useState<Partial<Record<VerificationPhotoKey, VerificationPhoto>>>({});
  const [riderPlateNumber, setRiderPlateNumber] = useState('');
  const [riderVerificationStatus, setRiderVerificationStatus] = useState<'unverified' | 'pending' | 'verified' | 'rejected'>('unverified');
  const [deliveryOrders, setDeliveryOrders] = useState<DeliveryOrder[]>([]);
  const [deliveryDashboardRefreshKey, setDeliveryDashboardRefreshKey] = useState(0);
  const [riderRemittances, setRiderRemittances] = useState<Record<string, RiderRemittance>>({});
  const [collectionAccount, setCollectionAccount] = useState<CollectionAccount | null>(null);
  const [remittanceReferences, setRemittanceReferences] = useState<Record<string, string>>({});
  const [submittingRemittanceId, setSubmittingRemittanceId] = useState('');
  const [deliveryProofDrafts, setDeliveryProofDrafts] = useState<Record<string, DeliveryProofDraft>>({});
  const [deliveryOtpDrafts, setDeliveryOtpDrafts] = useState<Record<string, string>>({});
  const [buyerDeliveryOtps, setBuyerDeliveryOtps] = useState<Record<string, string>>({});
  const [loadingBuyerDeliveryOtpId, setLoadingBuyerDeliveryOtpId] = useState('');
  const [submittingDeliveryProofId, setSubmittingDeliveryProofId] = useState('');
  const [payoutBankName, setPayoutBankName] = useState('');
  const [payoutBankCode, setPayoutBankCode] = useState('');
  const [payoutBanks, setPayoutBanks] = useState<PayoutBank[]>([]);
  const [payoutBankSearch, setPayoutBankSearch] = useState('');
  const [isPayoutBankPickerVisible, setIsPayoutBankPickerVisible] = useState(false);
  const [isLoadingPayoutBanks, setIsLoadingPayoutBanks] = useState(false);
  const [payoutAccountName, setPayoutAccountName] = useState('');
  const [payoutAccountNumber, setPayoutAccountNumber] = useState('');
  const [isVerifyingPayoutAccount, setIsVerifyingPayoutAccount] = useState(false);
  const [isSavingPayoutAccount, setIsSavingPayoutAccount] = useState(false);
  const [payoutHistory, setPayoutHistory] = useState<PayoutHistoryItem[]>([]);
  const [riderHistory, setRiderHistory] = useState<RiderHistoryItem[]>([]);
  const [sellerPayoutSummary, setSellerPayoutSummary] = useState<SellerPayoutSummary | null>(null);
  const [sellerMonnifySettlements, setSellerMonnifySettlements] = useState<SellerMonnifySettlement[]>([]);
  const [riderPayoutSummary, setRiderPayoutSummary] = useState<RiderPayoutSummary | null>(null);
  const [deliveryTab, setDeliveryTab] = useState<'assignments' | 'completed'>('assignments');
  const [dashboardNotice, setDashboardNotice] = useState('');
  const [expandedSupportQuestion, setExpandedSupportQuestion] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationError, setNotificationError] = useState('');
  const [notificationRealtimeError, setNotificationRealtimeError] = useState('');
  const [pushSetupNotice, setPushSetupNotice] = useState('');
  const [browserPushEnabled, setBrowserPushEnabled] = useState(false);
  const [isEnablingBrowserPush, setIsEnablingBrowserPush] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [remoteProducts, setRemoteProducts] = useState<Product[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(false);
  const [isLoadingMoreProducts, setIsLoadingMoreProducts] = useState(false);
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [marketplaceCursor, setMarketplaceCursor] = useState<{ createdAt: string; id: string } | null>(null);
  const [debouncedMarketplaceSearch, setDebouncedMarketplaceSearch] = useState('');
  const [marketError, setMarketError] = useState('');
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [riderLocation, setRiderLocation] = useState<RiderLocation | null>(null);
  const [isSavingLocation, setIsSavingLocation] = useState(false);
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [authError, setAuthError] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isDeleteConfirmationVisible, setIsDeleteConfirmationVisible] = useState(false);
  const [isAccountDeletionComplete, setIsAccountDeletionComplete] = useState(false);
  const [accountDeletionMessage, setAccountDeletionMessage] = useState('');
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);
  const [isSendingSignupCode, setIsSendingSignupCode] = useState(false);
  const [isSubmittingNin, setIsSubmittingNin] = useState(false);
  const [pendingNinNextScreen, setPendingNinNextScreen] = useState<Screen>('sellerDashboard');
  const [ninVerificationStatus, setNinVerificationStatus] = useState<'unverified' | 'pending' | 'verified' | 'failed'>('unverified');
  const [isSavingStore, setIsSavingStore] = useState(false);
  const [sellerStoreId, setSellerStoreId] = useState<string | null>(null);
  const [storeVerificationStatus, setStoreVerificationStatus] = useState<'unverified' | 'pending' | 'verified' | 'rejected'>('unverified');
  const [verificationRequests, setVerificationRequests] = useState<StoreVerificationRequest[]>([]);
  const [isReviewingVerification, setIsReviewingVerification] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isUploadingProfilePhoto, setIsUploadingProfilePhoto] = useState(false);
  const [isEditingProfileName, setIsEditingProfileName] = useState(false);
  const [profileNameBeforeEdit, setProfileNameBeforeEdit] = useState('');
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [isBiometricBusy, setIsBiometricBusy] = useState(false);
  const authCallbackInFlight = useRef(false);
  const processedAuthUrls = useRef(new Set<string>());
  const pendingOAuthRole = useRef<{ role: Role; isSignup: boolean; phoneNumber: string; hasAcceptedTerms: boolean } | null>(null);
  const sessionRestoreStarted = useRef(false);
  const checkoutAfterAuth = useRef(false);
  const currentScreen = useRef(screen);
  const marketplaceRequestId = useRef(0);
  const loadingMoreMarketplaceRef = useRef(false);

  useEffect(() => {
    currentScreen.current = screen;
  }, [screen]);

  useEffect(() => {
    if (screen === 'create') setSignupStep(1);
  }, [screen]);

  useEffect(() => {
    publishAppNavigation({
      screen,
      role,
      isGuestBrowsing,
      cartCount: getCartCount(cart),
      navigate: setScreen,
    });
  }, [cart, isGuestBrowsing, role, screen]);

  const rememberRegisteredAccount = async () => {
    setHasRegisteredAccount(true);
    try {
      await AsyncStorage.setItem('getbuy-has-registered', 'true');
    } catch (error: unknown) {
      console.error('Unable to remember this registered account on the device.', error);
      setAuthError('Your account is registered, but this device could not save the sign-in preference.');
    }
  };

  const saveRememberedLogin = async (emailAddress: string) => {
    try {
      if (rememberLogin && emailAddress.trim()) {
        await AsyncStorage.setItem('getbuy-remembered-email', emailAddress.trim());
      } else {
        await AsyncStorage.removeItem('getbuy-remembered-email');
      }
    } catch (error: unknown) {
      console.error('Unable to update the remembered sign-in email.', error);
      setAuthError('Unable to save your sign-in preference on this device.');
    }
  };

  const toggleRememberLogin = async () => {
    const shouldRemember = !rememberLogin;
    setRememberLogin(shouldRemember);
    if (!shouldRemember) {
      try {
        await AsyncStorage.removeItem('getbuy-remembered-email');
      } catch (error: unknown) {
        console.error('Unable to remove the remembered sign-in email.', error);
        setAuthError('Unable to clear the remembered email from this device.');
      }
    } else if (email.trim()) {
      try {
        await AsyncStorage.setItem('getbuy-remembered-email', email.trim());
      } catch (error: unknown) {
        console.error('Unable to remember the sign-in email.', error);
        setAuthError('Unable to save your sign-in preference on this device.');
      }
    }
  };

  const routeAuthenticatedAccount = async (userId: string, authenticatedRole: Role, nextScreen: Screen) => {
    if (authenticatedRole !== 'seller' && authenticatedRole !== 'delivery' && authenticatedRole !== 'buyer') {
      setScreen(nextScreen);
      return;
    }
    const { data: requestedAccountRole, error: activationError } = await supabase.rpc('activate_requested_role');
    if (activationError) throw activationError;
    const activeRole = requestedAccountRole === 'seller' || requestedAccountRole === 'delivery'
      ? requestedAccountRole
      : 'buyer';
    const { data: verification, error } = await supabase
      .from('nin_verifications')
      .select('status, requested_role')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      if (error.code === '42P01' && authenticatedRole === 'buyer') {
        setNinVerificationStatus('unverified');
        setScreen(nextScreen);
        return;
      }
      throw error;
    }
    const status = verification?.status;
    setNinVerificationStatus(
      status === 'verified' || status === 'pending' || status === 'failed' ? status : 'unverified',
    );
    setRole(activeRole);
    const activeNextScreen = activeRole === 'seller'
      ? nextScreen === 'sellerSetup' ? nextScreen : 'sellerDashboard'
      : activeRole === 'delivery'
        ? nextScreen === 'deliverySetup' ? nextScreen : 'deliveryDashboard'
        : nextScreen;
    setScreen(activeNextScreen);
  };

  const verifyNinIdentity = async (nin: string) => {
    const normalizedNin = nin.replace(/\D/g, '');
    if (!/^\d{11}$/.test(normalizedNin)) {
      throw new Error('Enter your 11-digit NIN.');
    }
    const { data, error } = await supabase.functions.invoke<{ verified?: boolean }>('verify-nin', {
      body: { consent: true, nin: normalizedNin },
    });
    if (error) throw error;
    if (!data?.verified) throw new Error('Your NIN could not be verified against the name on your account.');
    setNinVerificationStatus('verified');
  };

  const submitNinVerification = async () => {
    setAuthError('');
    if (!currentUserId || (role !== 'seller' && role !== 'delivery')) {
      setAuthError('Sign in with a seller or rider account to verify your NIN.');
      return;
    }
    if (!ninConsent) {
      setAuthError('Consent is required to send your NIN for verification.');
      return;
    }

    setIsSubmittingNin(true);
    try {
      await verifyNinIdentity(ninNumber);
      setNinNumber('');
      setNinConsent(false);
      setScreen('ninVerificationSuccess');
    } catch (error: unknown) {
      setAuthError(await getFunctionErrorMessage(error, 'NIN verification is temporarily unavailable. Please try again.'));
    } finally {
      setIsSubmittingNin(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => setShowSplash(false), 1700);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isDeliverySlotAvailable(deliverySlot, deliveryDate)) {
      const nextSlot = (['afternoon', 'evening'] as const).find((slot) => isDeliverySlotAvailable(slot, deliveryDate));
      if (nextSlot) setDeliverySlot(nextSlot);
    }
  }, [deliveryDate, deliverySlot]);

  useEffect(() => {
    if (!(screen === 'location' || (screen === 'checkout' && isEditingCheckoutAddress))
      || selectedAddressCoordinates
      || location.trim().length < 3) {
      setAddressSuggestions([]);
      setIsLoadingAddressSuggestions(false);
      return;
    }
    let active = true;
    setIsLoadingAddressSuggestions(true);
    const timer = setTimeout(async () => {
      try {
        setAddressSuggestionError('');
        const query = [location.trim(), area.trim(), 'Nigeria'].filter(Boolean).join(', ');
        const { data, error } = await supabase.functions.invoke('google-places', {
          body: { action: 'autocomplete', query },
        });
        if (error) throw error;
        if (!active) return;
        const suggestions = (data?.suggestions || []) as AddressSuggestion[];
        setAddressSuggestions(suggestions);
      } catch (error: unknown) {
        if (active) {
          setAddressSuggestions([]);
          setAddressSuggestionError(getErrorMessage(error, 'Address search is temporarily unavailable. Please try again.'));
        }
      } finally {
        if (active) setIsLoadingAddressSuggestions(false);
      }
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [area, isEditingCheckoutAddress, location, screen, selectedAddressCoordinates]);

  const updateAddressText = (value: string) => {
    setLocation(value);
    setSelectedAddressCoordinates(null);
    setAddressSuggestionError('');
  };

  const selectAddressSuggestion = async (suggestion: AddressSuggestion) => {
    setIsResolvingAddressSuggestion(true);
    setAddressSuggestionError('');
    try {
      const { data, error } = await supabase.functions.invoke('google-places', {
        body: { action: 'details', placeId: suggestion.placeId },
      });
      if (error) throw error;
      if (typeof data?.displayName !== 'string'
        || typeof data?.latitude !== 'number'
        || typeof data?.longitude !== 'number'
        || data.latitude < -90 || data.latitude > 90
        || data.longitude < -180 || data.longitude > 180) {
        throw new Error('Google Maps did not return valid coordinates for that address.');
      }
      setLocation(data.displayName);
      setArea(typeof data.area === 'string' && data.area ? data.area : suggestion.area);
      setSelectedAddressCoordinates({ latitude: data.latitude, longitude: data.longitude });
      setAddressSuggestions([]);
    } catch (error: unknown) {
      setAddressSuggestionError(getErrorMessage(error, 'We could not confirm that address. Choose another suggestion and try again.'));
    } finally {
      setIsResolvingAddressSuggestion(false);
    }
  };

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem('getbuy-state'),
      AsyncStorage.getItem('getbuy-has-registered'),
      AsyncStorage.getItem('getbuy-remembered-email'),
    ]).then(([value, registeredValue, rememberedEmail]) => {
      if (rememberedEmail) {
        setEmail(rememberedEmail);
        setRememberLogin(true);
      }
      if (registeredValue === 'true') {
        setHasRegisteredAccount(true);
        setRole(null);
        setScreen('signin');
      }
      if (value) {
        try {
          const savedState = JSON.parse(value) as {
            name?: string;
            email?: string;
            location?: string;
            area?: string;
            directions?: string;
            storeName?: string;
            storeCategory?: string;
            storeArea?: string;
            pickupDetails?: string;
            storeDescription?: string;
            saved?: Product[];
            cart?: Array<CartLine | Product>;
            biometricEnabled?: boolean;
          };
          if (savedState.location) setLocation(savedState.location);
          if (savedState.area) setArea(savedState.area);
          if (savedState.directions) setDirections(savedState.directions);
          if (savedState.storeName) setStoreName(savedState.storeName);
          if (savedState.storeCategory) setStoreCategory(savedState.storeCategory);
          if (savedState.storeArea) setStoreArea(savedState.storeArea);
          if (savedState.pickupDetails) setPickupDetails(savedState.pickupDetails);
          if (savedState.storeDescription) setStoreDescription(savedState.storeDescription);
          if (savedState.saved) setSaved(savedState.saved);
          if (savedState.cart) {
            const restoredByKey = new Map<string, CartLine>();
            savedState.cart.forEach((entry) => {
              if ('product' in entry) {
                restoredByKey.set(entry.key, entry);
                return;
              }
              const key = `${entry.id || 'legacy'}:base`;
              const existing = restoredByKey.get(key);
              restoredByKey.set(key, existing
                ? { ...existing, quantity: existing.quantity + 1 }
                : { key, product: entry, quantity: 1, customQuantity: false, blendingRequested: false, blendingNote: '' });
              if (existing) existing.blendingRequested ??= false;
            });
            restoredByKey.forEach((line) => {
              line.blendingRequested ??= false;
              line.blendingNote ??= '';
            });
            const restoredCart = [...restoredByKey.values()];
            setCart(restoredCart);
            setSelectedCartKeys(new Set(restoredCart.map((line) => line.key)));
          }
          if (savedState.biometricEnabled) setBiometricEnabled(true);
        } catch (error: unknown) {
          console.warn('Saved GetBuy state is invalid and was ignored.', error);
          AsyncStorage.removeItem('getbuy-state').catch(() => undefined);
        }
      }
      setIsHydrated(true);
    }).catch((error: unknown) => {
      console.warn('GetBuy persistence is unavailable in this runtime. Using session memory instead.', error);
      setStorageAvailable(false);
      setIsHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!isHydrated || !storageAvailable) return;
    AsyncStorage.setItem('getbuy-state', JSON.stringify({
      location,
      area,
      directions,
      storeName,
      storeCategory,
      storeArea,
      pickupDetails,
      storeDescription,
      saved,
      cart,
      biometricEnabled,
    })).catch((error: unknown) => {
      console.error('Unable to save GetBuy state.', error);
    });
  }, [area, biometricEnabled, cart, directions, isHydrated, location, pickupDetails, saved, storageAvailable, storeArea, storeCategory, storeDescription, storeName]);

  useEffect(() => {
    if (!isHydrated || sessionRestoreStarted.current || !process.env.EXPO_PUBLIC_SUPABASE_URL || !process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) return;
    sessionRestoreStarted.current = true;

    let active = true;
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (error) {
        console.warn('Unable to restore the Supabase session.', error);
        return;
      }
      const sessionUser = data.session?.user;
      if (!active || !sessionUser) return;
      await rememberRegisteredAccount();
      if (biometricEnabled && Platform.OS !== 'web') {
        const result = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Unlock your saved GetBuy session',
          cancelLabel: 'Cancel',
          disableDeviceFallback: false,
        });
        if (!result.success) {
          setAuthError('Unlock with Face ID, fingerprint, or your device passcode to continue. You can also sign in with your password.');
          setScreen('signin');
          return;
        }
      }
      const metadata = sessionUser.user_metadata as { full_name?: string; role?: Role };
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', sessionUser.id)
        .single();
      if (profileError) {
        console.warn('Unable to load the signed-in profile.', profileError);
        return;
      }
      const restoredRole = (profile.role || metadata.role) as Role | undefined;
      setEmail(sessionUser.email || '');
      setName(profile.full_name || metadata.full_name || '');
      setSignupPhone(profile.phone_number || '');
      setProfilePhotoPath(profile.avatar_path || null);
      setLocation(profile.location || '');
      setSelectedAddressCoordinates(
        typeof profile.location_latitude === 'number' && typeof profile.location_longitude === 'number'
          ? { latitude: profile.location_latitude, longitude: profile.location_longitude }
          : null,
      );
      setArea(profile.area || '');
      setDirections(profile.directions || '');
      if (restoredRole === 'delivery') setServiceArea(profile.area || profile.location || '');
      if (restoredRole) {
        setRole(restoredRole);
        if (restoredRole === 'admin') {
          await supabase.auth.signOut();
          setScreen('adminSetup');
        } else {
          setCurrentUserId(sessionUser.id);
          await routeAuthenticatedAccount(
            sessionUser.id,
            restoredRole,
            restoredRole === 'buyer' ? 'dashboard' : restoredRole === 'seller' ? 'sellerDashboard' : 'deliveryDashboard',
          );
        }
      }
    }).catch((error: unknown) => {
      console.warn('Unable to restore the Supabase session.', error);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (!session?.user) {
        setCurrentUserId(null);
        return;
      }
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryError('');
        setRecoveryNotice('');
        setScreen('newPassword');
      }
      const metadata = session.user.user_metadata as { full_name?: string };
      if (session.user.email) setEmail(session.user.email);
      if (metadata.full_name) setName(metadata.full_name);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [biometricEnabled, isHydrated]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || !currentUserId || isGuestBrowsing) {
      setNotifications([]);
      return;
    }

    let active = true;
    let realtimeUnavailable = false;
    setNotifications([]);
    setNotificationError('');
    setNotificationRealtimeError('');
    const loadNotifications = async () => {
      const { data, error } = await supabase.from('user_notifications')
        .select('id, user_id, order_id, event_type, event_key, title, body, payload, read_at, created_at')
        .eq('user_id', currentUserId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      if (active) setNotifications((data || []) as AppNotification[]);
    };

    loadNotifications().catch((error: unknown) => {
      if (!active) return;
      console.error('Unable to load in-app notifications.', error);
      setNotificationError(getErrorMessage(error, 'Unable to load notifications.'));
    });

    const channel = supabase.channel(`user-notifications-${currentUserId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'user_notifications',
        filter: `user_id=eq.${currentUserId}`,
      }, (payload) => {
        if (!active) return;
        if (payload.eventType === 'INSERT') {
          const incoming = payload.new as AppNotification;
          setNotifications((current) => [
            incoming,
            ...current.filter((notification) => notification.id !== incoming.id),
          ].slice(0, 100));
          if (role === 'delivery' && incoming.event_key.startsWith('delivery_claimed:')) {
            setDeliveryDashboardRefreshKey((current) => current + 1);
          }
          if (currentScreen.current !== 'notifications') {
            setToast(incoming.title);
            setTimeout(() => setToast(''), 3500);
          }
          void supabase.functions.invoke('notify-order-event', {
            body: { event_type: 'dispatch_pending' },
          }).then(({ error }) => {
            if (error) console.warn('Unable to deliver a queued push notification.', error);
          }).catch((error: unknown) => {
            console.warn('Unable to deliver a queued push notification.', error);
          });
        } else if (payload.eventType === 'UPDATE') {
          const updated = payload.new as AppNotification;
          setNotifications((current) => current.map((notification) =>
            notification.id === updated.id ? updated : notification,
          ));
        }
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') {
          const recovered = realtimeUnavailable;
          realtimeUnavailable = false;
          setNotificationRealtimeError('');
          if (recovered) {
            loadNotifications().catch((error: unknown) => {
              if (!active) return;
              console.error('Unable to refresh notifications after live updates recovered.', error);
              setNotificationError(getErrorMessage(error, 'Unable to load notifications.'));
            });
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          realtimeUnavailable = true;
          setNotificationRealtimeError('Live in-app updates are temporarily unavailable. Phone alerts may still arrive if enabled on this device.');
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, isGuestBrowsing, isHydrated, isSupabaseConfigured, role]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || role !== 'buyer'
      || (screen !== 'orders' && screen !== 'tracking')) return;
    let active = true;
    const loadBuyerCancellationAndRefunds = async () => {
      const [{ data: cancellations, error: cancellationsError }, { data: refunds, error: refundsError }] = await Promise.all([
        supabase.from('order_cancellation_requests')
          .select('id, order_id, buyer_id, reason, status, admin_note, created_at')
          .order('created_at', { ascending: false }),
        supabase.from('order_refunds')
          .select('id, order_id, buyer_id, amount, status, provider_reference, admin_note, created_at')
          .order('created_at', { ascending: false }),
      ]);
      if (cancellationsError) throw cancellationsError;
      if (refundsError) throw refundsError;
      if (active) {
        setCancellationRequests((cancellations || []) as CancellationRequest[]);
        setRefundRequests((refunds || []) as RefundRequest[]);
      }
    };
    loadBuyerCancellationAndRefunds().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load cancellation or refund updates.'));
    });
    return () => { active = false; };
  }, [isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || !currentUserId || isGuestBrowsing) return;
    let active = true;

    const registerForPush = async () => {
      if (Platform.OS === 'web') {
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
          setPushSetupNotice('This browser does not support push alerts. In-app notifications are still available.');
          return;
        }
        if (Notification.permission === 'denied') {
          setPushSetupNotice('Browser notifications are blocked for this site. Allow them in your browser settings.');
          return;
        }
        const registration = await navigator.serviceWorker.getRegistration('/');
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription && Notification.permission === 'granted') {
          const { data, error } = await supabase.functions.invoke('web-push-subscription', {
            body: { action: 'status', endpoint: subscription.endpoint },
          });
          if (error) throw error;
          if (active && data?.enabled === true) {
            setBrowserPushEnabled(true);
            setPushSetupNotice('Browser push alerts are enabled.');
            return;
          }
        }
        if (active) {
          setBrowserPushEnabled(false);
          setPushSetupNotice('Enable browser alerts to receive notifications when GetBuy is closed.');
        }
        return;
      }

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('orders', {
          name: 'Orders and deliveries',
          importance: Notifications.AndroidImportance.DEFAULT,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#143A73',
        });
      }

      let permissions = await Notifications.getPermissionsAsync();
      if (!permissions.granted) permissions = await Notifications.requestPermissionsAsync();
      if (!permissions.granted) {
        setPushSetupNotice('Push permission is off. You can still see alerts in the app.');
        return;
      }

      const projectId = Constants.easConfig?.projectId
        || Constants.expoConfig?.extra?.eas?.projectId;
      if (!projectId) {
        setPushSetupNotice('Push alerts need the app’s EAS project ID. In-app alerts are available.');
        return;
      }

      const pushToken = await Notifications.getExpoPushTokenAsync({ projectId });
      const { error } = await supabase.from('notification_push_tokens').upsert({
        user_id: currentUserId,
        expo_push_token: pushToken.data,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,expo_push_token' });
      if (error) throw error;
      const { error: dispatchError } = await supabase.functions.invoke('notify-order-event', {
        body: { event_type: 'dispatch_pending' },
      });
      if (dispatchError) console.warn('Unable to dispatch previously queued push notifications.', dispatchError);
      if (active) setPushSetupNotice('');
    };

    registerForPush().catch((error: unknown) => {
      if (!active) return;
      console.warn('Push notification registration failed.', error);
      setPushSetupNotice('Push registration failed on this device. In-app alerts are still available.');
    });

    const responseSubscription = Platform.OS === 'web'
      ? null
      : Notifications.addNotificationResponseReceivedListener((response) => {
        const orderId = response.notification.request.content.data?.order_id;
        if (typeof orderId === 'string') {
          if (role === 'delivery') {
            setScreen('deliveryDashboard');
          } else {
            setPendingNotificationOrderId(orderId);
            setScreen('orders');
          }
        } else {
          setScreen('notifications');
        }
      });
    if (Platform.OS !== 'web') {
      Notifications.getLastNotificationResponseAsync().then((response) => {
        if (!active || !response) return;
        const orderId = response.notification.request.content.data?.order_id;
        if (typeof orderId === 'string') {
          if (role === 'delivery') {
            setScreen('deliveryDashboard');
          } else {
            setPendingNotificationOrderId(orderId);
            setScreen('orders');
          }
        } else {
          setScreen('notifications');
        }
      }).catch((error: unknown) => {
        console.warn('Unable to read the last notification response.', error);
      });
    }

    return () => {
      active = false;
      responseSubscription?.remove();
    };
  }, [currentUserId, isGuestBrowsing, isHydrated, isSupabaseConfigured, role]);

  const enableBrowserPush = async () => {
    if (Platform.OS !== 'web' || !currentUserId) return;
    setIsEnablingBrowserPush(true);
    setNotificationError('');
    try {
      if (!WEB_PUSH_PUBLIC_KEY) throw new Error('Browser push is not configured for this app yet.');
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error('This browser does not support push alerts.');
      }
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushSetupNotice('Browser notification permission was not granted. You can still see alerts in GetBuy.');
        return;
      }
      const registration = await navigator.serviceWorker.register('/push-service-worker.js');
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription()
        || await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeBase64Url(WEB_PUSH_PUBLIC_KEY),
        });
      const subscriptionJson = subscription.toJSON();
      const p256dh = subscriptionJson.keys?.p256dh;
      const auth = subscriptionJson.keys?.auth;
      if (!p256dh || !auth) throw new Error('The browser returned an invalid push subscription. Try again.');
      const { error } = await supabase.functions.invoke('web-push-subscription', {
        body: { action: 'subscribe', endpoint: subscription.endpoint, p256dh, auth },
      });
      if (error) throw error;
      const { error: dispatchError } = await supabase.functions.invoke('notify-order-event', {
        body: { event_type: 'dispatch_pending' },
      });
      if (dispatchError) console.warn('Unable to dispatch previously queued web push alerts.', dispatchError);
      setBrowserPushEnabled(true);
      setPushSetupNotice('Browser push alerts are enabled.');
    } catch (error: unknown) {
      console.error('Browser push registration failed.', error);
      setNotificationError(await getFunctionErrorMessage(error, 'Unable to enable browser push alerts.'));
    } finally {
      setIsEnablingBrowserPush(false);
    }
  };

  const disableBrowserPush = async () => {
    if (Platform.OS !== 'web' || !currentUserId) return;
    setIsEnablingBrowserPush(true);
    setNotificationError('');
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const { error } = await supabase.functions.invoke('web-push-subscription', {
          body: { action: 'unsubscribe', endpoint: subscription.endpoint },
        });
        if (error) throw error;
        await subscription.unsubscribe();
      }
      setBrowserPushEnabled(false);
      setPushSetupNotice('Browser push alerts are off. In-app notifications are still available.');
    } catch (error: unknown) {
      console.error('Browser push unregistration failed.', error);
      setNotificationError(await getFunctionErrorMessage(error, 'Unable to turn off browser push alerts.'));
    } finally {
      setIsEnablingBrowserPush(false);
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const handleNotificationClick = (event: MessageEvent) => {
      if (event.data?.type === 'open-order' && typeof event.data.orderId === 'string') {
        if (role === 'delivery') {
          setScreen('deliveryDashboard');
        } else {
          setPendingNotificationOrderId(event.data.orderId);
          setScreen('orders');
        }
      } else if (event.data?.type === 'open-notifications') {
        setScreen('notifications');
      }
    };
    navigator.serviceWorker?.addEventListener('message', handleNotificationClick);
    return () => navigator.serviceWorker?.removeEventListener('message', handleNotificationClick);
  }, [role]);

  useEffect(() => {
    if (!pendingNotificationOrderId) return;
    const matchingOrder = orders.find((order) => order.dbId === pendingNotificationOrderId);
    if (!matchingOrder) return;
    setSelectedOrder(matchingOrder);
    setPendingNotificationOrderId(null);
    setScreen('tracking');
  }, [orders, pendingNotificationOrderId]);

  useEffect(() => {
    if (Platform.OS === 'web' || !pendingMonnifyReturnOrderId || !currentUserId) return;
    const orderId = pendingMonnifyReturnOrderId;
    setPendingMonnifyReturnOrderId(null);
    if (isSubmittingOrder) return;
    setPendingNotificationOrderId(orderId);
    setScreen('orders');
    setToast('Payment return received. Confirming with Monnify…');
    let active = true;
    supabase.functions.invoke('monnify-payment', {
      body: { action: 'verify', order_id: orderId },
    }).then(({ data, error }) => {
      if (!active) return;
      if (error) throw error;
      if (data?.paid !== true) {
        setToast('Payment is still processing. Open the order to check again shortly.');
        return;
      }
      setOrders((current) => current.map((order) => order.dbId === orderId
        ? { ...order, paymentStatus: 'paid' }
        : order));
      if (data.cancelled === true) {
        setToast('Payment completed after this order was cancelled. A manual refund is pending review; please do not pay again.');
      } else {
        setOrderSuccessOrderId(orderId);
        setOrderSuccessPaid(true);
        setOrderSuccessMessage('Your payment is confirmed. The seller has been notified and your order has been placed successfully.');
        setScreen('orderSuccess');
        void supabase.functions.invoke('notify-order-event', {
          body: { event_type: 'new_order', order_id: orderId },
        }).catch((notificationError: unknown) => {
          console.error('Payment was confirmed, but seller push notification dispatch failed.', notificationError);
        });
      }
    }).catch(async (error: unknown) => {
      if (active) {
        setAuthError(await getFunctionErrorMessage(error, 'Payment returned, but GetBuy could not verify it yet. Check the order again before paying again.'));
      }
    });
    return () => {
      active = false;
    };
  }, [currentUserId, isSubmittingOrder, pendingMonnifyReturnOrderId]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !currentUserId) return;
    const handleMonnifyReturn = (event: MessageEvent) => {
      if (event.origin !== SUPABASE_FUNCTION_ORIGIN
        || event.data?.type !== 'monnify-payment-return'
        || typeof event.data.orderId !== 'string') return;
      void (async () => {
        setScreen('orders');
        setToast('Payment return received. Confirming with Monnify…');
        try {
          if (typeof event.data.adjustmentId === 'string') {
            const { data: adjustment, error: adjustmentError } = await supabase.functions.invoke('monnify-payment', {
              body: { action: 'verify_adjustment', payment_id: event.data.adjustmentId },
            });
            if (adjustmentError) throw adjustmentError;
            if (adjustment?.paid !== true) {
              setToast('The price difference is still pending. Check the order before trying to pay again.');
              return;
            }
            setOrdersRefreshKey((value) => value + 1);
            setToast('The price difference is confirmed. The seller can continue preparing your order.');
            return;
          }
          const { data, error } = await supabase.functions.invoke('monnify-payment', {
            body: { action: 'verify', order_id: event.data.orderId },
          });
          if (error) throw error;
          if (data?.paid !== true) {
            setToast('Payment is still processing. Open the order to check again shortly.');
            return;
          }
          setOrders((current) => current.map((order) => order.dbId === event.data.orderId
            ? { ...order, paymentStatus: 'paid' }
            : order));
          if (data.cancelled === true) {
            setToast('Payment completed after this order was cancelled. A manual refund is pending review; please do not pay again.');
            return;
          }
          setToast('Payment confirmed. Your order is being processed.');
          setOrderSuccessOrderId(event.data.orderId);
          setOrderSuccessPaid(true);
          const { error: notificationError } = await supabase.functions.invoke('notify-order-event', {
            body: { event_type: 'new_order', order_id: event.data.orderId },
          });
          if (notificationError) {
            console.error('Payment was confirmed, but seller push notification dispatch failed.', notificationError);
          }
          setOrderSuccessMessage(notificationError
            ? 'Your payment is confirmed and remains protected until you confirm delivery. Seller alerts are available in-app; push delivery is pending setup.'
            : 'Your payment is confirmed. The seller has been notified, and payment remains protected until you confirm delivery.');
          setScreen('orderSuccess');
        } catch (error: unknown) {
          setAuthError(await getFunctionErrorMessage(error, 'Payment returned, but GetBuy could not verify it yet. Check the order again before paying again.'));
        }
      })();
    };
    window.addEventListener('message', handleMonnifyReturn);
    return () => window.removeEventListener('message', handleMonnifyReturn);
  }, [currentUserId]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !isHydrated || !currentUserId) return;
    const url = new URL(window.location.href);
    const orderId = url.searchParams.get('openOrder');
    if (orderId) {
      setPendingNotificationOrderId(orderId);
      setScreen('orders');
      url.searchParams.delete('openOrder');
      window.history.replaceState(window.history.state, '', url.toString());
    } else if (url.searchParams.get('openNotifications') === '1') {
      setScreen('notifications');
      url.searchParams.delete('openNotifications');
      window.history.replaceState(window.history.state, '', url.toString());
    }
  }, [currentUserId, isHydrated]);

  const handleAuthCallback = async (url: string | null | undefined) => {
      if (!url || !url.includes('auth/callback')) return;
      if (processedAuthUrls.current.has(url) || authCallbackInFlight.current) return;
      processedAuthUrls.current.add(url);
      authCallbackInFlight.current = true;
      try {
        const [baseUrl, hash = ''] = url.split('#');
        const query = baseUrl.split('?')[1] || '';
        const params = new URLSearchParams(`${query}&${hash}`);
        const errorDescription = params.get('error_description');
        if (errorDescription) throw new Error(errorDescription.replace(/\+/g, ' '));

        const code = params.get('code');
        let authUserId: string | undefined;
        let authUserMetadata: { full_name?: string; name?: string; role?: Role } = {};
        let authUserEmail = '';
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
          authUserId = data.session?.user.id;
          authUserMetadata = (data.session?.user.user_metadata || {}) as typeof authUserMetadata;
          authUserEmail = data.session?.user.email || '';
        } else {
          const accessToken = params.get('access_token');
          const refreshToken = params.get('refresh_token');
          if (!accessToken || !refreshToken) return;
          const { data, error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) throw error;
          authUserId = data.session?.user.id;
          authUserMetadata = (data.session?.user.user_metadata || {}) as typeof authUserMetadata;
          authUserEmail = data.session?.user.email || '';
        }
        if (!authUserId) throw new Error('Authentication completed without an account session.');
        setCurrentUserId(authUserId);
        if (params.get('type') === 'recovery') {
          setEmail(authUserEmail);
          setRecoveryError('');
          setRecoveryNotice('');
          setScreen('newPassword');
          return;
        }

        const oauthIntent = pendingOAuthRole.current;
        let requestedRole: Role | null = null;
        if (oauthIntent?.isSignup) {
          if (!oauthIntent.hasAcceptedTerms) throw new Error('Please read and agree to the Terms and Conditions before creating your account.');
          const { error: consentError } = await supabase.auth.updateUser({
            data: {
              terms_accepted_at: new Date().toISOString(),
              terms_version: TERMS_LAST_UPDATED,
            },
          });
          if (consentError) throw consentError;
        }
        if (oauthIntent?.isSignup && oauthIntent.role !== 'buyer' && oauthIntent.role !== 'admin') {
          const { error } = await supabase.rpc('set_oauth_signup_role', { p_role: oauthIntent.role });
          if (error) throw error;
          requestedRole = oauthIntent.role;
        }

        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', authUserId)
          .single();
        if (profileError) throw profileError;
        const profileName = profile.full_name || authUserMetadata.full_name || authUserMetadata.name || '';
        if (!profile.full_name && profileName) {
          const { error: nameError } = await supabase.from('profiles')
            .update({ full_name: profileName })
            .eq('id', authUserId);
          if (nameError) throw nameError;
        }
        if (oauthIntent?.isSignup && (oauthIntent.role === 'buyer' || oauthIntent.role === 'seller' || oauthIntent.role === 'delivery')) {
          if (oauthIntent.phoneNumber.replace(/\D/g, '').length < 10) {
            throw new Error('Enter a valid phone number on the sign-up screen before creating your account.');
          }
          const { error: phoneError } = await supabase.from('profiles')
            .update({ phone_number: oauthIntent.phoneNumber.trim() })
            .eq('id', authUserId);
          if (phoneError) throw phoneError;
        }
        const confirmedRole = requestedRole || profile.role as Role;
        await rememberRegisteredAccount();
        if (confirmedRole === 'admin') {
          await supabase.auth.signOut();
          setRole('admin');
          setScreen('adminSetup');
          return;
        }
        setEmail(authUserEmail);
        setName(profileName);
        setSignupPhone(profile.phone_number || (oauthIntent?.isSignup ? oauthIntent.phoneNumber : '') || '');
        setProfilePhotoPath(profile.avatar_path || null);
        setLocation(profile.location || '');
        setSelectedAddressCoordinates(
          typeof profile.location_latitude === 'number' && typeof profile.location_longitude === 'number'
            ? { latitude: profile.location_latitude, longitude: profile.location_longitude }
            : null,
        );
        setArea(profile.area || '');
        setDirections(profile.directions || '');
        if (confirmedRole === 'delivery') setServiceArea(profile.area || profile.location || '');
        setAuthError('');
        pendingOAuthRole.current = null;
        setRole(confirmedRole);
        setIsGuestBrowsing(false);
        const oauthSignupNextScreen = confirmedRole === 'seller'
          ? 'sellerSetup'
          : confirmedRole === 'delivery'
            ? 'deliverySetup'
            : 'location';
        if (checkoutAfterAuth.current && confirmedRole === 'buyer') {
          checkoutAfterAuth.current = false;
          await routeAuthenticatedAccount(authUserId, confirmedRole, 'checkout');
        } else {
          checkoutAfterAuth.current = false;
          await routeAuthenticatedAccount(
            authUserId,
            confirmedRole,
            oauthIntent?.isSignup
              ? oauthSignupNextScreen
              : confirmedRole === 'seller' ? 'sellerDashboard' : confirmedRole === 'delivery' ? 'deliveryDashboard' : 'dashboard',
          );
        }
      } catch (error: unknown) {
        processedAuthUrls.current.delete(url);
        pendingOAuthRole.current = null;
        setAuthError(getErrorMessage(error, 'Unable to complete sign in.'));
        setScreen('signin');
      } finally {
        authCallbackInFlight.current = false;
      }
  };

  const handleMonnifyAppReturn = (value: string | null | undefined) => {
    if (Platform.OS === 'web' || !value) return;
    try {
      const url = new URL(value);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const isGetBuy = url.protocol === 'getbuy:'
        && url.hostname === 'monnify-return'
        && path === '/';
      const isExpoGo = ['exp:', 'exps:'].includes(url.protocol)
        && Boolean(url.hostname)
        && path === '/--/monnify-return';
      const orderId = url.searchParams.get('order_id');
      if ((isGetBuy || isExpoGo) && orderId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
        setPendingMonnifyReturnOrderId(orderId);
      }
    } catch {
      return;
    }
  };

  useEffect(() => {
    Linking.getInitialURL().then(async (url) => {
      handleMonnifyAppReturn(url);
      await handleAuthCallback(url);
    }).catch((error: unknown) => {
      console.warn('Unable to process the GetBuy confirmation link.', error);
    });
    const subscription = Linking.addEventListener('url', ({ url }) => {
      handleMonnifyAppReturn(url);
      handleAuthCallback(url).catch((error: unknown) => {
        console.warn('Unable to process the GetBuy confirmation link.', error);
      });
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedMarketplaceSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const mapMarketplaceProducts = async (rows: MarketplaceProductRow[]) => {
    const productIds = rows.map((row) => row.id);
    if (!productIds.length) return rows.map(mapMarketplaceProductRow);
    const { data, error } = await supabase.from('products')
      .select('id, blending_available, blending_fee')
      .in('id', productIds);
    if (error) throw error;
    const blendingOptions = new Map((data || []).map((product) => [
      product.id,
      { available: product.blending_available, fee: Number(product.blending_fee || 0) },
    ]));
    return rows.map((row) => {
      const product = mapMarketplaceProductRow(row);
      const options = blendingOptions.get(row.id);
      return options ? { ...product, blendingAvailable: options.available, blendingFee: options.fee } : product;
    });
  };

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || screen !== 'dashboard') return;

    let active = true;
    const requestId = ++marketplaceRequestId.current;
    loadingMoreMarketplaceRef.current = false;
    setIsLoadingMoreProducts(false);
    setIsLoadingProducts(true);
    setMarketError('');
    setRemoteProducts([]);
    setMarketplaceCursor(null);
    setHasMoreProducts(false);

    const loadMarketplacePage = async () => {
      if (!area.trim() && !location.trim()) return;
      const { data, error } = await supabase.rpc('get_nearby_marketplace_products', {
        p_area: area.trim() || location.trim(),
        p_search: debouncedMarketplaceSearch,
        p_category: category,
        p_verified_only: verifiedStoresOnly,
        p_limit: MARKETPLACE_PAGE_SIZE + 1,
        p_after_created_at: null,
        p_after_id: null,
      });
      if (error) throw error;
      if (!active || marketplaceRequestId.current !== requestId) return;

      const rows = (data || []) as MarketplaceProductRow[];
      const page = rows.slice(0, MARKETPLACE_PAGE_SIZE);
      setRemoteProducts(await mapMarketplaceProducts(page));
      const cursorRow = page[page.length - 1];
      setMarketplaceCursor(cursorRow ? { createdAt: cursorRow.created_at, id: cursorRow.id } : null);
      setHasMoreProducts(rows.length > MARKETPLACE_PAGE_SIZE);
    };

    loadMarketplacePage().catch((error: unknown) => {
      if (active && marketplaceRequestId.current === requestId) {
        setMarketError(getErrorMessage(error, 'Unable to load nearby products.'));
        console.error('Unable to load nearby products.', error);
      }
    }).finally(() => {
      if (active && marketplaceRequestId.current === requestId) setIsLoadingProducts(false);
    });

    return () => {
      active = false;
      if (marketplaceRequestId.current === requestId) marketplaceRequestId.current += 1;
    };
  }, [area, category, debouncedMarketplaceSearch, isHydrated, isSupabaseConfigured, location, screen, verifiedStoresOnly]);

  const loadMoreMarketplaceProducts = async () => {
    if (loadingMoreMarketplaceRef.current || !hasMoreProducts || !isSupabaseConfigured) return;
    loadingMoreMarketplaceRef.current = true;
    setIsLoadingMoreProducts(true);
    setMarketError('');
    const requestId = marketplaceRequestId.current;
    try {
      const { data, error } = await supabase.rpc('get_nearby_marketplace_products', {
        p_area: area.trim() || location.trim(),
        p_search: debouncedMarketplaceSearch,
        p_category: category,
        p_verified_only: verifiedStoresOnly,
        p_limit: MARKETPLACE_PAGE_SIZE + 1,
        p_after_created_at: marketplaceCursor?.createdAt || null,
        p_after_id: marketplaceCursor?.id || null,
      });
      if (error) throw error;
      if (marketplaceRequestId.current !== requestId) return;

      const rows = (data || []) as MarketplaceProductRow[];
      const page = rows.slice(0, MARKETPLACE_PAGE_SIZE);
      const products = await mapMarketplaceProducts(page);
      if (marketplaceRequestId.current !== requestId) return;
      setRemoteProducts((current) => {
        const existingIds = new Set(current.map((product) => product.id));
        return [...current, ...products.filter((product) => !existingIds.has(product.id))];
      });
      const cursorRow = page[page.length - 1];
      if (cursorRow) setMarketplaceCursor({ createdAt: cursorRow.created_at, id: cursorRow.id });
      setHasMoreProducts(rows.length > MARKETPLACE_PAGE_SIZE);
    } catch (error: unknown) {
      if (marketplaceRequestId.current === requestId) {
        setMarketError(getErrorMessage(error, 'Unable to load more products.'));
        console.error('Unable to load more marketplace products.', error);
      }
    } finally {
      if (marketplaceRequestId.current === requestId) {
        loadingMoreMarketplaceRef.current = false;
        setIsLoadingMoreProducts(false);
      }
    }
  };

  useEffect(() => {
    const storeId = productDetail?.storeId;
    if ((screen !== 'storefront' && screen !== 'productDetail') || !storeId || !isSupabaseConfigured) return;
    let active = true;
    const loadPublicStoreReviews = async () => {
      setIsLoadingStorefrontReviews(true);
      setStorefrontReviewsError('');
      const { data, error } = await supabase.rpc('get_public_store_reviews', { p_store_id: storeId });
      if (error) throw error;
      if (!active) return;
      setStorefrontReviews((data || []) as PublicStoreReview[]);
    };
    loadPublicStoreReviews().catch((error: unknown) => {
      if (active) setStorefrontReviewsError(getErrorMessage(error, 'Unable to load store reviews.'));
    }).finally(() => {
      if (active) setIsLoadingStorefrontReviews(false);
    });
    return () => { active = false; };
  }, [isSupabaseConfigured, productDetail?.id, productDetail?.storeId, screen]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const storeIds = [...new Set([
      ...remoteProducts.map((product) => product.storeId).filter((storeId): storeId is string => Boolean(storeId)),
      ...(productDetail?.storeId ? [productDetail.storeId] : []),
    ])];
    if (!storeIds.length) {
      setStoreRatingSummaries({});
      setStoreRatingError('');
      return;
    }

    let active = true;
    const loadStoreRatingSummaries = async () => {
      setStoreRatingError('');
      const { data, error } = await supabase.rpc('get_public_store_rating_summaries', { p_store_ids: storeIds });
      if (error) throw error;
      if (!active) return;
      const summaries = (data || []) as PublicStoreRatingSummary[];
      setStoreRatingSummaries(Object.fromEntries(summaries.map((summary) => [
        summary.store_id,
        { average: Number(summary.average_rating), count: Number(summary.review_count) },
      ])));
    };
    loadStoreRatingSummaries().catch((error: unknown) => {
      if (active) {
        setStoreRatingError(getErrorMessage(error, 'Unable to load store ratings.'));
        console.error('Unable to load marketplace store rating summaries.', error);
      }
    });
    return () => { active = false; };
  }, [isSupabaseConfigured, productDetail?.storeId, remoteProducts]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const productIds = [...new Set([
      ...remoteProducts.map((product) => product.id).filter((productId): productId is string => Boolean(productId)),
      ...(productDetail?.id ? [productDetail.id] : []),
    ])];
    if (!productIds.length) {
      setProductRatingSummaries({});
      setProductRatingError('');
      return;
    }

    let active = true;
    const loadProductRatingSummaries = async () => {
      setProductRatingError('');
      const { data, error } = await supabase.rpc('get_public_product_rating_summaries', {
        p_product_ids: productIds,
      });
      if (error) throw error;
      if (!active) return;
      const summaries = (data || []) as PublicProductRatingSummary[];
      setProductRatingSummaries(Object.fromEntries(summaries.map((summary) => [
        summary.product_id,
        { average: Number(summary.average_rating), count: Number(summary.review_count) },
      ])));
    };
    loadProductRatingSummaries().catch((error: unknown) => {
      if (active) {
        setProductRatingError(getErrorMessage(error, 'Unable to load product ratings.'));
        console.error('Unable to load marketplace product rating summaries.', error);
      }
    });
    return () => { active = false; };
  }, [isSupabaseConfigured, productDetail?.id, remoteProducts]);

  useEffect(() => {
    const productId = productDetail?.id;
    if (screen !== 'productDetail' || !productId || !isSupabaseConfigured) {
      setProductReviews([]);
      setProductReviewsError('');
      return;
    }
    let active = true;
    const loadProductReviews = async () => {
      setProductReviewsError('');
      const { data, error } = await supabase.rpc('get_public_product_reviews', {
        p_product_id: productId,
      });
      if (error) throw error;
      if (active) setProductReviews((data || []) as PublicProductReview[]);
    };
    loadProductReviews().catch((error: unknown) => {
      if (active) setProductReviewsError(getErrorMessage(error, 'Unable to load product reviews.'));
    });
    return () => { active = false; };
  }, [isSupabaseConfigured, productDetail?.id, screen]);

  useEffect(() => {
    if (!isHydrated || role !== 'buyer' || !currentUserId || !isSupabaseConfigured) return;
    let active = true;
    const loadFavorites = async () => {
      const { data: favoriteRows, error: favoriteError } = await supabase
        .from('product_favorites')
        .select('product_id')
        .eq('buyer_id', currentUserId);
      if (favoriteError) throw favoriteError;
      const productIds = (favoriteRows || []).map((favorite) => favorite.product_id);
      const { data: productRows, error: productError } = productIds.length
        ? await supabase.from('products')
          .select('id, store_id, name, price, unit, category, image_url, description, stock_quantity, is_available, variant_options, stores(name, category)')
          .in('id', productIds)
        : { data: [], error: null };
      if (productError) throw productError;
      if (!active) return;
      const favoriteProducts = (productRows || []) as ProductWithStoreRow[];
      setSaved(favoriteProducts.map((product) => ({
        id: product.id,
        storeId: product.store_id,
        name: product.name,
        store: Array.isArray(product.stores) ? product.stores[0]?.name || 'Local seller' : product.stores?.name || 'Local seller',
        storeCategory: Array.isArray(product.stores) ? product.stores[0]?.category : product.stores?.category,
        price: `${formatCurrency(Number(product.price))} / ${product.unit}`,
        category: product.category,
        imageUrl: product.image_url || undefined,
        description: product.description || undefined,
        quantity: String(product.stock_quantity),
        unit: product.unit,
        variants: product.variant_options || [],
        isAvailable: product.is_available,
      })));
    };
    loadFavorites().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load saved products.'));
    });
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role]);

  useEffect(() => {
    if (!isHydrated || !currentUserId || !isSupabaseConfigured
      || !['dashboard', 'sellerDashboard', 'notifications', 'profile'].includes(screen)) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from('marketplace_alerts')
          .select('id, product_id, alert_type, message, read_at, created_at')
          .order('created_at', { ascending: false })
          .limit(30);
        if (error) throw error;
        if (active) setMarketplaceAlerts((data || []) as MarketplaceAlert[]);
      } catch (error: unknown) {
        if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load marketplace alerts.'));
      }
    })();
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, screen]);

  useEffect(() => {
    if (!isHydrated || role !== 'seller' || !sellerStoreId || !isSupabaseConfigured) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from('store_promos')
          .select('code, active')
          .eq('store_id', sellerStoreId)
          .maybeSingle();
        if (error) throw error;
        if (!active) return;
        setSellerPromoCode(data?.code || '');
        setSellerPromoActive(Boolean(data?.active));
      } catch (error: unknown) {
        if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load your promo code.'));
      }
    })();
    return () => { active = false; };
  }, [isHydrated, isSupabaseConfigured, role, sellerStoreId]);

  useEffect(() => {
    if (!isHydrated || role !== 'delivery' || !currentUserId || !isSupabaseConfigured || screen !== 'profile') return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from('profiles')
          .select('phone_number, rider_phone_sharing')
          .eq('id', currentUserId)
          .single();
        if (error) throw error;
        if (!active) return;
        setRiderPhone(data.phone_number || '');
        setRiderSharesPhone(Boolean(data.rider_phone_sharing));
      } catch (error: unknown) {
        if (active) setAuthError(getErrorMessage(error, 'Unable to load rider call settings.'));
      }
    })();
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    if (!isHydrated || role !== 'buyer' || !currentUserId || !isSupabaseConfigured) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from('product_stock_alerts')
          .select('product_id')
          .eq('buyer_id', currentUserId);
        if (error) throw error;
        if (active) setProductStockAlertIds(new Set((data || []).map((row) => row.product_id)));
      } catch (error: unknown) {
        if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load stock alert settings.'));
      }
    })();
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role]);

  useEffect(() => {
    if (screen !== 'orderChat' || !chatThreadId || !isSupabaseConfigured) return;
    let active = true;
    const loadMessages = async () => {
      setIsLoadingChat(true);
      setChatError('');
      const { data, error } = await supabase.from('order_rider_chat_messages')
        .select('id, thread_id, sender_id, message, created_at')
        .eq('thread_id', chatThreadId)
        .order('created_at', { ascending: true })
        .limit(200);
      if (error) throw error;
      if (active) {
        const loadedMessages = (data || []) as ChatMessage[];
        setChatMessages((current) => {
          const messagesById = new Map(loadedMessages.map((message) => [message.id, message]));
          current.forEach((message) => {
            if (!messagesById.has(message.id)) messagesById.set(message.id, message);
          });
          return [...messagesById.values()].sort((first, second) =>
            first.created_at.localeCompare(second.created_at),
          );
        });
      }
    };
    loadMessages().catch((error: unknown) => {
      if (active) setChatError(getErrorMessage(error, 'Unable to load this order chat.'));
    }).finally(() => {
      if (active) setIsLoadingChat(false);
    });
    const channel = supabase.channel(`order-chat-${chatThreadId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'order_rider_chat_messages',
        filter: `thread_id=eq.${chatThreadId}`,
      }, (payload) => {
        if (!active) return;
        const newMessage = payload.new as ChatMessage;
        setChatMessages((current) => current.some((message) => message.id === newMessage.id)
          ? current
          : [...current, newMessage]);
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' && active) setChatError('Live chat updates are temporarily unavailable. Reopen this chat to refresh.');
      });
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [chatThreadId, isSupabaseConfigured, screen]);

  useEffect(() => {
    if (screen !== 'supportChat' || !supportChatId || !isSupabaseConfigured) return;
    let active = true;
    const loadSupportChat = async () => {
      setIsLoadingSupportChat(true);
      setSupportChatError('');
      const [conversationResult, messagesResult] = await Promise.all([
        supabase.from('support_chat_conversations')
          .select('status')
          .eq('id', supportChatId)
          .single(),
        supabase.from('support_chat_messages')
          .select('id, conversation_id, sender_id, sender_type, body, created_at')
          .eq('conversation_id', supportChatId)
          .order('created_at', { ascending: true })
          .limit(200),
      ]);
      if (conversationResult.error) throw conversationResult.error;
      if (messagesResult.error) throw messagesResult.error;
      if (!active) return;
      setSupportChatStatus(conversationResult.data.status as 'open' | 'closed');
      setSupportChatMessages((current) => {
        const messagesById = new Map(
          ((messagesResult.data || []) as SupportChatMessage[]).map((message) => [message.id, message]),
        );
        current.filter((message) => message.conversation_id === supportChatId)
          .forEach((message) => messagesById.set(message.id, message));
        return [...messagesById.values()].sort((first, second) =>
          first.created_at.localeCompare(second.created_at),
        );
      });
    };
    void loadSupportChat().catch((error: unknown) => {
      if (active) setSupportChatError(getErrorMessage(error, 'Unable to load your support chat.'));
    }).finally(() => {
      if (active) setIsLoadingSupportChat(false);
    });

    const channel = supabase.channel(`support-chat-customer-${supportChatId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'support_chat_messages',
        filter: `conversation_id=eq.${supportChatId}`,
      }, (payload) => {
        if (!active) return;
        const newMessage = payload.new as SupportChatMessage;
        setSupportChatMessages((current) => current.some((message) => message.id === newMessage.id)
          ? current
          : [...current, newMessage]);
      })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'support_chat_conversations',
        filter: `id=eq.${supportChatId}`,
      }, (payload) => {
        if (active) setSupportChatStatus((payload.new as { status: 'open' | 'closed' }).status);
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' && active) {
          setSupportChatError('Live updates are temporarily unavailable. Reopen this chat to refresh.');
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [isSupabaseConfigured, screen, supportChatId]);

  useEffect(() => {
    if (!isHydrated || (role !== 'buyer' && role !== 'admin') || (screen !== 'orders' && screen !== 'dashboard' && screen !== 'tracking')) return;
    let active = true;
    const loadBuyerOrders = async () => {
      setIsLoadingOrders(true);
      setOrdersError('');
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) {
        setOrders([]);
        return;
      }

      type BuyerOrderRow = {
        id: string;
        assigned_delivery_id?: string | null;
        status: string;
        total: number | string;
        payment_method: string;
        payment_status: string;
        payment_simulated?: boolean;
        delivery_proof_path?: string | null;
        buyer_confirmed_at: string | null;
        delivery_address: string;
        delivery_latitude?: number | null;
        delivery_longitude?: number | null;
        delivery_date?: string;
        delivery_slot?: string;
        promo_code?: string | null;
        promo_discount?: number | string;
        created_at: string;
      };
      const withSimulatorColumn = () => {
        let query = supabase
          .from('orders')
          .select('id, assigned_delivery_id, status, total, payment_method, payment_status, payment_simulated, delivery_proof_path, buyer_confirmed_at, delivery_address, delivery_latitude, delivery_longitude, delivery_date, delivery_slot, promo_code, promo_discount, created_at')
          .order('created_at', { ascending: false });
        if (role === 'buyer') query = query.eq('buyer_id', userData.id);
        return query;
      };
      const withoutSimulatorColumn = () => {
        let query = supabase
          .from('orders')
          .select('id, status, total, payment_method, payment_status, buyer_confirmed_at, delivery_address, created_at')
          .order('created_at', { ascending: false });
        if (role === 'buyer') query = query.eq('buyer_id', userData.id);
        return query;
      };
      const initialOrderQuery = await withSimulatorColumn();
      let orderRows: BuyerOrderRow[] | null = initialOrderQuery.data;
      let orderError = initialOrderQuery.error;
      if (orderError && (orderError.message.includes('payment_simulated') || orderError.message.includes('delivery_proof_path')
        || orderError.message.includes('delivery_latitude') || orderError.message.includes('delivery_longitude')
        || orderError.message.includes('delivery_date') || orderError.message.includes('delivery_slot')
        || orderError.message.includes('promo_code') || orderError.message.includes('promo_discount')
        || orderError.message.includes('assigned_delivery_id'))
        && (orderError.code === '42703' || orderError.code === 'PGRST204')) {
        const fallback = await withoutSimulatorColumn();
        orderRows = fallback.data;
        orderError = fallback.error;
      }
      if (orderError) throw orderError;
      if (!active || !orderRows?.length) {
        if (active) setOrders([]);
        return;
      }

      const ids = orderRows.map((order) => order.id);
      const { data: itemRows, error: itemError } = await supabase
        .from('order_items')
        .select('id, order_id, product_id, quantity, unit_price, variant_id, variant_label, unit_snapshot, custom_quantity, blending_requested, blending_fee, blending_note')
        .in('order_id', ids);
      if (itemError) throw itemError;
      const { data: fulfillmentRows, error: fulfillmentError } = await supabase.rpc('get_buyer_delivery_fulfillments', {
        p_order_ids: ids,
      });
      if (fulfillmentError) throw fulfillmentError;
      const buyerFulfillmentRows = (fulfillmentRows || []) as Array<{
        order_id: string;
        id: string;
        market_area: string;
        pickup_details: string;
        rider_id: string | null;
        rider_name: string;
        recommended_fee: number | string;
        offered_fee: number | string | null;
        status: string;
      }>;
      const itemIds = (itemRows || []).map((item) => item.id);
      const [
        { data: substitutionRows, error: substitutionsError },
        { data: adjustmentPaymentRows, error: adjustmentPaymentsError },
        { data: reviewRows, error: reviewsError },
        { data: riderReviewRows, error: riderReviewsError },
        { data: productReviewRows, error: productReviewsError },
        { data: issueRows, error: issuesError },
      ] = await Promise.all([
        itemIds.length
          ? supabase.from('order_item_substitutions')
            .select('order_item_id, substitute_product_id, status, proposed_quantity, proposed_unit_price, price_difference, adjustment_payment_id')
            .in('order_item_id', itemIds)
          : Promise.resolve({ data: [], error: null }),
        itemIds.length
          ? supabase.from('order_adjustment_payments').select('id, order_item_id, amount, status').in('order_item_id', itemIds).order('created_at', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        supabase.from('store_reviews').select('order_id, store_id, rating, review').in('order_id', ids),
        supabase.from('rider_reviews').select('order_id, rating, review').in('order_id', ids),
        supabase.from('product_reviews').select('order_id, order_item_id, rating, review').in('order_id', ids),
        supabase.from('order_issues').select('id, order_id, issue_type, description, status, admin_note, created_at').in('order_id', ids).order('created_at', { ascending: false }),
      ]);
      if (substitutionsError) throw substitutionsError;
      if (adjustmentPaymentsError) throw adjustmentPaymentsError;
      if (reviewsError) throw reviewsError;
      if (riderReviewsError) throw riderReviewsError;
      if (productReviewsError) throw productReviewsError;
      if (issuesError) throw issuesError;
      const substitutionByItemId = new Map((substitutionRows || []).map((offer) => [offer.order_item_id, offer]));
      const adjustmentPaymentByItemId = new Map((adjustmentPaymentRows || []).map((payment) => [payment.order_item_id, payment]));
      const productIds = [...new Set([
        ...(itemRows || []).map((item) => item.product_id),
        ...(substitutionRows || []).map((offer) => offer.substitute_product_id),
      ])];
      const { data: productRows, error: productError } = productIds.length
        ? await supabase.from('products').select('id, name, price, unit, category, image_url, store_id').in('id', productIds)
        : { data: [], error: null };
      if (productError) throw productError;
      const storeIds = [...new Set((productRows || []).map((product) => product.store_id))];
      const { data: storeRows, error: storeError } = storeIds.length
        ? await supabase.from('stores').select('id, name').in('id', storeIds)
        : { data: [], error: null };
      if (storeError) throw storeError;
      if (!active) return;

      const productsById = new Map((productRows || []).map((product) => [product.id, product]));
      const storesById = new Map((storeRows || []).map((store) => [store.id, store.name]));
      const riderReviewsByOrderId = new Map((riderReviewRows || []).map((review) => [review.order_id, review]));
      const ordersWithProof = await Promise.all(orderRows.map(async (order) => {
        const proofPath = 'delivery_proof_path' in order ? order.delivery_proof_path : null;
        let deliveryProofUrl: string | undefined;
        if (proofPath) {
          const { data: signedUrl, error: signedUrlError } = await supabase.storage
            .from('delivery-proofs')
            .createSignedUrl(proofPath, 3600);
          if (signedUrlError) throw signedUrlError;
          deliveryProofUrl = signedUrl.signedUrl;
        }
        const riderReview = riderReviewsByOrderId.get(order.id);
        return {
        id: order.id,
        dbId: order.id,
        assignedDeliveryId: order.assigned_delivery_id || null,
        status: order.status,
        total: Number(order.total),
        paymentMethod: order.payment_method,
        paymentStatus: order.payment_status,
        paymentSimulated: 'payment_simulated' in order && order.payment_simulated === true,
        deliveryProofUrl,
        buyerConfirmedAt: order.buyer_confirmed_at,
        deliveryAddress: order.delivery_address,
        deliveryLatitude: order.delivery_latitude ?? null,
        deliveryLongitude: order.delivery_longitude ?? null,
        deliveryDate: order.delivery_date || getLagosDate(),
        deliverySlot: order.delivery_slot || 'flexible',
        promoCode: order.promo_code || null,
        promoDiscount: Number(order.promo_discount || 0),
        deliveryFulfillments: buyerFulfillmentRows
          .filter((fulfillment) => fulfillment.order_id === order.id)
          .map((fulfillment) => ({
            orderId: fulfillment.order_id,
            id: fulfillment.id,
            marketArea: fulfillment.market_area,
            pickupDetails: fulfillment.pickup_details,
            riderId: fulfillment.rider_id,
            riderName: fulfillment.rider_name || '',
            recommendedFee: Number(fulfillment.recommended_fee),
            offeredFee: fulfillment.offered_fee === null ? null : Number(fulfillment.offered_fee),
            status: fulfillment.status,
          })),
        createdAt: order.created_at,
        items: (itemRows || []).filter((item) => item.order_id === order.id).map((item) => {
          const product = productsById.get(item.product_id);
          const offer = substitutionByItemId.get(item.id);
          const substitute = offer ? productsById.get(offer.substitute_product_id) : undefined;
          const substituteStore = substitute ? storesById.get(substitute.store_id) || 'Local seller' : '';
          return {
            id: item.product_id,
            orderItemId: item.id,
            orderVariantId: item.variant_id || undefined,
            orderVariantLabel: item.variant_label || undefined,
            orderCustomQuantity: item.custom_quantity === true,
            blendingRequested: item.blending_requested === true,
            blendingFeeApplied: Number(item.blending_fee || 0),
            blendingNote: item.blending_note || '',
            storeId: product?.store_id,
            name: `${product?.name || 'Product no longer available'}${item.variant_label ? ` · ${item.variant_label}` : ''}`,
            store: product ? storesById.get(product.store_id) || 'Local seller' : '',
            price: `${formatCurrency(Number(item.unit_price))} / ${item.unit_snapshot || product?.unit || 'item'} · Qty ${item.quantity}`,
            category: product?.category || 'General',
            imageUrl: product?.image_url || undefined,
            quantity: String(item.quantity),
            unit: item.unit_snapshot || product?.unit || 'item',
            substitutionOffer: offer && substitute ? {
              status: offer.status,
              quantity: Number(offer.proposed_quantity ?? item.quantity),
              unitPrice: Number(offer.proposed_unit_price ?? substitute.price),
              priceDifference: Number(offer.price_difference || 0),
              paymentId: offer.adjustment_payment_id || null,
              paymentStatus: adjustmentPaymentByItemId.get(item.id)?.status || null,
              product: {
                id: substitute.id,
                storeId: substitute.store_id,
                name: substitute.name,
                store: substituteStore,
                price: `${formatCurrency(Number(offer.proposed_unit_price ?? substitute.price))} / ${substitute.unit}`,
                category: substitute.category,
                imageUrl: substitute.image_url || undefined,
                quantity: String(offer.proposed_quantity ?? item.quantity),
                unit: substitute.unit,
              },
            } : undefined,
          };
        }),
        reviews: (reviewRows || []).filter((review) => review.order_id === order.id).map((review) => ({
          storeId: review.store_id,
          rating: Number(review.rating),
          review: review.review,
        })),
        riderReview: riderReview
          ? { rating: Number(riderReview.rating), review: riderReview.review }
          : null,
        productReviews: (productReviewRows || []).filter((review) => review.order_id === order.id).map((review) => ({
          orderItemId: review.order_item_id,
          rating: Number(review.rating),
          review: review.review,
        })),
        issues: (issueRows || []).filter((issue) => issue.order_id === order.id).map((issue) => ({
          id: issue.id,
          issueType: issue.issue_type,
          description: issue.description,
          status: issue.status,
          adminNote: issue.admin_note,
          createdAt: issue.created_at,
        })),
      };
      }));
      if (active) setOrders(ordersWithProof);
    };

    loadBuyerOrders().catch((error: unknown) => {
      if (active) setOrdersError(getErrorMessage(error, 'Unable to load your orders.'));
    }).finally(() => {
      if (active) setIsLoadingOrders(false);
    });
    return () => { active = false; };
  }, [isHydrated, role, screen, ordersRefreshKey]);

  useEffect(() => {
    if (!isHydrated || !currentUserId || role !== 'buyer' || !isSupabaseConfigured
      || (screen !== 'orders' && screen !== 'tracking')) return;
    const channel = supabase.channel(`delivery-fees-${currentUserId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'order_delivery_fulfillments',
      }, () => setOrdersRefreshKey((current) => current + 1))
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR') {
          setOrdersError('Live delivery-fee updates are temporarily unavailable. Reopen orders to refresh.');
        }
      });
    return () => { void supabase.removeChannel(channel); };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    if (role !== 'seller' || !isSupabaseConfigured || screen !== 'sellerDashboard') return;
    let active = true;
    const loadSellerInventory = async () => {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in to load your store inventory.');
      const { data: store, error: storeError } = await supabase.from('stores').select('id, name, market_area, pickup_details').eq('owner_id', userData.id).order('created_at', { ascending: true }).limit(1).maybeSingle();
      if (storeError) throw storeError;
      if (!store) {
        setInventory([]);
        setSellerStoreId(null);
        setStoreVerificationStatus('unverified');
        setDashboardNotice('Set up your store to add and manage listings.');
        return;
      }
      const { data: verification, error: verificationError } = await supabase
        .from('public_store_verification_status')
        .select('status')
        .eq('store_id', store.id)
        .maybeSingle();
      if (verificationError) throw verificationError;
      const { data, error } = await supabase.from('products')
        .select('id, name, price, unit, category, image_url, description, stock_quantity, is_available, variant_options, blending_available, blending_fee, price_updated_at')
        .eq('store_id', store.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      if (!active) return;
      setStoreName(store.name);
      setSellerStoreId(store.id);
      setStoreVerificationStatus(verification?.status || 'unverified');
      setStoreArea(store.market_area || '');
      setPickupDetails(store.pickup_details || '');
      setInventory((data || []).map((product) => ({
        id: product.id,
        name: product.name,
        store: store.name,
        price: `${formatCurrency(Number(product.price))} / ${product.unit}`,
        category: product.category,
        imageUrl: product.image_url || undefined,
        description: product.description || undefined,
        quantity: String(product.stock_quantity),
        unit: product.unit,
        variants: product.variant_options || [],
        isAvailable: product.is_available,
        priceUpdatedAt: product.price_updated_at,
        blendingAvailable: product.blending_available,
        blendingFee: Number(product.blending_fee || 0),
      })));
    };
    loadSellerInventory().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load store inventory.'));
    });
    return () => { active = false; };
  }, [role, screen, isSupabaseConfigured]);

  useEffect(() => {
    if (!isHydrated || role !== 'seller' || !isSupabaseConfigured || screen !== 'sellerDashboard') return;
    let active = true;
    const loadInventoryAnalytics = async () => {
      const { data, error } = await supabase.rpc('get_seller_inventory_analytics');
      if (error) throw error;
      if (active) setInventoryAnalytics((data || []) as InventoryAnalytics[]);
    };
    loadInventoryAnalytics().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load inventory sales analytics.'));
    });
    return () => { active = false; };
  }, [isHydrated, role, screen, isSupabaseConfigured]);

  useEffect(() => {
    if (!isHydrated || role !== 'delivery' || !isSupabaseConfigured || screen !== 'deliveryDashboard') return;
    let active = true;
    const loadRiderHistory = async () => {
      const { data, error } = await supabase.rpc('get_my_delivery_history');
      if (error) throw error;
      if (active) setRiderHistory((data || []) as RiderHistoryItem[]);
    };
    loadRiderHistory().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load completed delivery history.'));
    });
    return () => { active = false; };
  }, [isHydrated, role, screen, isSupabaseConfigured]);

  useEffect(() => {
    if (role !== 'seller' || !isSupabaseConfigured || screen !== 'sellerDashboard') return;
    let active = true;
    const loadSellerOrders = async () => {
      const { data, error } = await supabase.rpc('get_seller_dashboard_orders');
      if (error) throw error;
      if (!active || !data) return;
      const rows = data as SellerDashboardOrderRow[];
      const orderIds = rows.map((order) => order.order_id);
      const { data: slotRows, error: slotsError } = orderIds.length
        ? await supabase.rpc('get_order_delivery_slots', { p_order_ids: orderIds })
        : { data: [], error: null };
      if (slotsError) throw slotsError;
      const deliverySlots = new Map<string, string>(
        ((slotRows || []) as Array<{ order_id: string; delivery_slot: string }>)
          .map((row) => [row.order_id, row.delivery_slot]),
      );
      const { data: dateRows, error: datesError } = orderIds.length
        ? await supabase.from('orders').select('id, delivery_date').in('id', orderIds)
        : { data: [], error: null };
      if (datesError) throw datesError;
      const deliveryDates = new Map<string, string>(
        ((dateRows || []) as Array<{ id: string; delivery_date: string }>).map((row) => [row.id, row.delivery_date]),
      );
      const { data: promoRows, error: promosError } = orderIds.length
        ? await supabase.rpc('get_order_seller_promo_details', { p_order_ids: orderIds })
        : { data: [], error: null };
      if (promosError) throw promosError;
      const sellerPromos = new Map(
        ((promoRows || []) as Array<{ order_id: string; promo_code: string | null; promo_discount: number | string }>)
          .map((row) => [row.order_id, { code: row.promo_code, discount: Number(row.promo_discount) }]),
      );
      const { data: itemRows, error: itemError } = orderIds.length
        ? await supabase.from('order_items')        .select('id, order_id, product_id, quantity, unit_price, variant_id, variant_label, unit_snapshot, custom_quantity, blending_requested, blending_fee, blending_note').in('order_id', orderIds)
        : { data: [], error: null };
      if (itemError) throw itemError;
      const itemIds = (itemRows || []).map((item) => item.id);
      const [
        { data: products, error: productsError },
        { data: offers, error: offersError },
      ] = await Promise.all([
        itemRows?.length
          ? supabase.from('products').select('id, name, unit').in('id', itemRows.map((item) => item.product_id))
          : Promise.resolve({ data: [], error: null }),
        itemIds.length
          ? supabase.from('order_item_substitutions').select('order_item_id, status').in('order_item_id', itemIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (productsError) throw productsError;
      if (offersError) throw offersError;
      if (!active) return;
      const productNames = new Map((products || []).map((product) => [product.id, product.name]));
      const productUnits = new Map((products || []).map((product) => [product.id, product.unit]));
      const offerStatuses = new Map((offers || []).map((offer) => [offer.order_item_id, offer.status]));
      const mapped = rows.map((order) => ({
        dbId: order.order_id,
        id: `Order #${order.order_id.slice(0, 6)}`,
        items: order.items_summary ? order.items_summary.split('\n') : [],
        orderItems: (itemRows || []).filter((item) => item.order_id === order.order_id).map((item) => ({
          id: item.id,
          productId: item.product_id,
          name: `${productNames.get(item.product_id) || 'Product'}${item.variant_label ? ` · ${item.variant_label}` : ''}`,
          unit: item.unit_snapshot || productUnits.get(item.product_id) || 'item',
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price),
          variantId: item.variant_id || null,
          blendingRequested: item.blending_requested === true,
          blendingFee: Number(item.blending_fee || 0),
          blendingNote: item.blending_note || '',
          substitutionStatus: offerStatuses.get(item.id),
        })),
        status: order.status,
        deliveryAddress: order.delivery_address,
        deliveryDate: deliveryDates.get(order.order_id) || getLagosDate(),
        deliverySlot: deliverySlots.get(order.order_id) || 'flexible',
        promoCode: sellerPromos.get(order.order_id)?.code || null,
        promoDiscount: sellerPromos.get(order.order_id)?.discount || 0,
        total: Number(order.total),
        assignedDeliveryId: order.assigned_delivery_id,
      }));
      setSellerOrders(mapped);
      if (sellerStoreId) {
        const { data: reviews, error: reviewsError } = await supabase
          .from('store_reviews')
          .select('rating, review, created_at')
          .eq('store_id', sellerStoreId)
          .order('created_at', { ascending: false })
          .limit(10);
        if (reviewsError) throw reviewsError;
        if (active) setSellerReviews(reviews || []);
      }
    };
    loadSellerOrders().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load seller orders.'));
    });
    return () => { active = false; };
  }, [role, screen, isSupabaseConfigured, sellerStoreId]);

  useEffect(() => {
    if (role !== 'admin' || !isSupabaseConfigured || screen !== 'adminDashboard') return;
    let active = true;
    const loadAdminDashboard = async () => {
      setIsLoadingAdminSnapshot(true);
      setDashboardNotice('');
      const { data, error } = await supabase.rpc('get_admin_dashboard_snapshot');
      if (error) throw error;
      const [
        { data: requests, error: requestsError },
        { data: riderRequests, error: riderRequestsError },
        { data: issues, error: issuesError },
        { data: cancellationRows, error: cancellationsError },
        { data: refundRows, error: refundsError },
      ] = await Promise.all([
        supabase.rpc('get_store_verification_queue'),
        supabase.rpc('get_rider_verification_queue'),
        supabase.from('order_issues').select('id, order_id, buyer_id, issue_type, description, status, admin_note, created_at').order('created_at', { ascending: false }).limit(100),
        supabase.from('order_cancellation_requests')
          .select('id, order_id, buyer_id, reason, status, admin_note, created_at')
          .order('created_at', { ascending: false }).limit(100),
        supabase.from('order_refunds')
          .select('id, order_id, buyer_id, amount, status, provider_reference, admin_note, created_at')
          .order('created_at', { ascending: false }).limit(100),
      ]);
      if (requestsError) throw requestsError;
      if (riderRequestsError) throw riderRequestsError;
      if (issuesError) throw issuesError;
      if (cancellationsError) throw cancellationsError;
      if (refundsError) throw refundsError;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('The admin dashboard returned an invalid marketplace snapshot.');
      }
      const snapshot = data as unknown as AdminDashboardSnapshot;
      if (!snapshot.metrics || !Array.isArray(snapshot.orders) || !Array.isArray(snapshot.stores)
        || !Array.isArray(snapshot.products) || !Array.isArray(snapshot.users)
        || !Array.isArray(snapshot.delivery_partners)) {
        throw new Error('The admin dashboard data is incomplete. Check the Supabase admin migration.');
      }
      const createDocumentUrl = async (path: string | null) => {
        if (!path) return undefined;
        const { data: signedUrl, error: signedUrlError } = await supabase.storage
          .from('verification-documents')
          .createSignedUrl(path, 600);
        if (signedUrlError) throw signedUrlError;
        return signedUrl.signedUrl;
      };
      const signedStoreRequests = await Promise.all(((requests || []) as StoreVerificationRequest[]).map(async (request) => {
        const [storefront, sellerId] = await Promise.all([
          createDocumentUrl(request.storefront_photo_path),
          createDocumentUrl(request.seller_id_path),
        ]);
        return {
          ...request,
          storefront_photo_url: storefront,
          seller_id_url: sellerId,
        };
      }));
      const signedRiderRequests = await Promise.all(((riderRequests || []) as RiderVerificationRequest[]).map(async (request) => {
        const [plate, roadworthiness, license] = await Promise.all([
          createDocumentUrl(request.plate_photo_path),
          createDocumentUrl(request.roadworthiness_photo_path),
          createDocumentUrl(request.driver_license_photo_path),
        ]);
        return {
          ...request,
          plate_photo_url: plate,
          roadworthiness_photo_url: roadworthiness,
          driver_license_photo_url: license,
        };
      }));
      if (!active) return;
      setAdminSnapshot(snapshot);
      setVerificationRequests(signedStoreRequests);
      setRiderVerificationRequests(signedRiderRequests);
      setAdminIssues((issues || []) as AdminIssue[]);
      setAdminCancellationRequests((cancellationRows || []) as CancellationRequest[]);
      setAdminRefundRequests((refundRows || []) as RefundRequest[]);
    };
    loadAdminDashboard().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load marketplace dashboard.'));
    }).finally(() => {
      if (active) setIsLoadingAdminSnapshot(false);
    });
    return () => { active = false; };
  }, [role, screen, isSupabaseConfigured, adminRefreshKey]);

  useEffect(() => {
    if (role !== 'delivery' || !isSupabaseConfigured || screen !== 'deliveryDashboard') return;
    let active = true;
    const loadDeliveryDashboard = async () => {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in to view delivery jobs.');
      const { data: partner, error: partnerError } = await supabase.from('delivery_partners')
        .select('is_available, vehicle_type')
        .eq('id', userData.id)
        .maybeSingle();
      if (partnerError) throw partnerError;
      setDeliveryStatus(partner?.is_available ? 'Available' : 'Offline');
      setVehicle(partner?.vehicle_type || '');
      const { data: verificationRows, error: verificationError } = await supabase.rpc('get_rider_verification_status');
      if (verificationError) throw verificationError;
      const riderVerification = verificationRows?.[0];
      setRiderVerificationStatus(riderVerification?.status || 'unverified');
      setRiderPlateNumber(riderVerification?.plate_number || '');
      const [
        { data: legacyData, error: legacyError },
        { data: assignedData, error: assignedError },
        { data: paymentRows, error: paymentError },
      ] = await Promise.all([
        supabase.rpc('get_delivery_dashboard'),
        supabase.rpc('get_assigned_delivery_fulfillments'),
        supabase.rpc('get_delivery_payment_details'),
      ]);
      if (legacyError) throw legacyError;
      if (assignedError) throw assignedError;
      if (paymentError) throw paymentError;
      const { data: remittanceData, error: remittanceError } = await supabase.rpc('get_my_cod_remittances');
      if (remittanceError) throw remittanceError;
      const { data: collectionData, error: collectionError } = await supabase.rpc('get_cod_collection_account');
      if (collectionError) throw collectionError;
      const { data: payoutSummaryData, error: payoutSummaryError } = await supabase.rpc('get_my_rider_payout_summary');
      if (payoutSummaryError) throw payoutSummaryError;
      if (!active) return;
      const assignedFulfillmentRows = (assignedData || []) as DeliveryDashboardRow[];
      const assignedOrderIds = new Set(assignedFulfillmentRows.map((order) => order.order_id).filter(Boolean));
      const legacyRows = ((legacyData || []) as DeliveryDashboardRow[])
        .filter((order) => !assignedOrderIds.has(order.id))
        .map((order) => ({ ...order, order_id: order.id }));
      const deliveryOrderRows = [
        ...legacyRows,
        ...assignedFulfillmentRows.map((order) => ({
          ...order,
          id: order.fulfillment_id || order.id,
          order_id: order.order_id || order.id,
        })),
      ];
      const orderIds = [...new Set(deliveryOrderRows.map((order) => order.order_id || order.id))];
      const { data: slotRows, error: slotsError } = deliveryOrderRows.length
        ? await supabase.rpc('get_order_delivery_slots', { p_order_ids: orderIds })
        : { data: [], error: null };
      if (slotsError) throw slotsError;
      const deliverySlots = new Map<string, string>(
        ((slotRows || []) as Array<{ order_id: string; delivery_slot: string }>)
          .map((row) => [row.order_id, row.delivery_slot]),
      );
      const { data: deliveryDateRows, error: deliveryDatesError } = deliveryOrderRows.length
        ? await supabase.from('orders').select('id, delivery_date').in('id', orderIds)
        : { data: [], error: null };
      if (deliveryDatesError) throw deliveryDatesError;
      const deliveryDates = new Map<string, string>(
        ((deliveryDateRows || []) as Array<{ id: string; delivery_date: string }>).map((row) => [row.id, row.delivery_date]),
      );
      const paymentByOrderId = new Map(
        ((paymentRows || []) as DeliveryPaymentRow[]).map((payment) => [payment.id, payment]),
      );
      const jobs: DeliveryOrder[] = deliveryOrderRows.map((order) => ({
        id: order.id,
        orderId: order.order_id || order.id,
        fulfillmentId: order.fulfillment_id || null,
        primaryRiderId: order.primary_rider_id || order.assigned_delivery_id,
        status: order.fulfillment_status || order.status,
        deliveryAddress: order.delivery_address,
        deliveryDate: order.delivery_date || deliveryDates.get(order.order_id || order.id) || getLagosDate(),
        deliverySlot: order.delivery_slot || deliverySlots.get(order.order_id || order.id) || 'flexible',
        total: Number(order.total),
        paymentMethod: order.payment_method || paymentByOrderId.get(order.order_id || order.id)?.payment_method || 'unknown',
        paymentStatus: order.payment_status || paymentByOrderId.get(order.order_id || order.id)?.payment_status || 'not_required',
        paymentSimulated: order.payment_simulated === true || paymentByOrderId.get(order.order_id || order.id)?.payment_simulated === true,
        assignedToCurrent: order.assigned_delivery_id === userData.id,
        buyerName: order.buyer_name || 'Buyer',
        buyerDirections: order.buyer_directions || '',
        pickupDetails: order.pickup_details || 'Pickup details unavailable',
        itemsSummary: order.items_summary || 'Order items unavailable',
        marketArea: order.market_area || '',
        deliveryFee: Number(order.delivery_fee || 0),
        updatedAt: order.updated_at,
      }));
      setDeliveryOrders(jobs);
      setRiderRemittances(Object.fromEntries(
        ((remittanceData || []) as RiderRemittance[]).map((remittance) => [
          remittance.order_id,
          { ...remittance, expected_amount: Number(remittance.expected_amount) },
        ]),
      ));
      setCollectionAccount(collectionData?.[0] || null);
      const payoutSummary = payoutSummaryData?.[0];
      setRiderPayoutSummary(payoutSummary ? {
        earned_today: Number(payoutSummary.earned_today),
        awaiting_reconciliation: Number(payoutSummary.awaiting_reconciliation),
        ready_for_payout: Number(payoutSummary.ready_for_payout),
        paid_to_date: Number(payoutSummary.paid_to_date),
        transfer_processing: Number(payoutSummary.transfer_processing),
      } : {
        earned_today: 0,
        awaiting_reconciliation: 0,
        ready_for_payout: 0,
        paid_to_date: 0,
        transfer_processing: 0,
      });
    };
    loadDeliveryDashboard().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load delivery jobs.'));
    });
    return () => { active = false; };
  }, [role, screen, isSupabaseConfigured, deliveryDashboardRefreshKey]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || !currentUserId || screen !== 'profile' || !['seller', 'delivery'].includes(role || '')) return;
    let active = true;
    const loadPayoutAccount = async () => {
      const [accountResult, historyResult] = await Promise.all([
        supabase.rpc('get_my_payout_account_details'),
        supabase.rpc('get_my_payout_history'),
      ]);
      if (accountResult.error) throw accountResult.error;
      if (historyResult.error) throw historyResult.error;
      if (!active) return;
      const account = accountResult.data?.[0];
      setPayoutBankName(account?.bank_name || '');
      setPayoutBankCode(account?.bank_code || '');
      setPayoutAccountName(account?.account_name || '');
      setPayoutAccountNumber(account?.account_number || '');
      setPayoutHistory(((historyResult.data || []) as PayoutHistoryItem[]).map((item) => ({
        ...item,
        amount: Number(item.amount),
      })));
    };
    loadPayoutAccount().catch((error: unknown) => {
      if (active) setAuthError(getErrorMessage(error, 'Unable to load payout bank details.'));
    });
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || !currentUserId
      || screen !== 'profile' || !['seller', 'delivery'].includes(role || '')
      || !payoutBankCode || !/^\d{10}$/.test(payoutAccountNumber)) return;
    let active = true;
    const lookupTimer = setTimeout(async () => {
      setIsVerifyingPayoutAccount(true);
      setAuthError('');
      try {
        const { data, error } = await supabase.functions.invoke('monnify-rider-payout', {
          body: {
            action: 'validate_account',
            account_number: payoutAccountNumber,
            bank_code: payoutBankCode,
          },
        });
        if (error) throw error;
        const verifiedName = data?.account_name;
        if (typeof verifiedName !== 'string' || !verifiedName.trim()) {
          throw new Error('Monnify could not verify this bank account.');
        }
        if (active) setPayoutAccountName(verifiedName);
      } catch (error: unknown) {
        if (active) setAuthError(await getFunctionErrorMessage(error, 'Monnify could not verify this bank account. Check the bank and account number.'));
      } finally {
        if (active) setIsVerifyingPayoutAccount(false);
      }
    }, 500);
    return () => {
      active = false;
      clearTimeout(lookupTimer);
    };
  }, [currentUserId, isHydrated, isSupabaseConfigured, payoutAccountNumber, payoutBankCode, role, screen]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || !currentUserId || role !== 'seller' || screen !== 'sellerDashboard') return;
    let active = true;
    const loadSellerPayoutSummary = async () => {
      const { data, error } = await supabase.rpc('get_my_seller_payout_summary');
      if (error) throw error;
      if (!active) return;
      const summary = data?.[0];
      setSellerPayoutSummary(summary ? {
        awaiting_reconciliation: Number(summary.awaiting_reconciliation),
        ready_for_payout: Number(summary.ready_for_payout),
        paid_to_date: Number(summary.paid_to_date),
      } : { awaiting_reconciliation: 0, ready_for_payout: 0, paid_to_date: 0 });
    };
    loadSellerPayoutSummary().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load seller payout balance.'));
    });
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || !currentUserId || role !== 'seller' || screen !== 'sellerDashboard') return;
    let active = true;
    setSellerMonnifySettlements([]);
    const loadSellerMonnifySettlements = async () => {
      const { data, error } = await supabase.rpc('get_my_monnify_seller_settlements');
      if (error) throw error;
      if (!active) return;
      setSellerMonnifySettlements(((data || []) as SellerMonnifySettlement[]).map((item) => ({
        ...item,
        amount: Number(item.amount),
      })));
    };
    loadSellerMonnifySettlements().catch((error: unknown) => {
      if (active) setDashboardNotice(getErrorMessage(error, 'Unable to load Monnify seller settlements.'));
    });
    return () => { active = false; };
  }, [currentUserId, isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    const activeOrders = deliveryOrders.filter((order) =>
      order.assignedToCurrent && order.status === 'out_for_delivery',
    );
    if (!isHydrated || role !== 'delivery' || screen !== 'deliveryDashboard' || activeOrders.length === 0) return;

    let active = true;
    let locationSubscription: Location.LocationSubscription | null = null;
    const startLocationSharing = async () => {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in before sharing your delivery location.');
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        throw new Error('Location permission is needed to share your position during an active delivery.');
      }

      locationSubscription = await Location.watchPositionAsync({
        accuracy: Location.Accuracy.High,
        timeInterval: 3000,
        distanceInterval: 5,
      }, (position) => {
        const currentLocation = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy_m: position.coords.accuracy,
          updated_at: new Date(position.timestamp).toISOString(),
        };
        void Promise.all(activeOrders.map(async (order) => {
          const { error } = await supabase.from('delivery_order_locations').upsert({
            order_id: order.id,
            rider_id: userData.id,
            ...currentLocation,
          });
          if (error) throw error;
        })).catch((error: unknown) => {
          if (!active) return;
          console.error('Unable to publish active delivery location.', error);
          setDashboardNotice(getDeliveryLocationError(error));
        });
      });
    };

    startLocationSharing().catch((error: unknown) => {
      if (!active) return;
      console.error('Unable to start active delivery location sharing.', error);
      setDashboardNotice(getDeliveryLocationError(error));
    });

    return () => {
      active = false;
      locationSubscription?.remove();
    };
  }, [deliveryOrders, isHydrated, isSupabaseConfigured, role, screen]);

  useEffect(() => {
    if (!isHydrated || !isSupabaseConfigured || role !== 'buyer' || screen !== 'tracking' || !selectedOrder) return;
    if (selectedOrder.status !== 'out_for_delivery') {
      setRiderLocation(null);
      return;
    }

    let active = true;
    const applyLocation = (row: { latitude: number; longitude: number; accuracy_m: number | null; updated_at: string } | null) => {
      if (!row) {
        setRiderLocation(null);
        return;
      }
      setRiderLocation({
        latitude: row.latitude,
        longitude: row.longitude,
        accuracy: row.accuracy_m,
        updatedAt: row.updated_at,
      });
    };

    void (async () => {
      try {
        const { data, error } = await supabase.from('delivery_order_locations')
          .select('latitude, longitude, accuracy_m, updated_at')
          .eq('order_id', selectedOrder.id)
          .maybeSingle();
        if (error) throw error;
        if (active) applyLocation(data);
      } catch (error: unknown) {
        if (active) setOrdersError(getErrorMessage(error, 'Unable to load the rider location.'));
      }
    })();

    const channel = supabase.channel(`delivery-location-${selectedOrder.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'delivery_order_locations',
        filter: `order_id=eq.${selectedOrder.id}`,
      }, (payload) => {
        if (!active) return;
        if (payload.eventType === 'DELETE') {
          applyLocation(null);
          return;
        }
        applyLocation(payload.new as { latitude: number; longitude: number; accuracy_m: number | null; updated_at: string });
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' && active) {
          setOrdersError('Live rider updates are temporarily unavailable.');
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [isHydrated, isSupabaseConfigured, role, screen, selectedOrder?.id, selectedOrder?.status]);

  const clearSignedInState = (accountDeleted = false) => {
    setRole(null);
    setCurrentUserId(null);
    setNotifications([]);
    setName('');
    setFirstName('');
    setSurname('');
    setPayoutHistory([]);
    setPayoutBankName('');
    setPayoutBankCode('');
    setPayoutAccountName('');
    setPayoutAccountNumber('');
    setCollectionAccount(null);
    setProfilePhotoPath(null);
    setProfilePhotoVersion(0);
    setEmail('');
    setNinNumber('');
    setNinConsent(false);
    setLocation('');
    setArea('');
    setDirections('');
    setStoreName('');
    setStoreCategory('');
    setStoreArea('');
    setPickupDetails('');
    setStoreDescription('');
    setServiceArea('');
    setVehicle('');
    setSaved([]);
    setCart([]);
    setSelectedCartKeys(new Set());
    setOrders([]);
    setInventory([]);
    setSellerOrders([]);
    setIsEditingProfile(false);
    setIsEditingProfileName(false);
    setNinVerificationStatus('unverified');
    setProfileNameBeforeEdit('');
    setAuthError('');
    setBiometricEnabled(false);
    if (accountDeleted) setHasRegisteredAccount(false);
    setScreen(accountDeleted || !hasRegisteredAccount ? 'welcome' : 'signin');
  };

  const handleSignOut = async () => {
    try {
      await AsyncStorage.removeItem('getbuy-state');
      if (isSupabaseConfigured) {
        const userData = await getCurrentAuthenticatedUser().catch((error: unknown) => {
          console.warn('Unable to verify the current user before cleaning up push tokens.', error);
          return null;
        });
        if (userData) {
          const { error: tokenError } = await supabase.from('notification_push_tokens')
            .delete()
            .eq('user_id', userData.id);
          if (tokenError) console.warn('Unable to remove push tokens while signing out.', tokenError);
          if (Platform.OS === 'web' && 'serviceWorker' in navigator && 'PushManager' in window) {
            try {
              const registration = await navigator.serviceWorker.getRegistration('/');
              const subscription = await registration?.pushManager.getSubscription();
              if (subscription) {
                const { error: webPushError } = await supabase.functions.invoke('web-push-subscription', {
                  body: { action: 'unsubscribe', endpoint: subscription.endpoint },
                });
                if (webPushError) throw webPushError;
                await subscription.unsubscribe();
              }
            } catch (error: unknown) {
              console.warn('Unable to remove the browser push subscription while signing out.', error);
            }
          }
        }
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      }
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to sign out completely.'));
    }
    clearSignedInState();
  };

  const deleteMyAccount = async () => {
    setAuthError('');
    if (!isSupabaseConfigured) {
      setAuthError('Account deletion requires a secure connection to GetBuy.');
      return;
    }

    setIsDeletingAccount(true);
    try {
      const { data, error } = await supabase.functions.invoke<{
        deleted?: boolean;
        cleanupPending?: boolean;
        message?: string;
      }>('delete-account', { body: { confirm: true } });
      let partialDeletionMessage = '';
      if (error) {
        let message = getErrorMessage(error, 'Unable to delete your account.');
        const context = typeof error === 'object' && error !== null && 'context' in error
          ? (error as { context?: unknown }).context
          : null;
        if (context instanceof Response) {
          try {
            const responseBody = await context.clone().json() as {
              error?: unknown;
              accountAnonymized?: unknown;
              signInDisabled?: unknown;
            };
            if (typeof responseBody.error === 'string') message = responseBody.error;
            if (responseBody.accountAnonymized === true) {
              partialDeletionMessage = `${message} ${responseBody.signInDisabled === true
                ? 'Sign-in has been disabled while support completes the deletion.'
                : 'Do not sign in again until support confirms deletion.'}`;
            }
          } catch {
            message = getErrorMessage(error, 'Unable to delete your account.');
          }
        }
        if (!partialDeletionMessage) throw new Error(message);
      }
      if (!partialDeletionMessage && !data?.deleted) throw new Error('The account deletion could not be confirmed. Contact support@getbuy.com.ng before retrying.');

      let cleanupMessage = partialDeletionMessage || (data?.cleanupPending
        ? data.message || 'Your account was deleted, but some uploaded files need support cleanup.'
        : 'Your sign-in and personal details have been removed. Necessary order and payment records are retained with an anonymous account reference.');
      try {
        await AsyncStorage.removeItem('getbuy-state');
      } catch (sessionError: unknown) {
        console.warn('Unable to clear saved app data after account deletion.', sessionError);
        cleanupMessage = `${cleanupMessage} This device could not clear all saved app data; please remove GetBuy’s saved data or contact support.`;
      }
      try {
        const { error: localSignOutError } = await supabase.auth.signOut({ scope: 'local' });
        if (localSignOutError) throw localSignOutError;
      } catch (sessionError: unknown) {
        console.warn('Unable to clear the local session after account deletion.', sessionError);
        cleanupMessage = `${cleanupMessage} This device could not clear its saved sign-in session; please remove GetBuy’s saved data or contact support.`;
      }
      if (Platform.OS === 'web' && 'serviceWorker' in navigator && 'PushManager' in window) {
        try {
          const registration = await navigator.serviceWorker.getRegistration('/');
          const subscription = await registration?.pushManager.getSubscription();
          if (subscription && !(await subscription.unsubscribe())) {
            throw new Error('The browser push subscription could not be removed.');
          }
        } catch (pushCleanupError: unknown) {
          console.warn('Unable to remove the browser push subscription after account deletion.', pushCleanupError);
          cleanupMessage = `${cleanupMessage} Browser notifications may remain enabled on this device; contact support if they continue.`;
        }
      }
      setAccountDeletionMessage(cleanupMessage);
      setIsAccountDeletionComplete(true);
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to delete your account. Please try again or contact support@getbuy.com.ng.'));
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const saveProfileName = async () => {
    setAuthError('');
    if (!name.trim()) {
      setAuthError('Enter your name before saving.');
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Saving profile details requires Supabase configuration.');
      return;
    }
    setIsSavingProfile(true);
    try {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in before updating your profile.');
      const updatedName = name.trim();
      const { data: savedProfile, error } = await supabase.from('profiles')
        .update({ full_name: updatedName })
        .eq('id', userData.id)
        .select('full_name')
        .single();
      if (error) throw error;
      if (savedProfile.full_name !== updatedName) {
        throw new Error('The saved profile name did not match the name you entered. Please try again.');
      }
      setName(savedProfile.full_name);
      setProfileNameBeforeEdit(savedProfile.full_name);
      setIsEditingProfileName(false);
      notify('Profile name updated');
      setIsEditingProfile(false);
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to save profile details.'));
    } finally {
      setIsSavingProfile(false);
    }
  };

  const beginProfileNameEdit = () => {
    setProfileNameBeforeEdit(name);
    setAuthError('');
    setIsEditingProfileName(true);
  };

  const cancelProfileNameEdit = () => {
    setName(profileNameBeforeEdit);
    setIsEditingProfileName(false);
    setAuthError('');
  };

  const openNinProfile = () => {
    beginProfileNameEdit();
    setNinNumber('');
    setNinConsent(false);
    setScreen('profile');
  };

  const startOptionalNinVerification = () => {
    setPendingNinNextScreen('profile');
    setNinNumber('');
    setNinConsent(false);
    setAuthError('');
    setScreen('ninVerification');
  };

  const chooseProfilePhoto = async () => {
    setAuthError('');
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) throw new Error('Allow photo access to choose a profile picture.');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        base64: true,
        quality: 0.8,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset.base64) throw new Error('Could not read the selected photo. Please choose it again.');
      setIsUploadingProfilePhoto(true);
      const upload = await uploadSecureImage({
        base64: asset.base64,
        mimeType: asset.mimeType,
        purpose: 'profile-photo',
      });
      setProfilePhotoPath(upload.path);
      setProfilePhotoVersion(Date.now());
      notify('Profile picture updated');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to update your profile picture.'));
    } finally {
      setIsUploadingProfilePhoto(false);
    }
  };

  const notify = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(''), 2200);
  };

  const contactSupport = async () => {
    try {
      await Linking.openURL(`mailto:${SUPPORT_EMAIL}`);
    } catch (error: unknown) {
      notify(getErrorMessage(error, 'Unable to open your email app.'));
    }
  };

  const callSupport = async () => {
    try {
      await Linking.openURL(`tel:${SUPPORT_PHONE}`);
    } catch (error: unknown) {
      notify(getErrorMessage(error, 'Unable to open your phone app.'));
    }
  };

  const openNotification = async (notification: AppNotification) => {
    if (!notification.read_at) {
      const readAt = new Date().toISOString();
      const { error } = await supabase.from('user_notifications')
        .update({ read_at: readAt })
        .eq('id', notification.id);
      if (error) {
        setNotificationError(getErrorMessage(error, 'Unable to mark this notification as read.'));
      } else {
        setNotifications((current) => current.map((item) =>
          item.id === notification.id ? { ...item, read_at: readAt } : item,
        ));
      }
    }

    if (notification.event_type === 'new_chat_message'
      && notification.payload?.chat_type === 'buyer_rider'
      && notification.order_id) {
      await openOrderChat(notification.order_id, typeof notification.payload?.rider_id === 'string'
        ? notification.payload.rider_id
        : undefined);
      return;
    }
    if (typeof notification.payload?.product_id === 'string') {
      const product = remoteProducts.find((item) => item.id === notification.payload.product_id);
      if (product) {
        openProductDetail(product, 'dashboard');
        return;
      }
    }
    if (notification.order_id) {
      const matchingOrder = orders.find((order) => order.dbId === notification.order_id);
      if (matchingOrder) {
        setSelectedOrder(matchingOrder);
        setScreen('tracking');
        return;
      }
    }
    setScreen(role === 'seller' ? 'sellerDashboard' : role === 'delivery' ? 'deliveryDashboard' : 'orders');
  };

  const addToCart = (product: Product, quantity = 1, variant?: ProductVariant, customQuantity = false, blendingRequested = false) => {
    if (!product.id) {
      setDashboardNotice('This product is not available from the marketplace.');
      return false;
    }
    if (product.isAvailable === false) {
      setDashboardNotice(`${product.name} is currently unavailable.`);
      return false;
    }
    const selectedVariant = variant || (!customQuantity && Number(product.quantity || 0) <= 0
      ? product.variants?.find((option) => option.stock > 0)
      : undefined);
    const stock = selectedVariant?.stock ?? Number(product.quantity || 0);
    const key = `${product.id}:${selectedVariant?.id || 'base'}`;
    const existingLine = cart.find((line) => line.key === key);
    if (existingLine && existingLine.blendingRequested !== blendingRequested) {
      setDashboardNotice('This item is already in your cart with a different preparation choice. Change it in your cart before adding more.');
      return false;
    }
    const alreadyInCart = existingLine?.quantity || 0;
    if (!Number.isFinite(quantity) || quantity <= 0 || Math.round(quantity * 100) !== quantity * 100) {
      setDashboardNotice('Enter a quantity greater than zero with no more than two decimal places.');
      return false;
    }
    if ((!selectedVariant && stock <= 0) || ((selectedVariant || stock > 0) && alreadyInCart + quantity > stock)) {
      setDashboardNotice('The available stock is already in your cart.');
      return false;
    }
    setPromoDiscount(0);
    setPromoMessage('');
    const line: CartLine = {
      key,
      product,
      quantity,
      variant: selectedVariant,
      customQuantity,
      blendingRequested,
      blendingNote: '',
    };
    setCart((current) => current.some((item) => item.key === key)
      ? current.map((item) => item.key === key ? { ...item, quantity: item.quantity + quantity } : item)
      : [...current, line]);
    setSelectedCartKeys((current) => new Set(current).add(key));
    notify(`${product.name}${selectedVariant ? ` · ${selectedVariant.name}` : ''} added to cart`);
    return true;
  };

  const openProductDetail = (product: Product, returnScreen: Screen) => {
    setProductDetail(product);
    setProductDetailBlendingRequested(false);
    setSelectedProductVariantId(Number(product.quantity || 0) > 0
      ? null
      : product.variants?.find((variant) => variant.stock > 0)?.id || null);
    setCustomProductQuantity('');
    setStorefrontReviews([]);
    setStorefrontReviewsError('');
    setProductDetailReturnScreen(returnScreen);
    setScreen('productDetail');
  };

  const openStorefront = (returnScreen: Screen) => {
    if (!productDetail?.storeId) return;
    setStorefrontReturnScreen(returnScreen);
    setStorefrontReviews([]);
    setStorefrontReviewsError('');
    setScreen('storefront');
  };

  const removeOneFromCart = (lineKey: string) => {
    setPromoDiscount(0);
    setPromoMessage('');
    const existing = cart.find((line) => line.key === lineKey);
    if (existing && existing.quantity <= 1) {
      setSelectedCartKeys((current) => {
        const next = new Set(current);
        next.delete(lineKey);
        return next;
      });
    }
    setCart((current) => {
      const line = current.find((item) => item.key === lineKey);
      if (!line) return current;
      const quantity = Math.max(0, line.quantity - 1);
      return quantity ? current.map((item) => item.key === lineKey ? { ...item, quantity } : item) : current.filter((item) => item.key !== lineKey);
    });
  };

  const removeCartLine = (lineKey: string) => {
    setPromoDiscount(0);
    setPromoMessage('');
    setCart((current) => current.filter((line) => line.key !== lineKey));
    setSelectedCartKeys((current) => {
      const next = new Set(current);
      next.delete(lineKey);
      return next;
    });
  };

  const toggleCartLineBlending = (lineKey: string) => {
    setCart((current) => current.map((line) => line.key === lineKey
      ? {
        ...line,
        blendingRequested: !line.blendingRequested,
        blendingNote: line.blendingRequested ? '' : line.blendingNote,
      }
      : line));
    setPromoDiscount(0);
    setPromoMessage('');
  };

  const updateCartLineBlendingNote = (lineKey: string, blendingNote: string) => {
    setCart((current) => current.map((line) => line.key === lineKey
      ? { ...line, blendingNote: blendingNote.slice(0, 240) }
      : line));
  };

  const saveCartLineForLater = async (line: CartLine) => {
    if (!saved.some((product) => product.id === line.product.id)) {
      const savedSuccessfully = await toggleSavedProduct(line.product);
      if (!savedSuccessfully) return;
    }
    removeCartLine(line.key);
  };

  const toggleCartLineSelected = (lineKey: string) => {
    setSelectedCartKeys((current) => {
      const next = new Set(current);
      if (next.has(lineKey)) next.delete(lineKey);
      else next.add(lineKey);
      return next;
    });
    setPromoDiscount(0);
    setPromoMessage('');
  };

  const selectedCartLines = cart.filter((line) => selectedCartKeys.has(line.key));

  const toggleSavedProduct = async (product: Product) => {
    const removing = saved.some((item) => item.id === product.id);
    setSaved((current) => removing
      ? current.filter((item) => item.id !== product.id)
      : [...current, product]);
    if (role !== 'buyer' || !currentUserId || !product.id || !isSupabaseConfigured) return true;
    try {
      const { error } = removing
        ? await supabase.from('product_favorites').delete().eq('buyer_id', currentUserId).eq('product_id', product.id)
        : await supabase.from('product_favorites').insert({ buyer_id: currentUserId, product_id: product.id });
      if (error) throw error;
      return true;
    } catch (error: unknown) {
      setSaved((current) => removing
        ? [...current, product]
        : current.filter((item) => item.id !== product.id));
      setDashboardNotice(getErrorMessage(error, 'Unable to save this product to your account.'));
      return false;
    }
  };

  const toggleProductStockAlert = async (product: Product) => {
    if (!product.id || !currentUserId || role !== 'buyer') {
      setAuthError('Sign in as a buyer to get back-in-stock alerts.');
      return;
    }
    const subscribed = productStockAlertIds.has(product.id);
    try {
      const { error } = subscribed
        ? await supabase.from('product_stock_alerts').delete().eq('buyer_id', currentUserId).eq('product_id', product.id)
        : await supabase.from('product_stock_alerts').insert({ buyer_id: currentUserId, product_id: product.id });
      if (error) throw error;
      setProductStockAlertIds((current) => {
        const next = new Set(current);
        if (subscribed) next.delete(product.id as string);
        else next.add(product.id as string);
        return next;
      });
      notify(subscribed ? 'Back-in-stock alert removed' : 'We’ll alert you when this is available');
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update this stock alert.'));
    }
  };

  const applyPromoCode = async () => {
    if (!promoCode.trim()) {
      setPromoMessage('Enter a promo code first.');
      setPromoDiscount(0);
      return;
    }
    if (!currentUserId || !isSupabaseConfigured) {
      setPromoMessage('Sign in and connect to the marketplace to apply a code.');
      return;
    }
    setIsApplyingPromo(true);
    setPromoMessage('');
    try {
      if (!selectedCartLines.length) throw new Error('Select at least one cart item before applying a promo code.');
      const { data, error } = await supabase.rpc('preview_store_promo_for_cart', {
        p_code: promoCode.trim(),
        p_cart_items: selectedCartLines.map((line) => ({
          product_id: line.product.id,
          variant_id: line.variant?.id || null,
          quantity: line.quantity,
        })),
      });
      if (error) throw error;
      const discount = Number(data);
      if (!Number.isFinite(discount) || discount <= 0) throw new Error('This promo code does not apply to your cart.');
      setPromoDiscount(discount);
      setPromoMessage(`Promo applied: ${formatCurrency(discount)} off eligible products.`);
    } catch (error: unknown) {
      setPromoDiscount(0);
      setPromoMessage(getErrorMessage(error, 'Unable to apply this promo code.'));
    } finally {
      setIsApplyingPromo(false);
    }
  };

  const saveSellerPromo = async () => {
    setIsSavingPromo(true);
    setDashboardNotice('');
    try {
      const { error } = sellerPromoActive
        ? await supabase.rpc('deactivate_store_promo')
        : await supabase.rpc('create_store_promo', { p_code: sellerPromoCode });
      if (error) throw error;
      setSellerPromoActive(!sellerPromoActive);
      setSellerPromoCode(sellerPromoActive ? '' : sellerPromoCode.trim().toUpperCase());
      notify(sellerPromoActive ? 'Promo code turned off' : '10% promo code is live');
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update your promo code.'));
    } finally {
      setIsSavingPromo(false);
    }
  };

  const openOrderChat = async (orderId: string, riderId?: string) => {
    if (!currentUserId || !isSupabaseConfigured) {
      setAuthError('Sign in to message the other person on this order.');
      return;
    }
    setChatError('');
    setIsLoadingChat(true);
    try {
      const { data, error } = await supabase.rpc('get_or_create_order_rider_chat', {
        p_order_id: orderId,
        p_rider_id: riderId || null,
      });
      if (error) throw error;
      if (typeof data !== 'string' || !data) throw new Error('Could not open the order chat.');
      setChatOrderId(orderId);
      setChatReturnScreen(screen);
      setChatThreadId(data);
      setChatMessages([]);
      setScreen('orderChat');
    } catch (error: unknown) {
      setChatError(getErrorMessage(error, 'Unable to open this order chat.'));
      setDashboardNotice(getErrorMessage(error, 'Unable to open this order chat.'));
    } finally {
      setIsLoadingChat(false);
    }
  };

  const sendChatMessage = async () => {
    if (!chatThreadId || !chatDraft.trim()) return;
    setIsSendingChat(true);
    setChatError('');
    try {
      const { data, error } = await supabase.rpc('send_order_rider_chat_message', {
        p_thread_id: chatThreadId,
        p_message: chatDraft.trim(),
      });
      if (error) throw error;
      if (typeof data === 'string' && currentUserId) {
        setChatMessages((current) => [...current, {
          id: data,
          thread_id: chatThreadId,
          sender_id: currentUserId,
          message: chatDraft.trim(),
          created_at: new Date().toISOString(),
        }]);
      }
      setChatDraft('');
    } catch (error: unknown) {
      setChatError(getErrorMessage(error, 'Unable to send your message.'));
    } finally {
      setIsSendingChat(false);
    }
  };

  const openSupportChat = async () => {
    if (!currentUserId || role !== 'buyer' || isGuestBrowsing || !isSupabaseConfigured) {
      setSupportChatError('Sign in with a buyer account to start a live chat.');
      return;
    }
    setIsLoadingSupportChat(true);
    setSupportChatError('');
    try {
      const { data, error } = await supabase.rpc('start_support_chat');
      if (error) throw error;
      if (typeof data !== 'string' || !data) throw new Error('Could not open a support chat.');
      setSupportChatId(data);
      setSupportChatMessages([]);
      setSupportChatDraft('');
      setSupportChatStatus('open');
      setScreen('supportChat');
    } catch (error: unknown) {
      setSupportChatError(getErrorMessage(error, 'Unable to start a live chat.'));
    } finally {
      setIsLoadingSupportChat(false);
    }
  };

  const sendSupportChatMessage = async () => {
    if (!supportChatId || !supportChatDraft.trim() || supportChatStatus !== 'open') return;
    setIsSendingSupportChat(true);
    setSupportChatError('');
    const body = supportChatDraft.trim();
    try {
      const { data, error } = await supabase.rpc('send_support_chat_message', {
        p_conversation_id: supportChatId,
        p_message: body,
      });
      if (error) throw error;
      if (typeof data !== 'string' || !data || !currentUserId) {
        throw new Error('The message could not be confirmed as sent.');
      }

      setSupportChatMessages((current) => [...current, {
        id: data,
        conversation_id: supportChatId,
        sender_id: currentUserId,
        sender_type: 'customer',
        body,
        created_at: new Date().toISOString(),
      }]);
      setSupportChatDraft('');

      const { error: assistantError } = await supabase.functions.invoke('support-chat-faq', {
        body: { conversation_id: supportChatId, message_id: data },
      });
      if (assistantError) {
        console.error('The support FAQ assistant could not respond.', assistantError);
        setSupportChatError('Your message was sent. The help assistant is unavailable right now, but customer service can still reply here.');
      }
    } catch (error: unknown) {
      setSupportChatError(getErrorMessage(error, 'Unable to send your message.'));
    } finally {
      setIsSendingSupportChat(false);
    }
  };

  const callDeliveryContact = async (orderId: string, status: string, fulfillmentId?: string | null) => {
    if (status !== 'out_for_delivery') return;
    setIsCallingDeliveryContact(true);
    setDashboardNotice('');
    try {
      const { data, error } = await supabase.rpc('get_active_delivery_contact', {
        p_order_id: orderId,
        p_fulfillment_id: fulfillmentId || null,
      });
      if (error) throw error;
      const phone = Array.isArray(data) ? data[0]?.phone_number : null;
      if (typeof phone !== 'string' || !phone.trim()) {
        throw new Error(role === 'delivery'
          ? 'The buyer has no valid phone number on their account.'
          : 'The assigned rider has not enabled phone sharing.');
      }
      const phoneUrl = `tel:${phone.replace(/\D/g, '')}`;
      if (!await Linking.canOpenURL(phoneUrl)) throw new Error('This device cannot open phone links.');
      await Linking.openURL(phoneUrl);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, role === 'delivery'
        ? 'Unable to call the buyer.'
        : 'Unable to call the assigned rider.'));
    } finally {
      setIsCallingDeliveryContact(false);
    }
  };

  const saveRiderCallSettings = async () => {
    setIsSavingRiderPhone(true);
    setAuthError('');
    try {
      const { error } = await supabase.rpc('set_my_rider_call_contact', {
        p_phone_number: riderPhone,
        p_share: riderSharesPhone,
      });
      if (error) throw error;
      notify(riderSharesPhone ? 'Buyers can call you during active deliveries' : 'Rider phone sharing is off');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to save rider call settings.'));
    } finally {
      setIsSavingRiderPhone(false);
    }
  };

  const markMarketplaceAlertRead = async (alert: MarketplaceAlert) => {
    if (alert.read_at) return;
    const readAt = new Date().toISOString();
    const { error } = await supabase.from('marketplace_alerts')
      .update({ read_at: readAt })
      .eq('id', alert.id);
    if (error) {
      setNotificationError(getErrorMessage(error, 'Unable to mark this alert as read.'));
      return;
    }
    setMarketplaceAlerts((current) => current.map((item) => item.id === alert.id ? { ...item, read_at: readAt } : item));
  };

  const revealBuyerDeliveryOtp = async (orderId: string, fulfillmentId: string | null) => {
    const key = fulfillmentId || orderId;
    setLoadingBuyerDeliveryOtpId(key);
    setAuthError('');
    try {
      const { data, error } = await supabase.rpc('get_buyer_delivery_otp', {
        p_order_id: orderId,
        p_fulfillment_id: fulfillmentId,
      });
      if (error) throw error;
      if (typeof data !== 'string' || !/^[0-9A-F]{8}$/.test(data)) {
        throw new Error('GetBuy could not confirm the handoff code.');
      }
      setBuyerDeliveryOtps((current) => ({ ...current, [key]: data }));
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to load the delivery handoff code.'));
    } finally {
      setLoadingBuyerDeliveryOtpId('');
    }
  };

  const reorderOrder = async (order: Order) => {
    setAuthError('');
    try {
      const productIds = order.items.map((item) => item.id).filter((id): id is string => Boolean(id));
      if (!productIds.length || productIds.length !== order.items.length) {
        throw new Error('Some products from this order are no longer available to reorder.');
      }
      const { data, error } = await supabase.from('products')
        .select('id, store_id, name, price, unit, category, image_url, description, stock_quantity, is_available, variant_options, blending_available, blending_fee, stores(name, category)')
        .in('id', productIds);
      if (error) throw error;
      const currentProducts = (data || []) as ProductWithStoreRow[];
      const productsById = new Map(currentProducts.map((product) => [product.id, product]));
      const unavailable: string[] = [];
      const productsToAdd: CartLine[] = [];
      const alreadyInCart = new Map<string, number>();
      const blendedCartKeys = new Set(cart
        .filter((line) => line.blendingRequested && line.product.id)
        .map((line) => `${line.product.id}:${line.variant?.id || 'base'}`));
      cart.forEach((line) => {
        if (line.product.id) {
          const key = `${line.product.id}:${line.variant?.id || 'base'}`;
          alreadyInCart.set(key, (alreadyInCart.get(key) || 0) + line.quantity);
        }
      });
      for (const item of order.items) {
        const product = item.id ? productsById.get(item.id) : undefined;
        const quantity = Number(item.quantity || 1);
        const selectedVariant = product?.variant_options?.find((variant) => variant.id === item.orderVariantId);
        const key = `${item.id || ''}:${selectedVariant?.id || 'base'}`;
        const inCart = alreadyInCart.get(key) || 0;
        const availableStock = selectedVariant?.stock ?? Number(product?.stock_quantity || 0);
        if (blendedCartKeys.has(key)) {
          unavailable.push(`${item.name} (change its blending choice in your cart first)`);
          continue;
        }
        if (!product || !product.is_available || (item.orderVariantId && !selectedVariant) || availableStock < quantity + inCart) {
          unavailable.push(item.name);
          continue;
        }
        productsToAdd.push({
          key: `${product.id}:${selectedVariant?.id || 'base'}`,
          quantity,
          variant: selectedVariant,
          customQuantity: item.orderCustomQuantity ?? true,
          blendingRequested: false,
          blendingNote: '',
          product: {
            id: product.id,
            storeId: product.store_id,
            name: product.name,
            store: Array.isArray(product.stores) ? product.stores[0]?.name || 'Local seller' : product.stores?.name || 'Local seller',
            storeCategory: Array.isArray(product.stores) ? product.stores[0]?.category : product.stores?.category,
            price: `${formatCurrency(Number(product.price))} / ${product.unit}`,
            category: product.category,
            imageUrl: product.image_url || undefined,
            description: product.description || undefined,
            quantity: String(product.stock_quantity),
            unit: product.unit,
            isAvailable: product.is_available,
            variants: product.variant_options || [],
            blendingAvailable: product.blending_available === true,
            blendingFee: Number(product.blending_fee || 0),
          },
        });
        alreadyInCart.set(key, inCart + quantity);
      }
      if (unavailable.length) {
        throw new Error(`Not enough stock to reorder: ${unavailable.join(', ')}. Your cart was not changed.`);
      }
      setPromoDiscount(0);
      setPromoMessage('');
      setCart((current) => {
        const merged = new Map(current.map((line) => [line.key, line]));
        productsToAdd.forEach((line) => {
          const existing = merged.get(line.key);
          merged.set(line.key, existing ? { ...existing, quantity: existing.quantity + line.quantity } : line);
        });
        return [...merged.values()];
      });
      setSelectedCartKeys((current) => new Set([...current, ...productsToAdd.map((line) => line.key)]));
      setToast(`${productsToAdd.length} product${productsToAdd.length === 1 ? '' : 's'} added to your cart.`);
      setScreen('cart');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to reorder these products.'));
    }
  };

  const offerSubstitution = async (order: SellerOrder, item: SellerOrderItem, product: Product, quantity: number) => {
    if (!product.id) return;
    const busyId = `${item.id}:${product.id}`;
    setSubmittingSubstitutionId(busyId);
    setDashboardNotice('');
    try {
      const { error } = await supabase.rpc('offer_order_item_substitution', {
        p_order_item_id: item.id,
        p_substitute_product_id: product.id,
        p_proposed_quantity: quantity,
      });
      if (error) throw error;
      setSellerOrders((current) => current.map((entry) => entry.dbId === order.dbId ? {
        ...entry,
        orderItems: entry.orderItems.map((row) => row.id === item.id ? { ...row, substitutionStatus: 'pending' } : row),
      } : entry));
      setDashboardNotice(`Offer sent for ${item.name}. The buyer must approve the quantity and any price difference before you continue.`);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to offer this substitution.'));
    } finally {
      setSubmittingSubstitutionId('');
    }
  };

  const startAdjustmentPayment = async (order: Order, paymentId: string) => {
    setIsSubmittingOrder(true);
    setAuthError('');
    let monnifyPopup: Window | null = null;
    try {
      if (Platform.OS === 'web') {
        monnifyPopup = window.open('about:blank', '_blank');
        if (!monnifyPopup) {
          throw new Error('Allow pop-ups for GetBuy to open the Monnify checkout page, then try again.');
        }
      }
      const { data, error } = await supabase.functions.invoke('monnify-payment', {
        body: {
          action: 'start_adjustment_payment',
          payment_id: paymentId,
          payment_method: paymentMethod,
          return_url: getMonnifyReturnUrl(),
        },
      });
      if (error) throw error;
      if (data?.paid === true) {
        setOrdersRefreshKey((value) => value + 1);
        setToast('The price difference is already confirmed. The seller can continue preparing your order.');
        return;
      }
      if (typeof data?.checkout_url !== 'string') {
        throw new Error('Monnify did not return a valid adjustment payment session.');
      }
      if (monnifyPopup) {
        monnifyPopup.location.href = data.checkout_url;
        monnifyPopup.focus();
        setToast('Monnify opened to collect the approved order difference. The seller can continue after payment is confirmed.');
        return;
      }
      await WebBrowser.openAuthSessionAsync(data.checkout_url, getMonnifyReturnUrl());
      const { data: verification, error: verifyError } = await supabase.functions.invoke('monnify-payment', {
        body: { action: 'verify_adjustment', payment_id: paymentId },
      });
      if (verifyError) throw verifyError;
      if (verification?.paid === true) {
        setToast('The price difference is confirmed. The seller can continue preparing your order.');
        setOrdersRefreshKey((value) => value + 1);
      } else {
        setToast('The price difference is still pending. Check the order before trying to pay again.');
      }
    } catch (error: unknown) {
      if (monnifyPopup) monnifyPopup.close();
      throw error;
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const respondToSubstitution = async (order: Order, item: Product, accept: boolean) => {
    if (!item.orderItemId || !item.substitutionOffer) return;
    setAuthError('');
    try {
      const { data, error } = await supabase.rpc('respond_to_order_item_substitution', {
        p_order_item_id: item.orderItemId,
        p_accept: accept,
      });
      if (error) throw error;
      const response = isRecord(data) ? data : {};
      const status = typeof response.status === 'string' ? response.status : '';
      setOrdersRefreshKey((value) => value + 1);
      if (!accept || status === 'declined') {
        setToast('Substitution declined. The seller has been notified.');
      } else if (status === 'pending_payment' && typeof response.payment_id === 'string') {
        await startAdjustmentPayment(order, response.payment_id);
      } else if (status === 'refund_pending') {
        setToast('Substitution approved. GetBuy support will process the price difference refund before the seller continues.');
      } else if (status === 'accepted') {
        setToast('Substitution approved. The seller can continue preparing your order.');
      } else {
        throw new Error('GetBuy could not confirm the substitution decision.');
      }
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to save your substitution decision.'));
    }
  };

  const submitStoreReview = async (order: Order, storeId: string) => {
    const key = `${order.id}:${storeId}`;
    const draft = reviewDrafts[key] || { rating: 5, review: '' };
    setSubmittingReviewKey(key);
    setAuthError('');
    try {
      const { error } = await supabase.rpc('submit_store_review', {
        p_order_id: order.id,
        p_store_id: storeId,
        p_rating: draft.rating,
        p_review: draft.review.trim(),
      });
      if (error) throw error;
      const reviews = [...order.reviews.filter((review) => review.storeId !== storeId), {
        storeId,
        rating: draft.rating,
        review: draft.review.trim(),
      }];
      const updatedOrder = { ...order, reviews };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((entry) => entry.id === order.id ? updatedOrder : entry));
      setToast('Thanks for reviewing this store.');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to submit your review.'));
    } finally {
      setSubmittingReviewKey('');
    }
  };

  const submitRiderReview = async (order: Order) => {
    const key = `${order.id}:rider`;
    const draft = reviewDrafts[key] || { rating: order.riderReview?.rating || 5, review: order.riderReview?.review || '' };
    setSubmittingReviewKey(key);
    setAuthError('');
    try {
      const { error } = await supabase.rpc('submit_rider_review', {
        p_order_id: order.id,
        p_rating: draft.rating,
        p_review: draft.review.trim(),
      });
      if (error) throw error;
      const updatedOrder = { ...order, riderReview: { rating: draft.rating, review: draft.review.trim() } };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((entry) => entry.id === order.id ? updatedOrder : entry));
      setToast('Thanks for rating your rider.');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to submit your rider rating.'));
    } finally {
      setSubmittingReviewKey('');
    }
  };

  const submitProductReview = async (order: Order, item: Product) => {
    if (!item.orderItemId) return;
    const key = `${order.id}:${item.orderItemId}`;
    const savedReview = order.productReviews.find((review) => review.orderItemId === item.orderItemId);
    const draft = reviewDrafts[key] || { rating: savedReview?.rating || 5, review: savedReview?.review || '' };
    setSubmittingReviewKey(key);
    setAuthError('');
    try {
      const { error } = await supabase.rpc('submit_product_review', {
        p_order_id: order.id,
        p_order_item_id: item.orderItemId,
        p_rating: draft.rating,
        p_review: draft.review.trim(),
      });
      if (error) throw error;
      const productReviews = [
        ...order.productReviews.filter((review) => review.orderItemId !== item.orderItemId),
        { orderItemId: item.orderItemId, rating: draft.rating, review: draft.review.trim() },
      ];
      const updatedOrder = { ...order, productReviews };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((entry) => entry.id === order.id ? updatedOrder : entry));
      setProductRatingSummaries((current) => {
        const summary = current[item.id || ''];
        if (!item.id || !summary) return current;
        const previousReview = savedReview?.rating;
        const count = previousReview ? summary.count : summary.count + 1;
        const average = previousReview
          ? (summary.average * summary.count - previousReview + draft.rating) / summary.count
          : (summary.average * summary.count + draft.rating) / count;
        return { ...current, [item.id]: { average, count } };
      });
      setToast(`Thanks for reviewing ${item.name}.`);
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to submit your product review.'));
    } finally {
      setSubmittingReviewKey('');
    }
  };

  const submitOrderIssue = async (order: Order) => {
    setIsSubmittingIssue(true);
    setAuthError('');
    try {
      const { data, error } = await supabase.rpc('submit_order_issue', {
        p_order_id: order.id,
        p_issue_type: issueType,
        p_description: issueDescription.trim(),
      });
      if (error) throw error;
      if (typeof data !== 'string') throw new Error('The issue report could not be confirmed.');
      const issue: OrderIssue = {
        id: data,
        issueType,
        description: issueDescription.trim(),
        status: 'open',
        adminNote: '',
        createdAt: new Date().toISOString(),
      };
      const updatedOrder = { ...order, issues: [issue, ...order.issues] };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((entry) => entry.id === order.id ? updatedOrder : entry));
      setIssueDescription('');
      setToast('Issue report sent to GetBuy support.');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to submit your order issue.'));
    } finally {
      setIsSubmittingIssue(false);
    }
  };

  const updateAdminIssue = async (issue: AdminIssue, status: string) => {
    try {
      const adminNote = adminIssueNotes[issue.id] ?? issue.admin_note;
      const { error } = await supabase.rpc('update_order_issue', {
        p_issue_id: issue.id,
        p_status: status,
        p_admin_note: adminNote,
      });
      if (error) throw error;
      setAdminIssues((current) => current.map((entry) => entry.id === issue.id
        ? { ...entry, status, admin_note: adminNote }
        : entry));
      setDashboardNotice('Issue report updated.');
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update this issue report.'));
    }
  };

  const createAccount = async () => {
    setAuthError('');
    setSignupNotice('');
    if (!hasAcceptedTerms) {
      setAuthError('Please read and agree to the Terms and Conditions before creating your account.');
      return;
    }
    const accountName = [firstName.trim(), surname.trim()].filter(Boolean).join(' ');
    if (!isSupabaseConfigured) {
      setAuthError('Account creation requires Supabase configuration.');
      return;
    }
    if (role === 'admin') {
      setAuthError('Administrator accounts are invitation-only.');
      return;
    }
    if (!firstName.trim() || !surname.trim()) {
      setAuthError('Enter your first name and surname.');
      return;
    }
    if (!isValidEmailAddress(email)) {
      setAuthError(INVALID_EMAIL_ADDRESS_MESSAGE);
      return;
    }
    if (password.length < 8) {
      setAuthError('Choose a password with at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    const normalizedPhone = normalizeNigerianMobileNumber(signupPhone);
    if ((role === 'buyer' || role === 'seller' || role === 'delivery') && !normalizedPhone) {
      setAuthError(INVALID_NIGERIAN_PHONE_MESSAGE);
      return;
    }
    setIsSubmittingAuth(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: accountName,
            role,
            terms_accepted_at: new Date().toISOString(),
            terms_version: TERMS_LAST_UPDATED,
            ...(role === 'buyer' || role === 'seller' || role === 'delivery' ? { phone_number: normalizedPhone } : {}),
          },
        },
      });
      if (error) throw error;
      setName(accountName);
      setPassword('');
      setConfirmPassword('');
      if (!data.session) {
        setSignupCode('');
        setSignupNotice(`We’ve sent a verification code to ${email.trim()}.`);
        setScreen('verifySignup');
        return;
      }
      await saveRememberedLogin(email);
      await rememberRegisteredAccount();
      setCurrentUserId(data.session.user.id);
      setIsGuestBrowsing(false);
      const createdRole = role || 'buyer';
      setRole(createdRole);
      if (checkoutAfterAuth.current && createdRole === 'buyer') {
        checkoutAfterAuth.current = false;
        await routeAuthenticatedAccount(data.session.user.id, createdRole, 'checkout');
      } else {
        const nextScreen = createdRole === 'seller' ? 'sellerSetup' : createdRole === 'delivery' ? 'deliverySetup' : 'location';
        await routeAuthenticatedAccount(data.session.user.id, createdRole, nextScreen);
      }
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to create your account.'));
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const verifySignupCode = async () => {
    const token = signupCode.trim();
    if (!isValidEmailOtp(token)) {
      setAuthError('Enter the verification code from your email.');
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Email verification requires Supabase configuration.');
      return;
    }
    setIsSubmittingAuth(true);
    setAuthError('');
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token,
        type: 'signup',
      });
      if (error) throw error;
      if (!data.session?.user) throw new Error('Email verified, but your account session could not be started. Please sign in.');
      await saveRememberedLogin(email);
      await rememberRegisteredAccount();
      setCurrentUserId(data.session.user.id);
      setIsGuestBrowsing(false);
      setSignupCode('');
      setSignupNotice('');
      const createdRole = role || 'buyer';
      setRole(createdRole);
      setAuthError('');
      setScreen('emailVerified');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'That verification code is invalid or expired.'));
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const resendSignupCode = async () => {
    if (!isSupabaseConfigured) {
      setAuthError('Email verification requires Supabase configuration.');
      return;
    }
    setIsSendingSignupCode(true);
    setAuthError('');
    setSignupNotice('');
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
      });
      if (error) throw error;
      setSignupNotice(`A new verification code was sent to ${email.trim()}.`);
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to resend the verification code.'));
    } finally {
      setIsSendingSignupCode(false);
    }
  };

  const continueAfterEmailVerified = async () => {
    if (!currentUserId) {
      setAuthError('Your email is verified, but your sign-in session could not be restored. Please sign in.');
      return;
    }
    setIsSubmittingAuth(true);
    setAuthError('');
    try {
      const createdRole = role || 'buyer';
      const nextScreen = checkoutAfterAuth.current && createdRole === 'buyer'
        ? 'checkout'
        : createdRole === 'seller'
          ? 'sellerSetup'
          : createdRole === 'delivery'
            ? 'deliverySetup'
            : 'location';
      checkoutAfterAuth.current = false;
      await routeAuthenticatedAccount(currentUserId, createdRole, nextScreen);
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Email verified, but we could not finish setting up your account.'));
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const continueSignupDetails = () => {
    setAuthError('');
    if (!firstName.trim() || !surname.trim()) {
      setAuthError('First name and surname are required.');
      return;
    }
    if (!isValidEmailAddress(email)) {
      setAuthError(INVALID_EMAIL_ADDRESS_MESSAGE);
      return;
    }
    if (!isValidNigerianMobileNumber(signupPhone)) {
      setAuthError(INVALID_NIGERIAN_PHONE_MESSAGE);
      return;
    }
    if (!hasAcceptedTerms) {
      setAuthError('Please agree to the Terms and Conditions to continue.');
      return;
    }
    setSignupStep(2);
  };

  const signIn = async () => {
    setAuthError('');
    setIsEmailInvalid(false);
    const normalizedEmail = email.trim();
    if (!isValidEmailAddress(normalizedEmail)) {
      setIsEmailInvalid(true);
      setAuthError(INVALID_EMAIL_ADDRESS_MESSAGE);
      return;
    }
    if (!password) {
      setAuthError('Enter your password.');
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Sign in requires Supabase configuration.');
      return;
    }
    setIsSubmittingAuth(true);
    try {
      const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      if (!SUPABASE_FUNCTION_ORIGIN || !anonKey) {
        throw new Error('Sign-in requires Supabase configuration.');
      }
      const response = await fetch(`${SUPABASE_FUNCTION_ORIGIN}/functions/v1/account-login`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });
      const result = await response.json() as {
        error?: unknown;
        error_id?: unknown;
        code?: unknown;
        session?: { access_token?: unknown; refresh_token?: unknown };
      };
      if (!response.ok) {
        const message = typeof result.error === 'string' ? result.error : 'Unable to sign in.';
        const signInError = typeof result.error_id === 'string'
          ? createServerReportedError(result.error_id, message)
          : new Error(message);
        if (typeof result.code === 'string') Object.assign(signInError, { code: result.code });
        throw signInError;
      }
      if (typeof result.session?.access_token !== 'string' || typeof result.session.refresh_token !== 'string') {
        throw new Error('The sign-in service did not return a valid session.');
      }
      const { data, error } = await supabase.auth.setSession({
        access_token: result.session.access_token,
        refresh_token: result.session.refresh_token,
      });
      if (error) throw error;
      const signedInUser = data.user;
      if (!signedInUser) throw new Error('The sign-in service did not return a user.');
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', signedInUser.id)
        .single();
      if (profileError) throw profileError;
      await saveRememberedLogin(email);
      await rememberRegisteredAccount();
      const signedInRole = profile.role as Role;
      if (signedInRole === 'admin') {
        await supabase.auth.signOut();
        setRole('admin');
        setScreen('adminSetup');
        return;
      }
      setCurrentUserId(signedInUser.id);
      setRole(signedInRole);
      setName(profile.full_name || '');
      setSignupPhone(profile.phone_number || '');
      setProfilePhotoPath(profile.avatar_path || null);
      setLocation(profile.location || '');
      setSelectedAddressCoordinates(
        typeof profile.location_latitude === 'number' && typeof profile.location_longitude === 'number'
          ? { latitude: profile.location_latitude, longitude: profile.location_longitude }
          : null,
      );
      setArea(profile.area || '');
      setDirections(profile.directions || '');
      if (signedInRole === 'delivery') setServiceArea(profile.area || profile.location || '');
      setIsGuestBrowsing(false);
      if (checkoutAfterAuth.current && signedInRole === 'buyer') {
        checkoutAfterAuth.current = false;
        await routeAuthenticatedAccount(signedInUser.id, signedInRole, 'checkout');
      } else {
        checkoutAfterAuth.current = false;
        await routeAuthenticatedAccount(
          signedInUser.id,
          signedInRole,
          signedInRole === 'seller' ? 'sellerDashboard' : signedInRole === 'delivery' ? 'deliveryDashboard' : 'dashboard',
        );
      }
    } catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code.toLowerCase()
        : '';
      setAuthError(getLoginErrorMessage(code)
        || getErrorMessage(error, 'We could not sign you in right now. Please try again.'));
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const signInWithProvider = async (provider: 'google' | 'apple') => {
    setAuthError('');
    if (screen === 'create' && !hasAcceptedTerms) {
      setAuthError('Please read and agree to the Terms and Conditions before creating your account.');
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Social sign-in requires Supabase configuration.');
      return;
    }
    if (role === 'admin') {
      setAuthError('Administrator accounts must use their invited email and password.');
      return;
    }
    const normalizedPhone = normalizeNigerianMobileNumber(signupPhone);
    if (screen === 'create' && (role === 'buyer' || role === 'seller' || role === 'delivery') && !normalizedPhone) {
      setAuthError(INVALID_NIGERIAN_PHONE_MESSAGE);
      return;
    }
    setIsSubmittingAuth(true);
    pendingOAuthRole.current = {
      role: role || 'buyer',
      isSignup: screen === 'create',
      phoneNumber: normalizedPhone || '',
      hasAcceptedTerms: screen === 'create' && hasAcceptedTerms,
    };
    try {
      const redirectTo = Platform.OS === 'web'
        ? `${window.location.origin}/auth/callback`
        : 'getbuy://auth/callback';
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo,
          skipBrowserRedirect: true,
        },
      });
      if (error) throw error;
      if (!data.url) throw new Error(`Supabase did not return a ${provider} sign-in URL.`);
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type === 'success' && result.url) {
        await handleAuthCallback(result.url);
      } else {
        pendingOAuthRole.current = null;
        if (result.type !== 'cancel' && result.type !== 'dismiss') {
          throw new Error('Social sign-in did not complete. Please try again.');
        }
      }
    } catch (error: unknown) {
      pendingOAuthRole.current = null;
      setAuthError(getErrorMessage(error, `Unable to continue with ${provider}. Check that this provider is enabled in Supabase.`));
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const toggleBiometricSignIn = async () => {
    setAuthError('');
    setIsBiometricBusy(true);
    try {
      if (biometricEnabled) {
        setBiometricEnabled(false);
        notify('Biometric unlock disabled');
        return;
      }
      const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync();
      if (enrolledLevel === LocalAuthentication.SecurityLevel.NONE) {
        throw new Error('Set up Face ID, a fingerprint, or a screen lock in your device settings first.');
      }
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Confirm your device unlock for GetBuy',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
      });
      if (!result.success) return;
      setBiometricEnabled(true);
      notify('Quick unlock enabled on this device');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to enable biometric unlock.'));
    } finally {
      setIsBiometricBusy(false);
    }
  };

  const unlockWithBiometrics = async () => {
    setAuthError('');
    setIsBiometricBusy(true);
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock your saved GetBuy session',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
      });
      if (!result.success) return;
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session?.user) throw new Error('Your saved sign-in has expired. Sign in with your password once to restore quick unlock.');
      const user = sessionData.session.user;
      setCurrentUserId(user.id);
      const { data: profile, error: profileError } = await supabase.from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
      if (profileError) throw profileError;
      const signedInRole = profile.role as Role;
      if (signedInRole === 'admin') {
        await supabase.auth.signOut();
        setRole('admin');
        setScreen('adminSetup');
        return;
      }
      setEmail(user.email || '');
      setName(profile.full_name || '');
      setSignupPhone(profile.phone_number || '');
      setProfilePhotoPath(profile.avatar_path || null);
      setLocation(profile.location || '');
      setSelectedAddressCoordinates(
        typeof profile.location_latitude === 'number' && typeof profile.location_longitude === 'number'
          ? { latitude: profile.location_latitude, longitude: profile.location_longitude }
          : null,
      );
      setArea(profile.area || '');
      setDirections(profile.directions || '');
      if (signedInRole === 'delivery') setServiceArea(profile.area || profile.location || '');
      setRole(signedInRole);
      setScreen(signedInRole === 'seller' ? 'sellerDashboard' : signedInRole === 'delivery' ? 'deliveryDashboard' : 'dashboard');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to unlock your account.'));
    } finally {
      setIsBiometricBusy(false);
    }
  };

  const saveProductListing = async (input: {
    name: string;
    price: string;
    quantity: string;
    unit: string;
    category: string;
    imageUri: string | null;
    imageBase64: string | null;
    imageMimeType: string;
    description: string;
    available: boolean;
    blendingAvailable?: boolean;
    blendingFee?: string;
    variants?: ProductVariantDraft[];
  }, productId: string | null = null) => {
    if (!isSupabaseConfigured) throw new Error('Product listings require Supabase configuration.');
    const stockQuantity = Number(input.quantity);
    const price = Number(input.price);
    const blendingFee = Number(input.blendingFee || 0);
    if (!input.name.trim() || !input.price.trim() || !input.quantity.trim() || !input.category) {
      throw new Error('Add a product name, category, price, and stock quantity first.');
    }
    if (!Number.isFinite(price) || price < 0 || Math.round(price * 100) !== price * 100) {
      throw new Error('Enter a valid naira price with no more than two decimal places.');
    }
    if (!Number.isFinite(stockQuantity) || stockQuantity < 0 || Math.round(stockQuantity * 100) !== stockQuantity * 100) {
      throw new Error('Enter a valid stock quantity with no more than two decimal places.');
    }
    if (!Number.isFinite(blendingFee) || blendingFee < 0 || Math.round(blendingFee * 100) !== blendingFee * 100) {
      throw new Error('Enter a valid blending fee with no more than two decimal places.');
    }
    const variantNames = new Set<string>();
    const variants = (input.variants || []).map((variant) => {
      const variantName = variant.name.trim();
      const variantPrice = Number(variant.price);
      const variantStock = Number(variant.stock);
      if (!variantName || !variant.price.trim() || !variant.stock.trim()
        || !Number.isFinite(variantPrice) || variantPrice < 0
        || Math.round(variantPrice * 100) !== variantPrice * 100
        || !Number.isFinite(variantStock) || variantStock < 0
        || Math.round(variantStock * 100) !== variantStock * 100) {
        throw new Error('Each size option needs a name, valid price, and stock amount.');
      }
      if (variantNames.has(variantName.toLowerCase())) throw new Error('Size option names must be unique.');
      variantNames.add(variantName.toLowerCase());
      return { id: variant.id, name: variantName, unit: variant.unit.trim() || input.unit, price: variantPrice, stock: variantStock };
    });

    const userData = await getCurrentAuthenticatedUser();
    if (!userData) throw new Error('Please sign in before adding products.');

    const { data: store, error: storeError } = await supabase
      .from('stores')
      .select('id')
      .eq('owner_id', userData.id)
      .maybeSingle();
    if (storeError) throw storeError;
    if (!store) throw new Error('Create your store before adding products.');

    let imageUrl = input.imageUri;
    if (input.imageUri && !input.imageUri.startsWith('http')) {
      if (!input.imageBase64) throw new Error('Could not read the selected image. Please choose it again.');
      const upload = await uploadSecureImage({
        base64: input.imageBase64,
        mimeType: input.imageMimeType,
        purpose: 'product-image',
      });
      if (!upload.publicUrl) throw new Error('The image upload service did not return a public image URL.');
      imageUrl = upload.publicUrl;
    }

    const productPayload = {
      store_id: store.id,
      name: input.name.trim(),
      price,
      unit: input.unit,
      category: input.category,
      image_url: imageUrl,
      description: input.description.trim() || null,
      stock_quantity: stockQuantity,
      variant_options: variants,
      blending_available: input.blendingAvailable === true,
      blending_fee: input.blendingAvailable === true ? blendingFee : 0,
      is_available: (stockQuantity > 0 || variants.some((variant) => variant.stock > 0)) && input.available,
    };
    const productRequest = productId
      ? supabase.from('products').update(productPayload).eq('id', productId)
      : supabase.from('products').insert(productPayload);
    const { data: savedProduct, error: productError } = await productRequest.select('id').single();
    if (productError) throw productError;

    return {
      id: savedProduct.id,
      name: input.name.trim(),
      store: storeName || 'Your store',
      price: `${formatCurrency(price)} / ${input.unit}`,
      category: input.category,
      imageUrl: imageUrl || undefined,
      quantity: input.quantity,
      unit: input.unit,
      variants,
      description: input.description.trim() || undefined,
      blendingAvailable: input.blendingAvailable === true,
      blendingFee: input.blendingAvailable === true ? blendingFee : 0,
      isAvailable: (stockQuantity > 0 || variants.some((variant) => variant.stock > 0)) && input.available,
    } satisfies Product;
  };

  const addProduct = async () => {
    setAuthError('');
    setIsSavingProduct(true);
    try {
      const product = await saveProductListing({
        name: newProductName,
        price: newProductPrice,
        quantity: newProductQuantity,
        unit: newProductUnit,
        category: newProductCategory,
        imageUri: newProductImage,
        imageBase64: newProductImageBase64,
        imageMimeType: newProductImageMimeType,
        description: newProductDescription,
        available: newProductAvailable,
        blendingAvailable: newProductBlendingAvailable,
        blendingFee: newProductBlendingFee,
        variants: newProductVariants,
      }, editingProductId);
      setInventory((current) => editingProductId
        ? current.map((item) => item.id === editingProductId ? product : item)
        : [...current, product]);
      setNewProductName('');
      setNewProductPrice('');
      setNewProductImage(null);
      setNewProductImageBase64(null);
      setNewProductImageMimeType('image/jpeg');
      setNewProductQuantity('');
      setNewProductVariants([]);
      setNewProductUnit('kg');
      setNewProductCategory('Produce');
      setNewProductDescription('');
      setNewProductBlendingAvailable(false);
      setNewProductBlendingFee('');
      setNewProductAvailable(true);
      setEditingProductId(null);
      setScreen('sellerDashboard');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to add product.'));
    } finally {
      setIsSavingProduct(false);
    }
  };

  const prepareBulkProductDrafts = (assets: ImagePicker.ImagePickerAsset[]) => {
    const remainingSlots = 10 - bulkProductDrafts.length;
    if (remainingSlots <= 0) {
      setBulkProductError('You can add up to 10 products per batch. Publish or remove a product to continue.');
      return;
    }
    const accepted: BulkProductDraft[] = [];
    const rejected: string[] = [];
    assets.slice(0, remainingSlots).forEach((asset, index) => {
      if (!asset.base64) {
        rejected.push(asset.fileName || `Photo ${index + 1} (over 5 MB or unreadable)`);
        return;
      }
      let mimeType: string;
      try {
        mimeType = decodeAndValidateImage(asset.base64, asset.mimeType).mimeType;
      } catch {
        rejected.push(asset.fileName || `Photo ${index + 1} (invalid format or over 5 MB)`);
        return;
      }
      accepted.push({
        id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        imageUri: asset.uri,
        imageBase64: asset.base64,
        imageMimeType: mimeType,
        name: '',
        category: '',
        price: '',
        quantity: '',
        unit: 'kg',
      });
    });
    if (accepted.length) setBulkProductDrafts((current) => [...current, ...accepted]);
    setBulkProductError(rejected.length
      ? `Skipped ${rejected.join(', ')}. Choose JPG, PNG, or WebP photos smaller than 5 MB.`
      : assets.length > remainingSlots ? 'Only the first 10 products in this batch were added.' : '');
  };

  const chooseBulkProductImages = async () => {
    setBulkProductError('');
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) throw new Error('Allow photo access to choose product photos.');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 10,
        allowsEditing: false,
        base64: true,
        quality: 0.65,
      });
      if (!result.canceled) prepareBulkProductDrafts(result.assets);
    } catch (error: unknown) {
      setBulkProductError(getErrorMessage(error, 'Unable to open the photo library.'));
    }
  };

  const takeBulkProductPhoto = async () => {
    setBulkProductError('');
    try {
      if (bulkProductDrafts.length >= 10) throw new Error('You can add up to 10 products per batch.');
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error('Allow camera access to take product photos.');
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        base64: true,
        quality: 0.65,
      });
      if (!result.canceled) prepareBulkProductDrafts(result.assets);
    } catch (error: unknown) {
      setBulkProductError(getErrorMessage(error, 'Unable to take a product photo.'));
    }
  };

  const publishBulkProducts = async () => {
    setBulkProductError('');
    if (!bulkProductDrafts.length) {
      setBulkProductError('Add at least one product photo first.');
      return;
    }
    setIsSavingBulkProducts(true);
    const failedDrafts: BulkProductDraft[] = [];
    const savedProducts: Product[] = [];
    const errors: string[] = [];
    for (const [index, draft] of bulkProductDrafts.entries()) {
      try {
        savedProducts.push(await saveProductListing({
          name: draft.name,
          price: draft.price,
          quantity: draft.quantity,
          unit: draft.unit,
          category: draft.category,
          imageUri: draft.imageUri,
          imageBase64: draft.imageBase64,
          imageMimeType: draft.imageMimeType,
          description: '',
          available: true,
        }));
      } catch (error: unknown) {
        failedDrafts.push(draft);
        errors.push(`${draft.name.trim() || `Photo ${index + 1}`}: ${getErrorMessage(error, 'Could not publish.')}`);
      }
    }
    if (savedProducts.length) {
      setInventory((current) => [...current, ...savedProducts]);
      setBulkProductDrafts(failedDrafts);
    }
    if (errors.length) {
      setBulkProductError(`${savedProducts.length} published; ${errors.length} need attention. ${errors.join(' ')}`);
      setIsSavingBulkProducts(false);
      return;
    }
    setBulkProductDrafts([]);
    setScreen('sellerDashboard');
    notify(`${savedProducts.length} product${savedProducts.length === 1 ? '' : 's'} published`);
    setIsSavingBulkProducts(false);
  };

  const editProduct = (product: Product) => {
    setEditingProductId(product.id || null);
    setNewProductName(product.name);
    setNewProductPrice(String(parsePriceAmount(product.price)));
    setNewProductImage(product.imageUrl || null);
    setNewProductImageBase64(null);
    setNewProductImageMimeType('image/jpeg');
    setNewProductQuantity(product.quantity || '');
    setNewProductVariants((product.variants || []).map((variant) => ({
      id: variant.id,
      name: variant.name,
      unit: variant.unit,
      price: String(variant.price),
      stock: String(variant.stock),
    })));
    setNewProductUnit(product.unit || 'kg');
    setNewProductCategory(product.category || 'Produce');
    setNewProductDescription(product.description || '');
    setNewProductBlendingAvailable(product.blendingAvailable ?? false);
    setNewProductBlendingFee(product.blendingAvailable ? String(product.blendingFee || 0) : '');
    setNewProductAvailable(product.isAvailable ?? false);
    setScreen('addProduct');
  };

  const deleteProduct = async (product: Product) => {
    try {
      if (!isSupabaseConfigured || !product.id) throw new Error('This listing is not connected to the marketplace.');
      const { error } = await supabase.from('products').delete().eq('id', product.id);
      if (error) throw error;
      setInventory((current) => current.filter((item) => item.id !== product.id));
      notify(`${product.name} removed from inventory`);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to remove product.'));
    }
  };

  const setProductAvailability = async (product: Product, isAvailable: boolean) => {
    try {
      if (!isSupabaseConfigured || !product.id) throw new Error('This listing is not connected to the marketplace.');
      if (isAvailable && Number(product.quantity || 0) <= 0 && !(product.variants || []).some((variant) => variant.stock > 0)) {
        throw new Error('Add stock before making this product available.');
      }
      const { error } = await supabase.from('products').update({ is_available: isAvailable }).eq('id', product.id);
      if (error) throw error;
      setInventory((current) => current.map((item) => item.id === product.id ? { ...item, isAvailable } : item));
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update product availability.'));
    }
  };

  const saveBulkStock = async () => {
    const updates = inventory.filter((product) => product.id && stockDrafts[product.id] !== undefined);
    if (updates.length === 0) {
      setDashboardNotice('Enter stock counts for at least one product.');
      return;
    }
    if (updates.some((product) => !/^\d+$/.test(stockDrafts[product.id!]))) {
      setDashboardNotice('Stock counts must be whole numbers of zero or more.');
      return;
    }
    setIsSavingBulkStock(true);
    setDashboardNotice('');
    try {
      const { error } = await supabase.rpc('bulk_update_store_stock', {
        p_product_ids: updates.map((product) => product.id!),
        p_quantities: updates.map((product) => Number(stockDrafts[product.id!])),
      });
      if (error) throw error;
      const counts = new Map(updates.map((product) => [product.id, Number(stockDrafts[product.id!])]));
      setInventory((current) => current.map((product) => product.id && counts.has(product.id)
        ? { ...product, quantity: String(counts.get(product.id)), isAvailable: (counts.get(product.id) || 0) > 0 }
        : product));
      setStockDrafts({});
      setDashboardNotice(`Updated stock for ${updates.length} ${updates.length === 1 ? 'product' : 'products'}.`);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update stock.'));
    } finally {
      setIsSavingBulkStock(false);
    }
  };

  const dispatchOrderProgress = async (orderId: string) => {
    const { error } = await supabase.functions.invoke('notify-order-event', {
      body: { event_type: 'order_progress', order_id: orderId },
    });
    if (error) throw error;
  };

  const advanceSellerOrder = async (order: { dbId: string; status: string }) => {
    const nextStatus: Record<string, string> = {
      pending: 'accepted',
      accepted: 'preparing',
      preparing: 'ready',
    };
    const status = nextStatus[order.status];
    if (!status) return;
    try {
      const { data, error } = await supabase.rpc('advance_seller_order', {
        p_order_id: order.dbId,
        p_expected_status: order.status,
      });
      if (error) throw error;
      const progress = data as { overall_status?: unknown; order_status_changed?: unknown } | null;
      if (!progress
        || typeof progress.overall_status !== 'string'
        || typeof progress.order_status_changed !== 'boolean') {
        throw new Error('GetBuy could not confirm the seller order update.');
      }
      const overallStatus = progress.overall_status;
      setSellerOrders((current) => current.map((item) => item.dbId === order.dbId ? { ...item, status } : item));
      let progressPushFailed = false;
      if (progress.order_status_changed) {
        try {
          await dispatchOrderProgress(order.dbId);
        } catch (notificationError: unknown) {
          progressPushFailed = true;
          console.error('Order status was updated, but progress push notification dispatch failed.', notificationError);
        }
      }
      if (status === 'ready') {
        try {
          const { data: split } = await supabase.from('monnify_order_splits')
            .select('id')
            .eq('order_id', order.dbId)
            .maybeSingle();
          if (split?.id) {
            const { data: payout, error: payoutError } = await supabase.functions.invoke('monnify-seller-payout', {
              body: { split_id: split.id },
            });
            if (payoutError) throw payoutError;
            if (payout?.status === 'paid') {
              setDashboardNotice('Order marked ready. Your vendor payout was sent successfully.');
            } else if (payout?.status === 'processing') {
              setDashboardNotice('Order marked ready. Your vendor payout is processing.');
            }
          }
        } catch (payoutError: unknown) {
          console.error('Vendor payout could not start after packing.', payoutError);
        }
      }
      if (status === 'ready' && overallStatus === 'ready') {
        try {
          const { error: notificationError } = await supabase.functions.invoke('notify-order-event', {
            body: { event_type: 'order_ready', order_id: order.dbId },
          });
          if (notificationError) throw notificationError;
          setDashboardNotice(progressPushFailed
            ? 'Order marked ready. Matching riders can see it, but the buyer progress push could not be sent.'
            : 'Order marked ready. Matching available riders can now see it.');
        } catch (notificationError: unknown) {
          console.error('Order is ready, but rider push notification dispatch failed.', notificationError);
          setDashboardNotice('Order marked ready. Matching riders can see it in the app, but push notification delivery failed.');
        }
      } else if (status === 'ready') {
        setDashboardNotice('Your items are ready. The order will be sent to riders after the other sellers finish preparing their items.');
      } else if (progressPushFailed) {
        setDashboardNotice('Order status updated, but the buyer progress push notification could not be sent.');
      }
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update this order.'));
    }
  };

  const resetPassword = async () => {
    if (!email.trim()) {
      setRecoveryError('Enter your email address first.');
      return;
    }
    if (!isValidEmailAddress(email)) {
      setRecoveryError(INVALID_EMAIL_ADDRESS_MESSAGE);
      return;
    }
    if (!isSupabaseConfigured) {
      setRecoveryError('Password reset requires Supabase configuration.');
      return;
    }
    setRecoveryError('');
    setRecoveryNotice('');
    setIsSendingRecoveryCode(true);
    try {
      const { error } = await supabase.functions.invoke('request-password-reset', {
        body: { email: email.trim() },
      });
      if (error) {
        setRecoveryError(await getFunctionErrorMessage(error, 'Unable to send a password reset email.'));
        return;
      }
      setRecoveryCode('');
      setRecoveryNotice(`We’ve sent a verification code to ${email.trim()}.`);
      setScreen('verifyRecovery');
    } catch (error: unknown) {
      setRecoveryError(getErrorMessage(error, 'Unable to send a password reset email.'));
    } finally {
      setIsSendingRecoveryCode(false);
    }
  };

  const verifyRecoveryCode = async () => {
    const token = recoveryCode.trim();
    if (!isValidEmailOtp(token)) {
      setRecoveryError('Enter the verification code from your email.');
      return;
    }
    setIsSubmittingRecovery(true);
    setRecoveryError('');
    setRecoveryNotice('');
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token,
        type: 'recovery',
      });
      if (error) throw error;
      setRecoveryCode('');
      setScreen('newPassword');
    } catch (error: unknown) {
      setRecoveryError(getErrorMessage(error, 'That verification code is invalid or expired.'));
    } finally {
      setIsSubmittingRecovery(false);
    }
  };

  const updateRecoveredPassword = async () => {
    setRecoveryError('');
    setRecoveryNotice('');
    if (newPassword.length < 8) {
      setRecoveryError('Choose a password with at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setRecoveryError('Passwords do not match.');
      return;
    }
    setIsSubmittingRecovery(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setRecoveryNotice('Password updated successfully.');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (error: unknown) {
      setRecoveryError(getErrorMessage(error, 'Unable to update your password.'));
    } finally {
      setIsSubmittingRecovery(false);
    }
  };

  const finishPasswordRecovery = async () => {
    setIsSubmittingRecovery(true);
    setRecoveryError('');
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setCurrentUserId(null);
      setPassword('');
      setScreen('signin');
      setAuthError('');
      setRecoveryNotice('');
    } catch (error: unknown) {
      setRecoveryError(getErrorMessage(error, 'Password changed, but we could not return you to sign in.'));
    } finally {
      setIsSubmittingRecovery(false);
    }
  };

  const confirmOrder = async () => {
    setAuthError('');
    if (!location.trim()) {
      setAuthError('Enter your delivery address before placing the order.');
      return;
    }
    const checkoutLines = selectedCartLines;
    const cartItems = checkoutLines.map((line) => ({
      product_id: line.product.id,
      variant_id: line.variant?.id || null,
      quantity: line.quantity,
      blending_requested: line.blendingRequested,
      blending_note: line.blendingRequested ? line.blendingNote.trim() : '',
    }));
    if (cartItems.length === 0 || cartItems.some((item) => !item.product_id)) {
      setAuthError('Select at least one valid cart item before placing the order.');
      return;
    }
    if (cartItems.length > 100) {
      setAuthError('This cart has too many different items. Remove some items before checkout.');
      return;
    }
    if (cart.length === 0) {
      setAuthError('Your cart contains no orderable items. Review your cart and try again.');
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Placing an order requires the marketplace connection. Please try again later.');
      return;
    }
    setIsSubmittingOrder(true);
    let createdOrderId = '';
    const removeCheckedOutLines = () => {
      const checkedOutKeys = new Set(checkoutLines.map((line) => line.key));
      setCart((current) => current.filter((line) => !checkedOutKeys.has(line.key)));
      setSelectedCartKeys((current) => new Set([...current].filter((key) => !checkedOutKeys.has(key))));
      setPromoCode('');
      setPromoDiscount(0);
      setPromoMessage('');
    };
    try {
      const productIds = [...new Set(checkoutLines.map((line) => line.product.id).filter((id): id is string => Boolean(id)))];
      const { data: currentProductRows, error: currentProductsError } = await supabase.from('products')
        .select('id, name, price, unit, stock_quantity, is_available, variant_options, blending_available, blending_fee')
        .in('id', productIds);
      if (currentProductsError) throw currentProductsError;
      const currentProducts = new Map((currentProductRows || []).map((product) => [product.id, product]));
      let checkoutNeedsReview = false;
      const refreshedLines = new Map<string, CartLine>();

      for (const line of checkoutLines) {
        const currentProduct = line.product.id ? currentProducts.get(line.product.id) : undefined;
        if (!currentProduct) {
          checkoutNeedsReview = true;
          refreshedLines.set(line.key, { ...line, product: { ...line.product, isAvailable: false } });
          continue;
        }
        const variants = (currentProduct.variant_options || []) as ProductVariant[];
        const currentVariant = line.variant
          ? variants.find((variant) => variant.id === line.variant?.id)
          : undefined;
        const currentUnitPrice = Number(currentVariant?.price ?? currentProduct.price)
          + (line.blendingRequested ? Number(currentProduct.blending_fee || 0) : 0);
        const availableStock = Number(currentVariant?.stock ?? currentProduct.stock_quantity);
        const unavailable = !currentProduct.is_available
          || (line.variant !== undefined && !currentVariant)
          || (line.blendingRequested && currentProduct.blending_available !== true)
          || availableStock < line.quantity;
        const priceChanged = Math.round(currentUnitPrice * 100)
          !== Math.round(getCartLineUnitPrice(line) * 100);
        const unitChanged = currentProduct.unit !== line.product.unit
          || Boolean(currentVariant && line.variant
            && (currentVariant.name !== line.variant.name || currentVariant.unit !== line.variant.unit));
        if (unavailable || priceChanged || unitChanged) checkoutNeedsReview = true;
        refreshedLines.set(line.key, {
          ...line,
          variant: currentVariant,
          product: {
            ...line.product,
            name: currentProduct.name,
            price: `${formatCurrency(Number(currentProduct.price))} / ${currentProduct.unit}`,
            quantity: String(currentProduct.stock_quantity),
            unit: currentProduct.unit,
            isAvailable: currentProduct.is_available,
            variants,
            blendingAvailable: currentProduct.blending_available === true,
            blendingFee: Number(currentProduct.blending_fee || 0),
          },
        });
      }

      if (checkoutNeedsReview) {
        setCart((current) => current.map((line) => refreshedLines.get(line.key) || line));
        setAuthError('A product price, stock, unit, or preparation option changed. We refreshed your cart; review it before placing the order.');
        return;
      }

      if (usePaymentSimulator) {
        const { data, error } = await supabase.functions.invoke('payment-simulator', {
          body: {
            action: 'checkout',
            delivery_address: location.trim(),
            delivery_latitude: selectedAddressCoordinates?.latitude ?? null,
            delivery_longitude: selectedAddressCoordinates?.longitude ?? null,
            cart_items: cartItems,
            delivery_slot: deliverySlot,
            promo_code: promoDiscount > 0 ? promoCode.trim() : null,
            delivery_date: deliveryDate,
            loyalty_points: 0,
          },
        });
        if (error) throw error;
        if (typeof data?.order_id !== 'string') throw new Error('The payment simulator did not return a test order.');
        createdOrderId = data.order_id;
      } else {
        const { data, error } = await supabase.functions.invoke('monnify-payment', {
          body: {
            action: 'checkout',
            delivery_address: location.trim(),
            delivery_latitude: selectedAddressCoordinates?.latitude ?? null,
            delivery_longitude: selectedAddressCoordinates?.longitude ?? null,
            cart_items: cartItems,
            return_url: getMonnifyReturnUrl(),
            payment_method: paymentMethod,
            delivery_slot: deliverySlot,
            promo_code: promoDiscount > 0 ? promoCode.trim() : null,
            delivery_date: deliveryDate,
            loyalty_points: 0,
          },
        });
        if (error) throw error;
        if (typeof data?.order_id !== 'string') throw new Error('Monnify did not return a valid order.');
        createdOrderId = data.order_id;
      }
      removeCheckedOutLines();
      setSelectedOrder(null);
      setToast('Order created. Pay once; the seller will be notified after payment succeeds.');
      setScreen('orders');
    } catch (error: unknown) {
      if (createdOrderId) {
        setToast('Your order was created. Open it to continue to payment.');
        setScreen('orders');
      } else {
        setAuthError(await getFunctionErrorMessage(error, 'Unable to place your order. Please try again.'));
      }
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const startOrderPayment = async (order: Order) => {
    setIsSubmittingOrder(true);
    setAuthError('');
    setPaymentCheckMessage('');
    let monnifyPopup: Window | null = null;
    try {
      if (!order.paymentSimulated && Platform.OS === 'web') {
        monnifyPopup = window.open('about:blank', '_blank');
        if (!monnifyPopup) {
          throw new Error('Allow pop-ups for GetBuy to open the Monnify checkout page, then try again.');
        }
      }
      const { data: total, error: approvalError } = await supabase.rpc('approve_order_delivery_fees', {
        p_order_id: order.dbId,
      });
      if (approvalError) throw approvalError;
      if (typeof total !== 'number' && typeof total !== 'string') {
        throw new Error('GetBuy could not confirm the approved delivery total.');
      }
      const approvedOrder = {
        ...order,
        total: Number(total),
        deliveryFulfillments: order.deliveryFulfillments.map((fulfillment) => ({
          ...fulfillment,
          status: 'approved',
        })),
      };
      setSelectedOrder(approvedOrder);
      setOrders((current) => current.map((item) => item.dbId === order.dbId ? approvedOrder : item));

      if (order.paymentSimulated) {
        const { data, error } = await supabase.functions.invoke('payment-simulator', {
          body: { action: 'start_payment', order_id: order.dbId },
        });
        if (error) throw error;
        if (data?.prepared !== true) throw new Error('The test payment was not prepared.');
        setSelectedOrder({ ...approvedOrder, paymentSimulated: true });
        setOrders((current) => current.map((item) => item.dbId === order.dbId
          ? { ...approvedOrder, paymentSimulated: true }
          : item));
        setPaymentCheckMessage('Your fixed delivery fees are confirmed. Choose a simulated payment result below. No money will move.');
        setScreen('tracking');
        return;
      }

      const returnUrl = getMonnifyReturnUrl();
      const { data, error } = await supabase.functions.invoke('monnify-payment', {
        body: {
          action: 'start_payment',
          order_id: order.dbId,
          payment_method: paymentMethod,
          return_url: returnUrl,
        },
      });
      if (error) throw error;
      if (typeof data?.checkout_url !== 'string') throw new Error('Monnify did not return a valid checkout session.');
      if (monnifyPopup) {
        monnifyPopup.location.href = data.checkout_url;
        monnifyPopup.focus();
        setToast('Monnify checkout opened. Return to GetBuy to check your payment.');
        setScreen('orders');
        return;
      }

      await WebBrowser.openAuthSessionAsync(data.checkout_url, returnUrl);
      const { data: verification, error: verifyError } = await supabase.functions.invoke('monnify-payment', {
        body: { action: 'verify', order_id: order.dbId },
      });
      if (verifyError) throw verifyError;
      if (verification?.paid === true && verification.cancelled !== true) {
        setToast('Payment confirmed. Sellers can now prepare your order.');
        setOrders((current) => current.map((item) => item.dbId === order.dbId
          ? { ...approvedOrder, paymentStatus: 'paid' }
          : item));
        setScreen('orders');
      } else {
        setToast('Payment is still pending. Check its status from your order details before trying again.');
        setScreen('orders');
      }
    } catch (error: unknown) {
      if (monnifyPopup) monnifyPopup.close();
      setAuthError(await getFunctionErrorMessage(error, 'Unable to approve delivery fees and start payment.'));
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const confirmOrderReceived = async (order: Order) => {
    setIsConfirmingReceived(true);
    setAuthError('');
    try {
      const { error } = await supabase.rpc('confirm_order_received', { p_order_id: order.id });
      if (error) throw error;
      const confirmedAt = new Date().toISOString();
      const updatedOrder = { ...order, buyerConfirmedAt: confirmedAt };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((item) => item.id === order.id ? updatedOrder : item));
      if (order.paymentMethod === 'monnify' && !order.paymentSimulated) {
        try {
          const { data, error: payoutError } = await supabase.functions.invoke('monnify-rider-payout', {
            body: { action: 'process_order', order_id: order.dbId },
          });
          if (payoutError) throw payoutError;
          const statuses = (data?.transfers || []).map((transfer: { status?: string }) => transfer.status);
          if (statuses.length === 0 || statuses.includes('failed')
            || statuses.some((status: string | undefined) => !['paid', 'processing'].includes(status || ''))) {
            notify('Receipt confirmed. A rider transfer needs finance review.');
          } else if (statuses.includes('processing')) {
            notify('Receipt confirmed. Monnify is processing the rider transfer.');
          } else if (statuses.every((status: string) => status === 'paid')) {
            notify('Receipt confirmed. Rider payout sent through Monnify.');
          }
        } catch (payoutError: unknown) {
          console.error('Buyer receipt was confirmed, but the Monnify rider payout could not start.', payoutError);
          notify('Receipt confirmed. Rider payout could not start yet and needs finance review.');
        }
      } else if (order.paymentSimulated) {
        notify('Receipt confirmed. Test orders do not generate rider payouts.');
      } else {
        notify('Receipt confirmed. Rider payout is now eligible after the cash remittance is confirmed.');
      }
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to confirm order receipt.'));
    } finally {
      setIsConfirmingReceived(false);
    }
  };

  const requestOrderCancellation = async (order: Order) => {
    const reason = cancellationReasons[order.id]?.trim() || '';
    if (reason.length < 5) {
      setDashboardNotice('Add a cancellation reason with at least 5 characters.');
      return;
    }
    setDashboardNotice('');
    setIsRequestingCancellation(true);
    try {
      const { data: requestId, error } = await supabase.rpc('request_order_cancellation', {
        p_order_id: order.dbId,
        p_reason: reason,
      });
      if (error) throw error;
      const { data: request, error: requestError } = await supabase.from('order_cancellation_requests')
        .select('id, order_id, buyer_id, reason, status, admin_note, created_at')
        .eq('id', requestId)
        .single();
      if (requestError) throw requestError;
      setCancellationRequests((current) => [request as CancellationRequest, ...current.filter((item) => item.id !== request.id)]);
      setCancellationReasons((current) => ({ ...current, [order.id]: '' }));
      if (request.status === 'approved') {
        setOrders((current) => current.map((item) => item.id === order.id ? { ...item, status: 'cancelled' } : item));
        setSelectedOrder((current) => current?.id === order.id ? { ...current, status: 'cancelled' } : current);
        setDashboardNotice('Your order was cancelled. Any eligible online refund will be processed manually.');
      } else {
        setDashboardNotice('Your cancellation request was sent for admin review.');
      }
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to request cancellation.'));
    } finally {
      setIsRequestingCancellation(false);
    }
  };

  const checkMonnifyPayment = async (order: Order) => {
    setIsCheckingPayment(true);
    setPaymentCheckMessage('');
    setAuthError('');
    try {
      const { data, error } = await supabase.functions.invoke('monnify-payment', {
        body: { action: 'verify', order_id: order.id },
      });
      if (error) throw error;
      if (data?.paid !== true) {
        setPaymentCheckMessage('Monnify still reports this payment as pending. If you have just paid, wait briefly and check again.');
        return;
      }
      const updatedOrder = { ...order, paymentStatus: 'paid' };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((item) => item.id === order.id ? updatedOrder : item));
      if (data?.cancelled === true) {
        setPaymentCheckMessage('Payment completed after this order was cancelled. A manual refund is pending review; please do not pay again.');
        const { data: refund, error: refundError } = await supabase.from('order_refunds')
          .select('id, order_id, buyer_id, amount, status, provider_reference, admin_note, created_at')
          .eq('order_id', order.dbId)
          .maybeSingle();
        if (refundError) throw refundError;
        if (refund) setRefundRequests((current) => [refund as RefundRequest, ...current.filter((item) => item.id !== refund.id)]);
        return;
      }
      setPaymentCheckMessage('Payment confirmed by Monnify.');
      const { error: notificationError } = await supabase.functions.invoke('notify-order-event', {
        body: { event_type: 'new_order', order_id: order.id },
      });
      if (notificationError) {
        console.error('Payment was confirmed, but seller notification dispatch failed.', notificationError);
        notify('Payment confirmed. Seller notification is pending.');
      } else {
        notify('Payment confirmed. Seller has been notified.');
      }
    } catch (error: unknown) {
      setAuthError(await getFunctionErrorMessage(error, 'Unable to verify this Monnify payment.'));
    } finally {
      setIsCheckingPayment(false);
    }
  };

  const recordPaymentSimulation = async (order: Order, result: 'success' | 'failure') => {
    setIsCheckingPayment(true);
    setPaymentCheckMessage('');
    setAuthError('');
    try {
      const { data, error } = await supabase.functions.invoke('payment-simulator', {
        body: { action: 'result', order_id: order.id, result },
      });
      if (error) throw error;
      if (data?.result !== (result === 'success' ? 'paid' : 'failed')) {
        throw new Error('The payment simulator returned an unexpected result.');
      }
      const updatedOrder = {
        ...order,
        paymentStatus: result === 'success' ? 'paid' : 'failed',
        status: result === 'success' ? order.status : 'cancelled',
      };
      setSelectedOrder(updatedOrder);
      setOrders((current) => current.map((item) => item.id === order.id ? updatedOrder : item));
      setPaymentCheckMessage(result === 'success'
        ? 'Test payment successful. No money moved; the order is now available to the seller.'
        : 'Test payment unsuccessful. The order was cancelled and its stock was released.');
      if (result === 'success') {
        const { error: notificationError } = await supabase.functions.invoke('notify-order-event', {
          body: { event_type: 'new_order', order_id: order.id },
        });
        if (notificationError) {
          console.error('Test payment succeeded, but seller notification dispatch failed.', notificationError);
          setPaymentCheckMessage('Test payment successful. The order is available to the seller, but the notification could not be sent.');
        }
      }
    } catch (error: unknown) {
      setAuthError(await getFunctionErrorMessage(error, 'Unable to record the simulated payment result.'));
    } finally {
      setIsCheckingPayment(false);
    }
  };

  const chooseVerificationPhoto = async (key: VerificationPhotoKey) => {
    setDashboardNotice('');
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) throw new Error('Allow photo access to choose a verification photo.');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        base64: true,
        quality: 0.8,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset.base64) throw new Error('Could not read the selected photo. Please choose it again.');
      const image = decodeAndValidateImage(asset.base64, asset.mimeType);
      setVerificationPhotos((current) => ({
        ...current,
        [key]: { uri: asset.uri, base64: asset.base64, mimeType: image.mimeType },
      }));
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to select a verification photo.'));
    }
  };

  const uploadVerificationPhoto = async (key: VerificationPhotoKey) => {
    const photo = verificationPhotos[key];
    if (!photo) throw new Error('Add all requested verification photos before submitting.');
    const documentType = key === 'sellerId'
      ? 'seller_id'
      : key === 'driverLicense'
        ? 'driver_license'
        : key;
    const { path } = await uploadSecureImage({
      base64: photo.base64,
      mimeType: photo.mimeType,
      purpose: 'verification-document',
      documentType,
    });
    return path;
  };

  const requestStoreVerification = async () => {
    setDashboardNotice('');
    if (!sellerStoreId) {
      setDashboardNotice('Save your store profile before requesting verification.');
      return;
    }
    setIsSubmittingVerification(true);
    const uploadedPaths: string[] = [];
    try {
      const storefrontPath = await uploadVerificationPhoto('storefront');
      uploadedPaths.push(storefrontPath);
      const sellerIdPath = await uploadVerificationPhoto('sellerId');
      uploadedPaths.push(sellerIdPath);
      const { data, error } = await supabase.rpc('request_store_verification', {
        p_store_id: sellerStoreId,
        p_storefront_photo_path: storefrontPath,
        p_seller_id_path: sellerIdPath,
      });
      if (error) throw error;
      setStoreVerificationStatus(data === 'pending' ? 'pending' : 'unverified');
      setVerificationPhotos((current) => {
        const remaining = { ...current };
        delete remaining.storefront;
        delete remaining.sellerId;
        return remaining;
      });
      setDashboardNotice('Verification requested. GetBuy will review your store details and contact you.');
    } catch (error: unknown) {
      if (uploadedPaths.length) {
        const { error: cleanupError } = await supabase.storage.from('verification-documents').remove(uploadedPaths);
        if (cleanupError) console.warn('Unable to remove verification photos after submission failed.', cleanupError);
      }
      setDashboardNotice(getErrorMessage(error, 'Unable to request store verification.'));
    } finally {
      setIsSubmittingVerification(false);
    }
  };

  const requestRiderVerification = async () => {
    setDashboardNotice('');
    setIsSubmittingVerification(true);
    const uploadedPaths: string[] = [];
    try {
      const platePath = await uploadVerificationPhoto('plate');
      uploadedPaths.push(platePath);
      const roadworthinessPath = await uploadVerificationPhoto('roadworthiness');
      uploadedPaths.push(roadworthinessPath);
      const driverLicensePath = await uploadVerificationPhoto('driverLicense');
      uploadedPaths.push(driverLicensePath);
      const { data, error } = await supabase.rpc('request_rider_verification', {
        p_plate_number: riderPlateNumber.trim(),
        p_plate_photo_path: platePath,
        p_roadworthiness_photo_path: roadworthinessPath,
        p_driver_license_photo_path: driverLicensePath,
      });
      if (error) throw error;
      setRiderVerificationStatus(data === 'pending' ? 'pending' : 'unverified');
      setDashboardNotice('Rider verification submitted. You’ll be notified after the review.');
      setVerificationPhotos((current) => {
        const remaining = { ...current };
        delete remaining.plate;
        delete remaining.roadworthiness;
        delete remaining.driverLicense;
        return remaining;
      });
    } catch (error: unknown) {
      if (uploadedPaths.length) {
        const { error: cleanupError } = await supabase.storage.from('verification-documents').remove(uploadedPaths);
        if (cleanupError) console.warn('Unable to remove rider verification photos after submission failed.', cleanupError);
      }
      setDashboardNotice(getErrorMessage(error, 'Unable to submit rider verification.'));
    } finally {
      setIsSubmittingVerification(false);
    }
  };

  const reviewStoreVerification = async (storeId: string, approved: boolean) => {
    setDashboardNotice('');
    setIsReviewingVerification(storeId);
    try {
      const { error } = await supabase.rpc('review_store_verification', {
        p_store_id: storeId,
        p_approved: approved,
      });
      if (error) throw error;
      setVerificationRequests((requests) => requests.filter((request) => request.store_id !== storeId));
      setAdminSnapshot((current) => current ? {
        ...current,
        metrics: {
          ...current.metrics,
          pending_verification: Math.max(0, current.metrics.pending_verification - 1),
        },
        stores: current.stores.map((store) => store.id === storeId
          ? { ...store, verification_status: approved ? 'verified' : 'rejected' }
          : store),
      } : current);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update store verification.'));
    } finally {
      setIsReviewingVerification(null);
    }
  };

  const reviewRiderVerification = async (request: RiderVerificationRequest, approved: boolean) => {
    setDashboardNotice('');
    setIsReviewingVerification(request.verification_id);
    try {
      const { error } = await supabase.rpc('review_rider_verification', {
        p_verification_id: request.verification_id,
        p_approved: approved,
      });
      if (error) throw error;
      setRiderVerificationRequests((requests) => requests.filter((item) => item.verification_id !== request.verification_id));
      setAdminSnapshot((current) => current ? {
        ...current,
        metrics: {
          ...current.metrics,
          pending_rider_verification: Math.max(0, current.metrics.pending_rider_verification - 1),
        },
        delivery_partners: current.delivery_partners.map((rider) => rider.id === request.rider_id
          ? {
            ...rider,
            verification_status: approved ? 'verified' : 'rejected',
            plate_number: request.plate_number,
          }
          : rider),
      } : current);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update rider verification.'));
    } finally {
      setIsReviewingVerification(null);
    }
  };

  const setAdminProductAvailability = async (product: AdminProductRow) => {
    setDashboardNotice('');
    setAdminProductBusyId(product.id);
    try {
      const { error } = await supabase.rpc('admin_set_product_availability', {
        p_product_id: product.id,
        p_is_available: !product.is_available,
      });
      if (error) throw error;
      setAdminSnapshot((current) => current ? {
        ...current,
        products: current.products.map((item) => item.id === product.id
          ? { ...item, is_available: !product.is_available }
          : item),
      } : current);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update product availability.'));
    } finally {
      setAdminProductBusyId(null);
    }
  };

  const reviewOrderCancellation = async (request: CancellationRequest, approve: boolean) => {
    const note = adminCancellationNotes[request.id] ?? request.admin_note ?? '';
    try {
      const { error } = await supabase.rpc('admin_review_order_cancellation', {
        p_request_id: request.id,
        p_approve: approve,
        p_admin_note: note,
      });
      if (error) throw error;
      setAdminRefreshKey((value) => value + 1);
      setDashboardNotice(approve ? 'Cancellation approved and stock restored.' : 'Cancellation request declined.');
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to review this cancellation request.'));
    }
  };

  const updateOrderRefund = async (refund: RefundRequest) => {
    const draft = adminRefundDrafts[refund.id] || {
      status: refund.status === 'pending_manual' ? 'processing' : refund.status,
      reference: refund.provider_reference || '',
      note: refund.admin_note || '',
    };
    try {
      const { error } = await supabase.rpc('admin_update_order_refund', {
        p_refund_id: refund.id,
        p_status: draft.status,
        p_provider_reference: draft.reference,
        p_admin_note: draft.note,
      });
      if (error) throw error;
      setAdminRefreshKey((value) => value + 1);
      setDashboardNotice('Refund status updated. The buyer has been notified.');
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update refund status.'));
    }
  };

  const contactStoreOwner = async (emailAddress: string) => {
    try {
      await Linking.openURL(`mailto:${emailAddress}`);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to open your email app.'));
    }
  };

  const openSellerStore = async () => {
    setAuthError('');
    if (!isSupabaseConfigured) {
      setAuthError('Store setup requires Supabase configuration.');
      return;
    }
    setIsSavingStore(true);
    try {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Your session has expired. Sign in again before opening your store.');
      const { data: existingStore, error: lookupError } = await supabase
        .from('stores')
        .select('id')
        .eq('owner_id', userData.id)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (lookupError) throw lookupError;
      const storePayload = {
        name: storeName.trim(),
        category: storeCategory.trim(),
        market_area: storeArea.trim(),
        pickup_details: pickupDetails.trim(),
        description: storeDescription.trim(),
      };
      const storeRequest = existingStore
        ? supabase.from('stores').update(storePayload).eq('id', existingStore.id)
        : supabase.from('stores').insert({ ...storePayload, owner_id: userData.id });
      const { error: storeError } = await storeRequest;
      if (storeError) throw storeError;
      if (isEditingProfile) setStoreVerificationStatus('unverified');
      setIsEditingProfile(false);
      setScreen(isEditingProfile ? 'sellerDashboard' : 'complete');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to open your store.'));
    } finally {
      setIsSavingStore(false);
    }
  };

  const saveBuyerLocation = async () => {
    setAuthError('');
    if (isGuestBrowsing) {
      if (!location.trim()) {
        setAuthError('Enter your delivery location before continuing.');
        return;
      }
      setIsEditingProfile(false);
      setIsGuestBrowsing(true);
      setScreen('dashboard');
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Saving your location requires Supabase configuration.');
      return;
    }
    setIsSavingLocation(true);
    try {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in before saving your location.');
      const { error } = await supabase.from('profiles')
        .update({
          location: location.trim(),
          location_latitude: selectedAddressCoordinates?.latitude ?? null,
          location_longitude: selectedAddressCoordinates?.longitude ?? null,
          area: area.trim(),
          directions: directions.trim(),
        })
        .eq('id', userData.id);
      if (error) throw error;
      const returnScreen = isEditingProfile ? 'dashboard' : 'complete';
      setIsEditingProfile(false);
      setScreen(returnScreen);
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to save your location.'));
    } finally {
      setIsSavingLocation(false);
    }
  };

  const useCurrentLocation = async () => {
    setAuthError('');
    setIsGettingCurrentLocation(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        throw new Error('Location permission was not granted. You can still enter your address manually.');
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      let addressLine = '';
      let nearbyArea = '';
      try {
        const { data, error } = await supabase.functions.invoke('google-places', {
          body: {
            action: 'reverseGeocode',
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
        });
        if (error) throw error;
        if (typeof data?.displayName === 'string') addressLine = data.displayName;
        if (typeof data?.area === 'string') nearbyArea = data.area;
      } catch (error: unknown) {
        console.warn('Google reverse geocoding failed; trying device reverse geocoding.', error);
      }

      if (!addressLine || !nearbyArea) {
        try {
          const [address] = await Location.reverseGeocodeAsync({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          });
          const deviceAddressLine = address
            ? [address.name, [address.streetNumber, address.street].filter(Boolean).join(' '), address.city, address.region, address.postalCode]
              .filter((part, index, parts) => Boolean(part) && parts.indexOf(part) === index)
              .join(', ')
            : '';
          addressLine ||= deviceAddressLine;
          nearbyArea ||= address?.district || address?.subregion || address?.city || address?.region || '';
        } catch (error: unknown) {
          console.warn('Device reverse geocoding failed.', error);
        }
      }

      if (role === 'delivery') {
        if (nearbyArea) {
          setServiceArea(nearbyArea);
          setArea(nearbyArea);
        }
      } else {
        if (nearbyArea) setArea(nearbyArea);
      }

      if (addressLine || nearbyArea) setLocation(addressLine || nearbyArea);
      setSelectedAddressCoordinates({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      });
      if (!nearbyArea) {
        setAuthError(addressLine
          ? 'We found your address but could not identify the area. Enter your neighbourhood or delivery zone manually.'
          : 'We could not identify an area from your current location. Enter your neighbourhood or delivery zone manually.');
      } else {
        notify('Current area added. You can edit it before saving.');
      }
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to get your current location. Enter your address manually instead.'));
    } finally {
      setIsGettingCurrentLocation(false);
    }
  };

  const saveDeliveryProfile = async () => {
    setAuthError('');
    const normalizedPhone = normalizeNigerianMobileNumber(signupPhone);
    if (!normalizedPhone) {
      setAuthError(INVALID_NIGERIAN_PHONE_MESSAGE);
      return;
    }
    if (!isSupabaseConfigured) {
      setAuthError('Delivery profile setup requires Supabase configuration.');
      return;
    }
    try {
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in before setting up delivery.');
      const { error: profileError } = await supabase.from('profiles')
        .update({
          full_name: name.trim(),
          phone_number: normalizedPhone,
          location: location.trim() || serviceArea.trim(),
          area: serviceArea.trim(),
        })
        .eq('id', userData.id);
      if (profileError) throw profileError;
      const { error: partnerError } = await supabase.from('delivery_partners').upsert({
        id: userData.id,
        vehicle_type: vehicle.trim(),
        is_available: false,
      });
      if (partnerError) throw partnerError;
      setIsEditingProfile(false);
      setScreen('deliveryDashboard');
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to save your delivery profile.'));
    }
  };

  const updateDeliveryAvailability = async () => {
    try {
      if (deliveryStatus !== 'Available' && riderVerificationStatus !== 'verified') {
        setDashboardNotice('Complete rider verification and wait for approval before going online.');
        return;
      }
      const nextStatus = deliveryStatus === 'Available' ? false : true;
      const userData = await getCurrentAuthenticatedUser();
      if (!userData) throw new Error('Sign in before changing delivery availability.');
      const { error } = await supabase.from('delivery_partners')
        .update({ is_available: nextStatus })
        .eq('id', userData.id);
      if (error) throw error;
      setDeliveryStatus(nextStatus ? 'Available' : 'Offline');
      setDeliveryDashboardRefreshKey((current) => current + 1);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update delivery availability.'));
    }
  };

  const claimDeliveryOrder = async (orderId: string) => {
    try {
      const { data, error } = await supabase.rpc('claim_delivery_order', { p_order_id: orderId });
      if (error) throw error;
      if (!data) {
        setDeliveryDashboardRefreshKey((current) => current + 1);
        throw new Error('This delivery is no longer available to claim. Your jobs are refreshing.');
      }
      setDashboardNotice('Order accepted. It is now assigned to you.');
      setDeliveryOrders((current) => current.map((order) => order.id === orderId ? { ...order, assignedToCurrent: true } : order));
      setDeliveryDashboardRefreshKey((current) => current + 1);
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to accept this delivery.'));
    }
  };

  const startDeliveryOrder = async (order: DeliveryOrder) => {
    try {
      if (order.fulfillmentId) {
        const { error } = await supabase.rpc('start_delivery_fulfillment', {
          p_fulfillment_id: order.fulfillmentId,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.from('orders')
          .update({ status: 'out_for_delivery', updated_at: new Date().toISOString() })
          .eq('id', order.orderId);
        if (error) throw error;
      }
      setDeliveryOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, status: 'out_for_delivery' }
        : item));
      setDashboardNotice('Order is now marked out for delivery.');
      try {
        await dispatchOrderProgress(order.orderId);
      } catch (notificationError: unknown) {
        console.error('Delivery started, but order progress push notification dispatch failed.', notificationError);
        setDashboardNotice('Delivery started, but the buyer progress push notification could not be sent.');
      }
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to update this delivery.'));
    }
  };

  const captureDeliveryProof = async (orderId: string) => {
    setDashboardNotice('');
    try {
      const order = deliveryOrders.find((item) => item.id === orderId);
      if (!order || !order.assignedToCurrent || order.status !== 'out_for_delivery') {
        throw new Error('Only the assigned rider can add delivery proof for an active delivery.');
      }
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error('Allow camera access to take a delivery proof photo.');
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        base64: true,
        quality: 0.7,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      const base64 = asset.base64;
      if (!base64) throw new Error('Could not read the selected photo. Please choose it again.');
      const image = decodeAndValidateImage(base64, asset.mimeType);
      setDeliveryProofDrafts((current) => ({
        ...current,
        [orderId]: { uri: asset.uri, base64, mimeType: image.mimeType },
      }));
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to select delivery proof.'));
    }
  };

  const finishDeliveryOrder = async (orderId: string) => {
    const photo = deliveryProofDrafts[orderId];
    const otpCode = deliveryOtpDrafts[orderId]?.trim().toUpperCase() || '';
    if (!photo) {
      setDashboardNotice('Add a delivery photo before marking this order delivered.');
      return;
    }
    if (!/^[0-9A-F]{8}$/.test(otpCode)) {
      setDashboardNotice('Enter the buyer’s 8-character handoff code to complete delivery.');
      return;
    }
    setDashboardNotice('');
    setSubmittingDeliveryProofId(orderId);
    try {
      const deliveryOrder = deliveryOrders.find((item) => item.id === orderId);
      if (!deliveryOrder) throw new Error('This delivery is no longer available.');
      const { path: proofPath } = await uploadSecureImage({
        base64: photo.base64,
        mimeType: photo.mimeType,
        purpose: 'delivery-proof',
        orderId: deliveryOrder.orderId,
      });
      if (deliveryOrder.fulfillmentId) {
        const { data, error } = await supabase.rpc('complete_delivery_fulfillment_with_proof', {
          p_fulfillment_id: deliveryOrder.fulfillmentId,
          p_delivery_proof_path: proofPath,
          p_otp_code: otpCode,
        });
        if (error) throw error;
        if (typeof data !== 'string') throw new Error('GetBuy could not confirm the delivery handoff.');
        if (data === 'invalid_code' || data === 'locked' || data === 'expired') {
          setDashboardNotice(data === 'invalid_code'
            ? 'That handoff code is incorrect. Check with the buyer and try again.'
            : data === 'locked'
              ? 'Too many incorrect attempts. Contact GetBuy support before completing this delivery.'
              : 'The handoff code expired. Ask the buyer to reopen the order and reveal a new code.');
          return;
        }
        if (!['fulfillment_completed', 'order_completed'].includes(data)) {
          throw new Error('GetBuy could not confirm the delivery completion status.');
        }
      } else {
        const { data, error } = await supabase.rpc('complete_delivery_with_proof', {
          p_order_id: deliveryOrder.orderId,
          p_delivery_proof_path: proofPath,
          p_otp_code: otpCode,
        });
        if (error) throw error;
        if (typeof data !== 'string') throw new Error('GetBuy could not confirm the delivery handoff.');
        if (data === 'invalid_code' || data === 'locked' || data === 'expired') {
          setDashboardNotice(data === 'invalid_code'
            ? 'That handoff code is incorrect. Check with the buyer and try again.'
            : data === 'locked'
              ? 'Too many incorrect attempts. Contact GetBuy support before completing this delivery.'
              : 'The handoff code expired. Ask the buyer to reopen the order and reveal a new code.');
          return;
        }
        if (data !== 'order_completed') {
          throw new Error('GetBuy could not confirm the delivery completion status.');
        }
      }
      setDeliveryOrders((current) => current.map((order) => order.id === orderId
        ? { ...order, status: 'completed', updatedAt: new Date().toISOString() }
        : order));
      setDeliveryProofDrafts((current) => {
        const remaining = { ...current };
        delete remaining[orderId];
        return remaining;
      });
      setDeliveryOtpDrafts((current) => {
        const remaining = { ...current };
        delete remaining[orderId];
        return remaining;
      });
      setDashboardNotice('Handoff code verified and delivery photo saved. The buyer can now review the photo and confirm receipt.');
      try {
        await dispatchOrderProgress(deliveryOrder.orderId);
      } catch (notificationError: unknown) {
        console.error('Delivery completion was saved, but order progress push notification dispatch failed.', notificationError);
        setDashboardNotice('Delivery photo saved. The buyer progress push notification could not be sent.');
      }
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to complete this delivery.'));
    } finally {
      setSubmittingDeliveryProofId('');
    }
  };

  const savePayoutAccount = async () => {
    setAuthError('');
    setIsSavingPayoutAccount(true);
    try {
      const { data: verification, error: verificationError } = await supabase.functions.invoke('monnify-rider-payout', {
        body: {
          action: 'validate_account',
          account_number: payoutAccountNumber,
          bank_code: payoutBankCode,
          account_name: payoutAccountName,
        },
      });
      if (verificationError) throw verificationError;
      const verifiedName = verification?.account_name;
      if (typeof verifiedName !== 'string' || !verifiedName.trim()) {
        throw new Error('Monnify could not verify this bank account.');
      }
      setPayoutAccountName(verifiedName);
      const { error } = await supabase.rpc('save_my_payout_account_with_code', {
        p_bank_name: payoutBankName,
        p_bank_code: payoutBankCode,
        p_account_name: verifiedName,
        p_account_number: payoutAccountNumber,
      });
      if (error) throw error;
      notify('Payout bank details saved');
    } catch (error: unknown) {
      setAuthError(await getFunctionErrorMessage(error, 'Unable to save payout bank details.'));
    } finally {
      setIsSavingPayoutAccount(false);
    }
  };

  const openPayoutBankPicker = async () => {
    setIsLoadingPayoutBanks(true);
    setAuthError('');
    try {
      const { data, error } = await supabase.functions.invoke('monnify-rider-payout', {
        body: { action: 'banks' },
      });
      if (error) throw error;
      if (!Array.isArray(data?.banks)
        || data.banks.some((bank: unknown) => !bank || typeof bank !== 'object'
          || !('code' in bank) || typeof bank.code !== 'string'
          || !('name' in bank) || typeof bank.name !== 'string')) {
        throw new Error('Monnify did not return a valid supported bank list.');
      }
      setPayoutBanks(data.banks);
      setPayoutBankSearch('');
      setIsPayoutBankPickerVisible(true);
    } catch (error: unknown) {
      setAuthError(await getFunctionErrorMessage(error, 'Unable to load Monnify banks. Try again later.'));
    } finally {
      setIsLoadingPayoutBanks(false);
    }
  };

  const submitCodRemittance = async (orderId: string) => {
    setDashboardNotice('');
    setSubmittingRemittanceId(orderId);
    try {
      const { data, error } = await supabase.rpc('submit_cod_remittance', {
        p_order_id: orderId,
        p_transfer_reference: remittanceReferences[orderId] || '',
      });
      if (error) throw error;
      if (data !== 'pending') throw new Error('Remittance was not queued for review.');
      setRiderRemittances((current) => ({
        ...current,
        [orderId]: {
          order_id: orderId,
          expected_amount: deliveryOrders.find((order) => order.id === orderId)?.total || 0,
          status: 'pending',
          transfer_reference: (remittanceReferences[orderId] || '').trim(),
        },
      }));
      setDashboardNotice('Remittance submitted. GetBuy will confirm the transfer before processing your payout.');
    } catch (error: unknown) {
      setDashboardNotice(getErrorMessage(error, 'Unable to submit the remittance.'));
    } finally {
      setSubmittingRemittanceId('');
    }
  };

  const chooseProductImage = async () => {
    setAuthError('');
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setAuthError('Allow photo access to choose a product image.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 6],
        base64: true,
        quality: 0.8,
      });
      if (!result.canceled) {
        const asset = result.assets[0];
        if (!asset.base64) throw new Error('Could not read the selected image. Please choose it again.');
        const image = decodeAndValidateImage(asset.base64, asset.mimeType);
        setNewProductImage(asset.uri);
        setNewProductImageBase64(asset.base64 ?? null);
        setNewProductImageMimeType(image.mimeType);
      }
    } catch (error: unknown) {
      setAuthError(getErrorMessage(error, 'Unable to open the photo library.'));
    }
  };

  if (!isHydrated) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        <View style={styles.loadingState}>
          <BrandMark />
          <Text style={styles.loadingText}>Loading getBuy...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (showSplash || !isHydrated) {
    return <SplashScreen />;
  }

  const getRoleHomeScreen = (): Screen => role === 'seller'
    ? 'sellerDashboard'
    : role === 'delivery'
      ? 'deliveryDashboard'
      : role === 'admin'
        ? 'adminSetup'
        : 'dashboard';

  const openTerms = (returnScreen: Screen) => {
    setTermsReturnScreen(returnScreen);
    setScreen('terms');
  };

  const openPrivacyPolicy = (returnScreen: Screen) => {
    setPrivacyReturnScreen(returnScreen);
    setScreen('privacy');
  };

  const beginAccountCreation = () => {
    setHasAcceptedTerms(false);
    setSignupStep(1);
    setNinNumber('');
    setNinConsent(false);
    setNinVerificationStatus('unverified');
    setAuthError('');
    setSupportChatError('');
    setScreen('create');
  };

  const selectRole = (nextRole: Role) => {
    setRole(nextRole);
    setAuthError('');
    setSupportChatError('');
  };

  const openRoleChoice = () => {
    setAuthError('');
    setSupportChatError('');
    setScreen('roleChoice');
  };

  const goBack = () => {
    if (screen === 'welcome') return;
    if (screen === 'terms') setScreen(termsReturnScreen);
    else if (screen === 'privacy') setScreen(privacyReturnScreen);
    else if (screen === 'auth') setScreen('welcome');
    else if (screen === 'verifySignup') {
      setAuthError('');
      setSignupNotice('');
      setSignupCode('');
      beginAccountCreation();
    }
    else if (screen === 'forgotPassword') {
      setRecoveryError('');
      setRecoveryNotice('');
      setScreen('signin');
    } else if (screen === 'verifyRecovery') {
      setRecoveryError('');
      setRecoveryNotice('');
      setScreen('forgotPassword');
    } else if (screen === 'newPassword') {
      setRecoveryError('');
      setRecoveryNotice('');
      setScreen('verifyRecovery');
    }
    else if (screen === 'signin') {
      setAuthError('');
      setSupportChatError('');
      if (checkoutAfterAuth.current) {
        setScreen('checkout');
      } else if (isGuestBrowsing) {
        setScreen('welcome');
      } else if (hasRegisteredAccount) {
        setScreen('welcome');
      } else {
        if (role === 'admin') setRole('buyer');
        setScreen('roleChoice');
      }
    }
    else if (screen === 'create') {
      if (checkoutAfterAuth.current) {
        checkoutAfterAuth.current = false;
        setScreen('checkout');
      } else {
        setScreen('auth');
      }
    }
    else if (screen === 'sellerSetup') setScreen(isEditingProfile ? 'sellerDashboard' : 'create');
    else if (screen === 'deliverySetup') setScreen(isEditingProfile ? 'deliveryDashboard' : 'create');
    else if (screen === 'location') setScreen(isEditingProfile ? 'dashboard' : 'create');
    else if (screen === 'complete') setScreen(role === 'seller' ? 'sellerSetup' : role === 'delivery' ? 'deliverySetup' : role === 'admin' ? 'adminSetup' : 'location');
    else if (screen === 'cart' || screen === 'orders' || screen === 'notifications') setScreen(getRoleHomeScreen());
    else if (screen === 'tracking') setScreen('orders');
    else if (screen === 'profile') setScreen(getRoleHomeScreen());
    else if (screen === 'adminSetup') setScreen('welcome');
    else if (screen === 'productDetail') setScreen('dashboard');
    else if (screen === 'deliveryDashboard') setScreen('welcome');
    else if (screen === 'adminDashboard') setScreen('welcome');
    else setScreen('welcome');
  };

  if (screen === 'terms') {
    return (
      <Shell>
        <BackButton onPress={goBack} />
        <Text style={styles.pageTitleLeft}>Terms and Conditions</Text>
        <Text style={styles.pageDescriptionLeft}>Last updated {TERMS_LAST_UPDATED}</Text>
        <Text style={styles.termsIntro}>Please read these terms before using GetBuy.</Text>
        {TERMS_SECTIONS.map((section) => (
          <View key={section.title} style={styles.termsSection}>
            <Text style={styles.termsSectionTitle}>{section.title}</Text>
            {section.paragraphs.map((paragraph) => (
              <Text key={paragraph} style={styles.termsSectionText}>{paragraph}</Text>
            ))}
          </View>
        ))}
        <Text style={styles.termsIntro}>
          Read our{' '}
          <Text accessibilityRole="link" onPress={() => openPrivacyPolicy('terms')} style={styles.termsLink}>Privacy Policy</Text>
          {' '}for details about personal information.
        </Text>
        <Text style={styles.termsReviewNote}>These terms do not limit any rights you have under applicable law.</Text>
      </Shell>
    );
  }

  if (screen === 'privacy') {
    return (
      <Shell>
        <BackButton onPress={goBack} />
        <Text style={styles.pageTitleLeft}>Privacy Policy</Text>
        <Text style={styles.pageDescriptionLeft}>Last updated {PRIVACY_POLICY_LAST_UPDATED}</Text>
        <Text style={styles.termsIntro}>This notice explains how GetBuy handles personal information when you use the app and related services.</Text>
        {PRIVACY_POLICY_SECTIONS.map((section) => (
          <View key={section.title} style={styles.termsSection}>
            <Text style={styles.termsSectionTitle}>{section.title}</Text>
            {section.paragraphs.map((paragraph) => (
              <Text key={paragraph} style={styles.termsSectionText}>{paragraph}</Text>
            ))}
          </View>
        ))}
        <Text style={styles.termsIntro}>
          See also our{' '}
          <Text accessibilityRole="link" onPress={() => openTerms('privacy')} style={styles.termsLink}>Terms and Conditions</Text>.
        </Text>
      </Shell>
    );
  }

  if (screen === 'ninVerificationSuccess') {
    const accountType = role === 'delivery' ? 'rider' : 'seller';
    return (
      <FormShell title="" description="" onBack={() => setScreen(pendingNinNextScreen)} hideHeader>
        <View style={styles.centerContent}>
          <View style={styles.successMark}>
            <Ionicons color="#16804A" name="checkmark" size={42} />
          </View>
          <Text style={styles.pageTitle}>NIN verification successful</Text>
          <Text style={styles.pageDescription}>
            The name returned for your NIN matched your GetBuy profile. Your {accountType} account remains available.
          </Text>
          <PrimaryButton label="Return to profile" onPress={() => setScreen(pendingNinNextScreen)} />
        </View>
      </FormShell>
    );
  }

  if (screen === 'welcome') {
    return (
      <Shell>
        <View style={styles.welcomeBrand}><LogoLockup compact /></View>
        <Image
          accessibilityLabel="Basket of fresh local vegetables"
          source={{ uri: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=900&q=85' }}
          style={styles.welcomeHero}
        />
        <View style={styles.welcomePill}><Text style={styles.welcomePillText}>YOUR LOCAL MARKET, CLOSER</Text></View>
        <Text style={styles.welcomeTitle}>Good food.{'\n'}Good neighbours.</Text>
        <Text style={styles.welcomeDescription}>Find fresh groceries from local growers and vendors. Order for delivery or collection agreed with your seller.</Text>
        <View style={styles.footer}>
          <PrimaryButton
            label={hasRegisteredAccount ? 'Sign in to your account' : "Let's get started"}
            onPress={() => {
              if (hasRegisteredAccount) {
                setScreen('signin');
              } else {
                setRole('buyer');
                setIsGuestBrowsing(true);
                setScreen('dashboard');
              }
            }}
          />
          {hasRegisteredAccount ? (
            <Pressable onPress={() => { selectRole('buyer'); openRoleChoice(); }} style={styles.welcomeSignIn}>
              <Text style={styles.welcomeSignInText}>Create another account</Text>
            </Pressable>
          ) : (
            <>
              <Pressable onPress={() => { setRole('buyer'); setIsGuestBrowsing(true); setScreen('signin'); }} style={styles.welcomeSignIn}>
                <Text style={styles.welcomeSignInText}>Already part of getBuy? Sign in</Text>
              </Pressable>
              <Pressable onPress={openRoleChoice} style={styles.welcomeSignIn}>
                <Text style={styles.welcomeSignInText}>Selling or delivering? Join as a partner</Text>
              </Pressable>
            </>
          )}
          <Text style={styles.terms}>
            View the{' '}
            <Text accessibilityRole="link" onPress={() => openTerms('welcome')} style={styles.termsLink}>Terms and Conditions</Text>
            {' '}and{' '}
            <Text accessibilityRole="link" onPress={() => openPrivacyPolicy('welcome')} style={styles.termsLink}>Privacy Policy</Text>.
          </Text>
        </View>
      </Shell>
    );
  }

  if (screen === 'roleChoice') {
    return (
      <Shell>
        <View style={styles.localvegRowHeader}>
          <LogoLockup green />
        </View>
        <Text style={styles.freshStartBadge}>A FRESH START</Text>
        <Text style={styles.roleChoiceTitle}>{`Your\nneighbourhood.\nYour marketplace.`}</Text>
        <Text style={styles.roleChoiceQuestion}>How would you like to use getBuy?</Text>

        <Pressable onPress={() => selectRole('buyer')} style={[styles.roleChoiceCard, role === 'buyer' && styles.roleChoiceCardSelected]}>
          <View style={styles.roleChoiceIconWrap}><Ionicons color="#143A73" name="basket-outline" size={27} /></View>
          <View style={styles.roleChoiceTextWrap}>
            <Text style={styles.roleChoiceCardTitle}>I&apos;m buying groceries</Text>
            <Text style={styles.roleChoiceCardDescription}>Find fresh food for your household.</Text>
          </View>
          <View style={[styles.roleChoiceRadio, role === 'buyer' && styles.roleChoiceRadioSelected]}>{role === 'buyer' ? <Ionicons color="#FFF" name="checkmark" size={17} /> : null}</View>
        </Pressable>

        <Pressable onPress={() => selectRole('seller')} style={[styles.roleChoiceCard, role === 'seller' && styles.roleChoiceCardSelected]}>
          <View style={styles.roleChoiceIconWrap}><Ionicons color="#143A73" name="storefront-outline" size={27} /></View>
          <View style={styles.roleChoiceTextWrap}>
            <Text style={styles.roleChoiceCardTitle}>I&apos;m a seller</Text>
            <Text style={styles.roleChoiceCardDescription}>List produce and manage orders.</Text>
          </View>
          <View style={[styles.roleChoiceRadio, role === 'seller' && styles.roleChoiceRadioSelected]}>{role === 'seller' ? <Ionicons color="#FFF" name="checkmark" size={17} /> : null}</View>
        </Pressable>

        <Pressable onPress={() => selectRole('delivery')} style={[styles.roleChoiceCard, role === 'delivery' && styles.roleChoiceCardSelected]}>
          <View style={styles.roleChoiceIconWrap}><Ionicons color="#143A73" name="bicycle-outline" size={27} /></View>
          <View style={styles.roleChoiceTextWrap}>
            <Text style={styles.roleChoiceCardTitle}>I&apos;m a delivery partner</Text>
            <Text style={styles.roleChoiceCardDescription}>Collect orders and deliver locally.</Text>
          </View>
          <View style={[styles.roleChoiceRadio, role === 'delivery' && styles.roleChoiceRadioSelected]}>{role === 'delivery' ? <Ionicons color="#FFF" name="checkmark" size={17} /> : null}</View>
        </Pressable>

        <Pressable onPress={() => { if (!role) selectRole('buyer'); beginAccountCreation(); }} style={styles.roleChoicePrimaryButton}>
          <Text style={styles.roleChoicePrimaryButtonText}>{role === 'seller' ? 'Continue as a seller' : role === 'delivery' ? 'Continue as a delivery partner' : 'Continue as a buyer'}</Text>
        </Pressable>

        <Pressable onPress={() => setScreen('signin')} style={styles.roleChoiceSecondaryTextWrap}>
          <Text style={styles.roleChoiceSecondaryText}>Already have an account? Sign in</Text>
        </Pressable>

      </Shell>
    );
  }

  if (screen === 'notifications') {
    return (
      <Shell toast={toast}>
        <View style={styles.profileTopBar}>
          <BackButton onPress={goBack} />
          <Text style={styles.pageTitleLeft}>Notifications</Text>
          <View style={styles.notificationCountPill}>
            <Text style={styles.notificationCountText}>{notifications.filter((item) => !item.read_at).length + marketplaceAlerts.filter((item) => !item.read_at).length} new</Text>
          </View>
        </View>
        {notificationError ? <Text style={styles.authError}>{notificationError}</Text> : null}
        {notificationRealtimeError ? <Text style={styles.notificationSetupHint}>{notificationRealtimeError}</Text> : null}
        {pushSetupNotice ? (
          <View style={styles.notificationSetup}>
            <Text style={styles.notificationSetupHint}>{pushSetupNotice}</Text>
            {Platform.OS === 'web' && currentUserId && !isGuestBrowsing ? (
              <Pressable
                accessibilityRole="button"
                disabled={isEnablingBrowserPush}
                onPress={() => { void (browserPushEnabled ? disableBrowserPush() : enableBrowserPush()); }}
                style={styles.enableBrowserPushButton}
              >
                <Text style={styles.enableBrowserPushButtonText}>
                  {isEnablingBrowserPush
                    ? 'Updating…'
                    : browserPushEnabled
                      ? 'Turn off browser alerts'
                      : 'Enable browser alerts'}
                </Text>
              </Pressable>
            ) : null}
            {Platform.OS !== 'web' && pushSetupNotice.startsWith('Push permission is off.') ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Linking.openSettings().catch((error: unknown) => {
                    console.warn('Unable to open notification settings.', error);
                    setNotificationError('Open GetBuy in your phone settings and allow notifications.');
                  });
                }}
                style={styles.enableBrowserPushButton}
              >
                <Text style={styles.enableBrowserPushButtonText}>Open notification settings</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {notifications.length === 0 && marketplaceAlerts.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="notifications-outline" size={44} /></View>
            <Text style={styles.emptyTitle}>You’re all caught up</Text>
            <Text style={styles.emptyText}>New orders and delivery pickup alerts will show up here.</Text>
          </View>
        ) : notifications.map((notification) => (
          <Pressable
            key={notification.id}
            accessibilityRole="button"
            onPress={() => { void openNotification(notification); }}
            style={[
              styles.notificationCard,
              notification.event_type === 'new_order' && styles.notificationNewOrderCard,
              notification.event_type === 'order_ready' && styles.notificationDeliveryCard,
              !notification.read_at && (notification.event_type === 'new_order'
                ? styles.notificationNewOrderCardUnread
                : notification.event_type === 'order_ready'
                  ? styles.notificationDeliveryCardUnread
                  : styles.notificationCardUnread),
            ]}
          >
            <View style={[
              styles.notificationIcon,
              notification.event_type === 'new_order' && styles.notificationNewOrderIcon,
              notification.event_type === 'order_ready' && styles.notificationDeliveryIcon,
            ]}>
              <Ionicons
                color={notification.event_type === 'new_order' || notification.event_type === 'order_ready' ? '#0F6B46' : '#143A73'}
                name={notification.event_type === 'new_order'
                  ? 'bag-handle-outline'
                  : notification.event_type === 'new_chat_message'
                    ? 'chatbubble-ellipses-outline'
                    : notification.event_type.includes('stock')
                      ? 'leaf-outline'
                      : notification.event_type.includes('reward')
                        ? 'sparkles-outline'
                        : notification.event_type.includes('refund') || notification.event_type.includes('cancellation')
                          ? 'card-outline'
                          : 'bicycle-outline'}
                size={21}
              />
            </View>
            <View style={styles.notificationCopy}>
              {notification.event_type === 'new_order' ? (
                <Text style={styles.notificationNewOrderLabel}>NEW ORDER</Text>
              ) : notification.event_type === 'order_ready' ? (
                <Text style={styles.notificationNewOrderLabel}>PICKUP AVAILABLE</Text>
              ) : null}
              <Text style={[
                styles.notificationTitle,
                (notification.event_type === 'new_order' || notification.event_type === 'order_ready') && styles.notificationNewOrderTitle,
              ]}>{notification.title}</Text>
              <Text style={styles.notificationBody}>{notification.body}</Text>
              <Text style={styles.notificationTime}>{new Date(notification.created_at).toLocaleString()}</Text>
            </View>
            {!notification.read_at ? <View style={[
              styles.notificationUnreadDot,
              notification.event_type === 'order_ready' && styles.notificationDeliveryUnreadDot,
            ]} /> : null}
          </Pressable>
        ))}
        {marketplaceAlerts.length ? (
          <>
            <Text style={styles.dashboardSectionTitle}>Marketplace alerts</Text>
            {marketplaceAlerts.map((alert) => (
              <Pressable
                key={alert.id}
                accessibilityRole="button"
                onPress={() => void markMarketplaceAlertRead(alert)}
                style={[styles.notificationCard, !alert.read_at && styles.notificationCardUnread]}
              >
                <View style={styles.notificationIcon}>
                  <Ionicons color="#143A73" name={alert.alert_type === 'back_in_stock' ? 'leaf-outline' : alert.alert_type === 'price_changed' ? 'pricetag-outline' : 'warning-outline'} size={21} />
                </View>
                <View style={styles.notificationCopy}>
                  <Text style={styles.notificationTitle}>{alert.alert_type === 'back_in_stock' ? 'Back in stock' : alert.alert_type === 'price_changed' ? 'Price changed' : 'Low stock'}</Text>
                  <Text style={styles.notificationBody}>{alert.message}</Text>
                  <Text style={styles.notificationTime}>{new Date(alert.created_at).toLocaleString()}</Text>
                </View>
                {!alert.read_at ? <View style={styles.notificationUnreadDot} /> : null}
              </Pressable>
            ))}
          </>
        ) : null}
      </Shell>
    );
  }

  if (screen === 'profile') {
    const profilePhotoUrl = profilePhotoPath
      ? `${supabase.storage.from('profile-photos').getPublicUrl(profilePhotoPath).data.publicUrl}?v=${profilePhotoVersion}`
      : null;
    const roleLabel = role === 'buyer' ? 'Buyer' : role === 'seller' ? 'Seller' : role === 'delivery' ? 'Delivery partner' : 'Administrator';
    const roleStats = role === 'seller'
      ? [
          { label: 'Listings', value: String(inventory.length) },
          { label: 'Available', value: String(inventory.filter((item) => item.isAvailable).length) },
          { label: 'Open orders', value: String(sellerOrders.filter((order) => !['completed', 'cancelled'].includes(order.status)).length) },
        ]
      : role === 'delivery'
        ? [
            { label: 'Active jobs', value: String(deliveryOrders.filter((order) => order.assignedToCurrent && ['ready', 'out_for_delivery'].includes(order.status)).length) },
            { label: 'Completed', value: String(deliveryOrders.filter((order) => order.assignedToCurrent && order.status === 'completed').length) },
            { label: 'Status', value: deliveryStatus },
          ]
        : [
            { label: 'Saved', value: String(saved.length) },
            { label: 'In cart', value: String(getCartCount(cart)) },
            { label: 'Orders', value: String(orders.length) },
          ];
    const profileLocation = role === 'seller'
      ? [storeArea, pickupDetails].filter(Boolean).join(' · ')
      : role === 'delivery'
        ? serviceArea || location
        : location;

    return (
      <Shell>
        <View style={styles.profileTopBar}>
          <BackButton onPress={goBack} />
          <LogoLockup compact />
        </View>
        <View style={styles.profileHero}>
          <Pressable accessibilityRole="button" accessibilityLabel="Choose a profile picture" disabled={isUploadingProfilePhoto} onPress={chooseProfilePhoto} style={styles.profileAvatarLarge}>
            {profilePhotoUrl
              ? <Image accessibilityLabel="Profile picture" source={{ uri: profilePhotoUrl }} style={styles.profileAvatarImage} />
              : <Text style={styles.profileAvatarLargeText}>{name.trim() ? name.trim().charAt(0).toUpperCase() : 'G'}</Text>}
            <View style={styles.profileAvatarEdit}><Ionicons color="#FFF" name="camera" size={13} /></View>
          </Pressable>
          <View style={styles.profileHeroCopy}>
            <View style={styles.profileRoleBadge}><Text style={styles.profileRoleBadgeText}>{roleLabel.toUpperCase()}</Text></View>
            <Text style={styles.profileHeroName}>{name || 'Welcome to getBuy'}</Text>
            <Text style={styles.profileHeroEmail}>{email || 'Add an email to your account'}</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" disabled={isUploadingProfilePhoto} onPress={chooseProfilePhoto} style={styles.profilePhotoAction}>
          <Text style={styles.profilePhotoActionText}>{isUploadingProfilePhoto ? 'Uploading picture…' : profilePhotoPath ? 'Change profile picture' : 'Add a profile picture'}</Text>
        </Pressable>

        <View style={styles.profileStatsRow}>
          {roleStats.map((stat) => (
            <View key={stat.label} style={styles.profileStatCard}>
              <Text style={styles.profileStatValue}>{stat.value}</Text>
              <Text style={styles.profileStatLabel}>{stat.label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.profileAppearanceCard}>
          <Text style={styles.profileAppearanceTitle}>Appearance</Text>
          <Text style={styles.profileAppearanceDescription}>Choose how GetBuy looks on this device.</Text>
          <View accessibilityRole="radiogroup" style={styles.profileAppearanceOptions}>
            {([
              { label: 'System', value: 'system' },
              { label: 'Light', value: 'light' },
              { label: 'Dark', value: 'dark' },
            ] as const).map((option) => (
              <Pressable
                accessibilityLabel={`${option.label} theme`}
                accessibilityRole="button"
                accessibilityState={{ selected: preference === option.value }}
                key={option.value}
                onPress={() => {
                  void setPreference(option.value).catch((error: unknown) => {
                    console.error('Unable to save the theme preference.', error);
                    setAuthError('Unable to save your appearance setting. Please try again.');
                  });
                }}
                style={[
                  styles.profileAppearanceOption,
                  preference === option.value && styles.profileAppearanceOptionSelected,
                ]}
              >
                <Text style={[
                  styles.profileAppearanceOptionText,
                  preference === option.value && styles.profileAppearanceOptionTextSelected,
                ]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.profileSectionHeader}>
          <Text style={styles.profileSectionTitle}>Personal details</Text>
          {!isEditingProfileName ? (
            <Pressable onPress={beginProfileNameEdit} style={styles.profileInlineAction}>
              <Text style={styles.profileInlineActionText}>Edit</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.profileDetailsCard}>
          {isEditingProfileName ? (
            <>
              <Field label="Full name" value={name} onChangeText={setName} placeholder="Your full name" />
              <View style={styles.profileEditActions}>
                <Pressable onPress={cancelProfileNameEdit} style={styles.profileCancelButton}>
                  <Text style={styles.profileCancelText}>Cancel</Text>
                </Pressable>
                <Pressable disabled={isSavingProfile} onPress={saveProfileName} style={[styles.profileSaveButton, isSavingProfile && styles.disabledButton]}>
                  <Text style={styles.profileSaveText}>{isSavingProfile ? 'Saving…' : 'Save name'}</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <View style={styles.profileDetailRow}>
              <View style={styles.profileDetailIcon}><Ionicons color="#143A73" name="person-outline" size={19} /></View>
              <View style={styles.profileDetailCopy}>
                <Text style={styles.profileLabel}>Full name</Text>
                <Text style={styles.profileValue}>{name || 'Name not added'}</Text>
              </View>
            </View>
          )}
          <View style={styles.profileDetailDivider} />
          <View style={styles.profileDetailRow}>
            <View style={styles.profileDetailIcon}><Ionicons color="#143A73" name="mail-outline" size={19} /></View>
            <View style={styles.profileDetailCopy}>
              <Text style={styles.profileLabel}>Email address</Text>
              <Text style={styles.profileValue}>{email || 'Not available'}</Text>
            </View>
          </View>
          <View style={styles.profileDetailDivider} />
          <View style={styles.profileDetailRow}>
            <View style={styles.profileDetailIcon}><Ionicons color="#143A73" name="location-outline" size={19} /></View>
            <View style={styles.profileDetailCopy}>
              <Text style={styles.profileLabel}>{role === 'seller' ? 'Market & pickup' : role === 'delivery' ? 'Service area' : 'Delivery location'}</Text>
              <Text style={styles.profileValue}>{profileLocation || 'Not added yet'}</Text>
              {role === 'buyer' && directions ? <Text style={styles.profileDetailHint}>{directions}</Text> : null}
            </View>
          </View>
          {role !== 'admin' ? (
            <Pressable
              onPress={() => {
                setIsEditingProfile(true);
                setScreen(role === 'seller' ? 'sellerSetup' : role === 'delivery' ? 'deliverySetup' : 'location');
              }}
              style={styles.profileEditProfileButton}
            >
              <Text style={styles.profileEditProfileText}>{role === 'buyer' ? 'Edit delivery details' : role === 'seller' ? 'Edit store details' : 'Edit delivery profile'}</Text>
            </Pressable>
          ) : null}
        </View>

        {role === 'seller' || role === 'delivery' ? (
          <View style={styles.payoutAccountCard}>
            <Text style={styles.profileSectionTitle}>NIN verification · optional</Text>
            <Text style={styles.payoutAccountHint}>
              {ninVerificationStatus === 'verified'
                ? 'Your NIN has been verified.'
                : 'You can use your seller or rider account without NIN verification. You may verify later if you choose.'}
            </Text>
            {ninVerificationStatus !== 'verified' ? (
              <SecondaryButton label="Verify NIN (optional)" onPress={startOptionalNinVerification} />
            ) : null}
          </View>
        ) : null}

        {role === 'delivery' ? (
          <View style={styles.payoutAccountCard}>
            <Text style={styles.profileSectionTitle}>Buyer calls</Text>
            <Text style={styles.payoutAccountHint}>Your phone number is only shared with the buyer on your assigned order while it is out for delivery. You can turn sharing off at any time.</Text>
            <Field label="Phone number" value={riderPhone} onChangeText={setRiderPhone} placeholder="Enter your phone number" />
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: riderSharesPhone }}
              onPress={() => setRiderSharesPhone((sharing) => !sharing)}
              style={[styles.roleChoiceCard, riderSharesPhone && styles.roleChoiceCardSelected]}
            >
              <View style={styles.roleChoiceIconWrap}><Ionicons color="#143A73" name="call-outline" size={22} /></View>
              <View style={styles.roleChoiceTextWrap}>
                <Text style={styles.roleChoiceCardTitle}>Allow buyer calls</Text>
                <Text style={styles.roleChoiceCardDescription}>{riderSharesPhone ? 'On for active assigned deliveries' : 'Off'}</Text>
              </View>
              <Ionicons color={riderSharesPhone ? '#143A73' : '#7D91A8'} name={riderSharesPhone ? 'checkmark-circle' : 'ellipse-outline'} size={22} />
            </Pressable>
            <PrimaryButton label={isSavingRiderPhone ? 'Saving…' : 'Save call settings'} disabled={isSavingRiderPhone} onPress={() => void saveRiderCallSettings()} />
            {authError ? <Text style={styles.authError}>{authError}</Text> : null}
          </View>
        ) : null}

        {role === 'seller' || role === 'delivery' ? (
          <View style={styles.payoutAccountCard}>
            <Text style={styles.profileSectionTitle}>Bank details for payouts</Text>
            <Text style={styles.payoutAccountHint}>
              {role === 'delivery'
                ? 'Rider bank transfers are sent after the buyer confirms receipt and Monnify verifies payment.'
                : 'Save your bank details for finance to use when processing seller payouts.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={isLoadingPayoutBanks}
              onPress={() => void openPayoutBankPicker()}
              style={styles.payoutBankPicker}
            >
              <Text style={styles.payoutBankPickerText}>{isLoadingPayoutBanks ? 'Loading Monnify banks…' : payoutBankName || 'Choose bank'}</Text>
              <Text style={styles.payoutBankPickerCode}>{payoutBankCode ? `Monnify code ${payoutBankCode}` : 'Select your bank'}</Text>
            </Pressable>
            <Field label={isVerifyingPayoutAccount ? 'Account holder name · Verifying…' : 'Account holder name'} value={payoutAccountName} onChangeText={setPayoutAccountName} placeholder="Automatically filled by Monnify" />
            <Field label="10-digit account number" value={payoutAccountNumber} onChangeText={setPayoutAccountNumber} placeholder="0123456789" keyboardType="numeric" />
            <Pressable disabled={isSavingPayoutAccount} onPress={savePayoutAccount} style={[styles.profileSaveButton, isSavingPayoutAccount && styles.disabledButton]}>
              <Text style={styles.profileSaveText}>{isSavingPayoutAccount ? 'Saving…' : 'Save payout details'}</Text>
            </Pressable>
            <Modal
              visible={isPayoutBankPickerVisible}
              transparent
              animationType="fade"
              onRequestClose={() => setIsPayoutBankPickerVisible(false)}
            >
              <View style={styles.payoutBankModalBackdrop}>
                <View style={styles.payoutBankModalCard}>
                  <Text style={styles.payoutBankModalTitle}>Choose your bank</Text>
                  <TextInput
                    value={payoutBankSearch}
                    onChangeText={setPayoutBankSearch}
                    placeholder="Search banks"
                    placeholderTextColor="#8193A8"
                    style={styles.payoutBankSearch}
                  />
                  <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 450 }}>
                    {payoutBanks.filter((bank) => bank.name.toLowerCase().includes(payoutBankSearch.trim().toLowerCase())).map((bank) => (
                      <Pressable
                        key={bank.code}
                        onPress={() => {
                          setPayoutBankName(bank.name);
                          setPayoutBankCode(bank.code);
                          setIsPayoutBankPickerVisible(false);
                        }}
                        style={styles.payoutBankOption}
                      >
                        <Text style={styles.payoutBankOptionName}>{bank.name}</Text>
                        <Text style={styles.payoutBankOptionCode}>{bank.code}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <Pressable onPress={() => setIsPayoutBankPickerVisible(false)} style={styles.payoutBankModalClose}>
                    <Text style={styles.profileSaveText}>Close</Text>
                  </Pressable>
                </View>
              </View>
            </Modal>
            {payoutHistory.length ? (
              <View style={styles.payoutHistory}>
                <Text style={styles.payoutHistoryTitle}>Recent payouts</Text>
                {payoutHistory.map((payout) => (
                  <View key={`${payout.order_id}-${payout.payout_type}`} style={styles.payoutHistoryRow}>
                    <View style={styles.payoutHistoryCopy}>
                      <Text style={styles.payoutHistoryAmount}>{formatCurrency(payout.amount)}</Text>
                      <Text style={styles.payoutHistoryMeta}>Order #{payout.order_id.slice(0, 8).toUpperCase()} · {payout.status === 'paid' ? 'Paid' : payout.remittance_status === 'confirmed' ? 'Awaiting admin transfer' : 'Waiting for cash reconciliation'}</Text>
                    </View>
                    <AdminStatusPill label={payout.status} />
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        <Text style={styles.profileSectionTitle}>Shortcuts</Text>
        <View style={styles.profileShortcuts}>
          <Pressable onPress={() => setScreen('notifications')} style={styles.profileShortcut}>
            <Ionicons color="#143A73" name="notifications-outline" size={20} />
            <Text style={styles.profileShortcutLabel}>Notifications{notifications.some((item) => !item.read_at) || marketplaceAlerts.some((item) => !item.read_at) ? ` · ${notifications.filter((item) => !item.read_at).length + marketplaceAlerts.filter((item) => !item.read_at).length} new` : ''}</Text>
            <Ionicons color="#7D91A8" name="chevron-forward" size={18} />
          </Pressable>
          {role === 'buyer' ? (
            <>
              <Pressable onPress={() => setScreen('orders')} style={styles.profileShortcut}><Ionicons color="#143A73" name="receipt-outline" size={20} /><Text style={styles.profileShortcutLabel}>My orders</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
              <Pressable onPress={() => setScreen('saved')} style={styles.profileShortcut}><Ionicons color="#143A73" name="heart-outline" size={20} /><Text style={styles.profileShortcutLabel}>Saved products</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
              <Pressable onPress={() => setScreen('cart')} style={styles.profileShortcut}><Ionicons color="#143A73" name="cart-outline" size={20} /><Text style={styles.profileShortcutLabel}>Shopping cart</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
            </>
          ) : role === 'seller' ? (
            <>
              <Pressable onPress={() => setScreen('sellerDashboard')} style={styles.profileShortcut}><Ionicons color="#143A73" name="storefront-outline" size={20} /><Text style={styles.profileShortcutLabel}>Store overview</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
              <Pressable onPress={() => setScreen('addProduct')} style={styles.profileShortcut}><Ionicons color="#143A73" name="pricetag-outline" size={20} /><Text style={styles.profileShortcutLabel}>Manage listings</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
            </>
          ) : role === 'delivery' ? (
            <>
              <Pressable onPress={() => { setDeliveryTab('assignments'); setScreen('deliveryDashboard'); }} style={styles.profileShortcut}><Ionicons color="#143A73" name="clipboard-outline" size={20} /><Text style={styles.profileShortcutLabel}>My assignments</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
              <Pressable onPress={() => { setDeliveryTab('completed'); setScreen('deliveryDashboard'); }} style={styles.profileShortcut}><Ionicons color="#143A73" name="checkmark-done-outline" size={20} /><Text style={styles.profileShortcutLabel}>Completed deliveries</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
            </>
          ) : null}
          <Pressable onPress={resetPassword} style={styles.profileShortcut}><Ionicons color="#143A73" name="key-outline" size={20} /><Text style={styles.profileShortcutLabel}>Reset password</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
          {role === 'delivery' ? (
            <Pressable onPress={updateDeliveryAvailability} style={styles.profileShortcut}>
              <Ionicons color="#143A73" name="radio-button-on-outline" size={20} />
              <Text style={styles.profileShortcutLabel}>{deliveryStatus === 'Available' ? 'Go offline' : 'Go available'}</Text>
              <Text style={styles.profileShortcutArrow}>{deliveryStatus}</Text>
            </Pressable>
          ) : null}
          {Platform.OS !== 'web' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: isBiometricBusy }}
              disabled={isBiometricBusy}
              onPress={toggleBiometricSignIn}
              style={styles.profileShortcut}
            >
              <Ionicons color="#143A73" name="finger-print-outline" size={20} />
              <Text style={styles.profileShortcutLabel}>{isBiometricBusy ? 'Updating quick unlock…' : 'Face ID / fingerprint / phone passcode'}</Text>
              <Text style={styles.profileShortcutArrow}>{biometricEnabled ? 'On' : 'Off'}</Text>
            </Pressable>
          ) : null}
          {Platform.OS !== 'web' ? (
            <Text style={styles.profileDetailHint}>Quick unlock uses this device’s saved GetBuy session; your password is never stored for this feature. Signing out removes that session.</Text>
          ) : null}
          <Pressable onPress={() => setScreen('support')} style={styles.profileShortcut}><Ionicons color="#143A73" name="help-circle-outline" size={20} /><Text style={styles.profileShortcutLabel}>Help & support</Text><Ionicons color="#7D91A8" name="chevron-forward" size={18} /></Pressable>
        </View>
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}

        <Pressable onPress={handleSignOut} style={styles.profileSignOutButton}>
          <Text style={styles.profileSignOutText}>Sign out of getBuy</Text>
        </Pressable>
        {currentUserId && role !== 'admin' ? (
          <Pressable
            accessibilityRole="button"
            disabled={isDeletingAccount}
            onPress={() => {
              setAuthError('');
              setAccountDeletionMessage('');
              setIsAccountDeletionComplete(false);
              setIsDeleteConfirmationVisible(true);
            }}
            style={[styles.profileDeleteAccountButton, isDeletingAccount && styles.disabledButton]}
          >
            <Text style={styles.profileDeleteAccountText}>Delete my account</Text>
          </Pressable>
        ) : null}
        <Modal
          animationType="fade"
          transparent
          visible={isDeleteConfirmationVisible}
          onRequestClose={() => {
            if (!isDeletingAccount && !isAccountDeletionComplete) setIsDeleteConfirmationVisible(false);
          }}
        >
          <View style={styles.accountDeleteModalOverlay}>
            <View style={styles.accountDeleteModalCard}>
              <Text style={styles.accountDeleteModalTitle}>{isAccountDeletionComplete ? 'Account deletion' : 'Delete your account?'}</Text>
              <Text style={styles.accountDeleteModalCopy}>
                {isAccountDeletionComplete
                  ? accountDeletionMessage
                  : 'This is permanent. GetBuy will remove your sign-in and personal details, anonymize your seller listings, and retain only necessary order, payment, delivery, and dispute records. Deletion is blocked while you have active orders or unsettled payouts, remittances, or refunds.'}
              </Text>
              {authError ? <Text style={styles.authError}>{authError}</Text> : null}
              <Pressable
                accessibilityRole="button"
                disabled={isDeletingAccount}
                onPress={() => {
                  if (isAccountDeletionComplete) {
                    setIsDeleteConfirmationVisible(false);
                    setIsAccountDeletionComplete(false);
                    clearSignedInState(true);
                    return;
                  }
                  void deleteMyAccount();
                }}
                style={[styles.accountDeleteConfirmButton, isDeletingAccount && styles.disabledButton]}
              >
                <Text style={styles.accountDeleteConfirmText}>
                  {isAccountDeletionComplete ? 'Done' : isDeletingAccount ? 'Deleting account…' : 'Permanently delete account'}
                </Text>
              </Pressable>
              {!isAccountDeletionComplete ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={isDeletingAccount}
                  onPress={() => setIsDeleteConfirmationVisible(false)}
                  style={styles.accountDeleteCancelButton}
                >
                  <Text style={styles.accountDeleteCancelText}>Keep my account</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Modal>
      </Shell>
    );
  }

  if (screen === 'adminSetup') {
    return (
      <Shell>
        <View style={styles.localvegRowHeader}>
          <LogoLockup green />
        </View>
        <Text style={styles.sectionEyebrow}>ADMINISTRATOR</Text>
        <Text style={styles.operationsTitle}>{`Admin access is\nseparate`}</Text>
        <Text style={styles.operationsSubtitle}>Use the standalone GetBuy Admin website to sign in. Administrator accounts cannot access the marketplace app.</Text>
        <PrimaryButton label="Return to marketplace" onPress={() => setScreen('welcome')} />
      </Shell>
    );
  }

  if (screen === 'sellerDashboard') {
    return (
      <Shell
        toast={toast}
      >
        <View style={styles.sellerHeader}>
          <LogoLockup compact />
          <View style={styles.headerActions}>
            <View style={styles.sellerPill}><Text style={styles.sellerPillText}>SELLER</Text></View>
            <NotificationButton unreadCount={notifications.filter((item) => !item.read_at).length + marketplaceAlerts.filter((item) => !item.read_at).length} onPress={() => setScreen('notifications')} />
            <Pressable accessibilityRole="button" accessibilityLabel="Open seller profile" onPress={() => setScreen('profile')} style={styles.sellerHeaderProfile}>
              <Ionicons color="#143A73" name="person-outline" size={22} />
            </Pressable>
          </View>
        </View>

        <Text style={styles.sellerStoreMeta}>{[storeName, storeArea, pickupDetails].filter(Boolean).join(' · ') || 'Set your market and stall details in Store profile'}</Text>
        <View style={styles.sellerVerificationPanel}>
          {storeVerificationStatus === 'verified' ? (
            <StoreVerifiedMark />
          ) : storeVerificationStatus === 'pending' ? (
            <Text style={styles.sellerVerificationCopy}>Verification request pending review.</Text>
          ) : (
            <>
              <Text style={styles.sellerVerificationCopy}>
                {storeVerificationStatus === 'rejected'
                  ? 'Your previous request was not approved. Update your information and upload fresh photos to request another review.'
                  : 'Submit your store details, a storefront or stall photo, and seller identity photo. Only you and GetBuy admins can see these documents.'}
              </Text>
              <VerificationPhotoPicker label="Storefront or stall photo" photo={verificationPhotos.storefront} onPress={() => chooseVerificationPhoto('storefront')} />
              <VerificationPhotoPicker label="Seller identity photo" photo={verificationPhotos.sellerId} onPress={() => chooseVerificationPhoto('sellerId')} />
              <PrimaryButton
                label={isSubmittingVerification ? 'Submitting…' : 'Submit store for review'}
                disabled={isSubmittingVerification || !verificationPhotos.storefront || !verificationPhotos.sellerId}
                onPress={requestStoreVerification}
              />
            </>
          )}
        </View>
        <Text style={styles.sellerHeroTitle}>Morning, {storeName || name || 'seller'}.</Text>
        <Text style={styles.sellerHeroSubtitle}>Keep the shelf fresh and orders moving.</Text>

        <View style={styles.sellerMetrics}>
          <View style={styles.sellerMetric}><Text style={styles.sellerMetricValue}>{sellerOrders.filter((order) => !['completed', 'cancelled'].includes(order.status)).length}</Text><Text style={styles.sellerMetricLabel}>Current orders</Text></View>
          <View style={styles.sellerMetric}><Text style={styles.sellerMetricValue}>{inventory.filter((product) => product.isAvailable).length}</Text><Text style={styles.sellerMetricLabel}>Available</Text></View>
          <View style={styles.sellerMetric}><Text style={styles.sellerMetricValue}>{inventory.filter((product) => !product.isAvailable).length}</Text><Text style={styles.sellerMetricLabel}>Unavailable</Text></View>
        </View>

        <Pressable onPress={() => setScreen('addProduct')} style={styles.sellerAddButton}>
          <View style={styles.sellerAddButtonContent}><Ionicons color="#FFF" name="add" size={20} /><Text style={styles.sellerAddButtonText}>Add product</Text></View>
        </Pressable>

        <Text style={styles.sellerSectionTitle}>Orders needing action</Text>
        {sellerOrders.filter((order) => ['pending', 'accepted', 'preparing', 'ready'].includes(order.status)).length === 0
          ? <Text style={styles.sellerEmptyText}>No orders need attention right now.</Text>
          : sellerOrders.filter((order) => ['pending', 'accepted', 'preparing', 'ready'].includes(order.status)).map((order) => {
          const actionLabel: Record<string, string> = { pending: 'Review & confirm order', accepted: 'Start preparing', preparing: 'Mark ready' };
          const statusLabel: Record<string, string> = { pending: 'Awaiting seller confirmation', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready for pickup' };
          const orderStatusStyle = order.status === 'pending' ? styles.sellerStatusPending : styles.sellerStatusReady;
          return (
            <View key={order.dbId} style={styles.sellerOrderCard}>
              <View style={styles.sellerOrderHeader}>
                <Text style={styles.sellerOrderId}>{order.id}</Text>
                <View style={[styles.sellerStatusPill, orderStatusStyle]}><Text style={[styles.sellerStatusText, order.status === 'pending' && styles.sellerStatusPendingText]}>{statusLabel[order.status] || order.status.replace('_', ' ')}</Text></View>
              </View>
              <Text style={styles.sellerOrderMeta}>{order.deliveryAddress ? `Delivery requested · ${order.deliveryAddress}` : 'Collection details not provided'}</Text>
              <Text style={styles.sellerOrderMeta}>Scheduled · {order.deliveryDate} · {getDeliveryWindowLabel(order.deliverySlot)}</Text>
              {order.orderItems.length > 0 ? order.orderItems.map((item) => {
                const proposedQuantity = Number(substitutionQuantityDrafts[item.id] || item.quantity);
                const alternatives = inventory.filter((product) =>
                  !item.variantId
                  && (product.id === item.productId || product.isAvailable)
                  && Number(product.quantity || 0) + (product.id === item.productId ? item.quantity : 0) >= proposedQuantity
                  && product.unit === item.unit
                  && (!item.blendingRequested || product.blendingAvailable),
                );
                return (
                  <View key={item.id} style={styles.sellerSubstitutionItem}>
                    <Text style={styles.sellerOrderItem}>{item.quantity} × {item.name}</Text>
                    {item.blendingRequested ? (
                      <Text style={styles.sellerSubstitutionStatus}>
                        Buyer requested blending · {formatCurrency(item.blendingFee)} per unit
                      </Text>
                    ) : null}
                    {item.blendingRequested && item.blendingNote ? (
                      <Text style={styles.sellerSubstitutionStatus}>Preparation note: {item.blendingNote}</Text>
                    ) : null}
                    {item.substitutionStatus === 'pending'
                      ? <Text style={styles.sellerSubstitutionStatus}>Waiting for buyer approval</Text>
                      : item.substitutionStatus === 'accepted'
                        ? <Text style={styles.sellerSubstitutionStatus}>Buyer approved the replacement</Text>
                        : item.substitutionStatus === 'declined'
                          ? <Text style={styles.sellerSubstitutionStatus}>Buyer declined the replacement</Text>
                          : item.substitutionStatus === 'pending_payment'
                            ? <Text style={styles.sellerSubstitutionStatus}>Waiting for buyer to pay the price difference</Text>
                            : item.substitutionStatus === 'refund_pending'
                              ? <Text style={styles.sellerSubstitutionStatus}>Waiting for GetBuy support to process the buyer refund</Text>
                          : null}
                    {['pending', 'accepted', 'preparing'].includes(order.status)
                          && !['pending', 'pending_payment', 'refund_pending', 'accepted'].includes(item.substitutionStatus || '')
                          && !item.variantId
                          ? (
                            <TextInput
                              accessibilityLabel={`Proposed quantity for ${item.name}`}
                              keyboardType="decimal-pad"
                              onChangeText={(value) => setSubstitutionQuantityDrafts((current) => ({ ...current, [item.id]: value.replace(/[^0-9.]/g, '') }))}
                              placeholder="Proposed quantity"
                              style={styles.customQuantityInput}
                              value={substitutionQuantityDrafts[item.id] ?? String(item.quantity)}
                            />
                          ) : null}
                    {['pending', 'accepted', 'preparing'].includes(order.status)
                          && !['pending', 'pending_payment', 'refund_pending', 'accepted'].includes(item.substitutionStatus || '')
                      && alternatives.length > 0 ? (
                      <View style={styles.substitutionChoices}>
                        {alternatives.slice(0, 3).map((product) => (
                          <Pressable
                            accessibilityRole="button"
                            disabled={Boolean(submittingSubstitutionId)}
                            key={product.id}
                            onPress={() => void offerSubstitution(order, item, product, proposedQuantity)}
                            style={styles.substitutionChoice}
                          >
                            <Text style={styles.substitutionChoiceText}>
                              {submittingSubstitutionId === `${item.id}:${product.id}`
                                ? 'Sending…'
                                : (() => {
                                  const oldUnitTotal = item.unitPrice + (item.blendingRequested ? item.blendingFee : 0);
                                  const newUnitTotal = getProductUnitPrice(product) + (item.blendingRequested ? Number(product.blendingFee || 0) : 0);
                                  const difference = proposedQuantity * newUnitTotal - item.quantity * oldUnitTotal;
                                  const amountLabel = difference > 0
                                    ? `+${formatCurrency(difference)}`
                                    : difference < 0
                                      ? `−${formatCurrency(Math.abs(difference))}`
                                      : 'no price change';
                                  return `Offer ${product.name} · ${amountLabel}`;
                                })()}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : item.variantId ? (
                      <Text style={styles.sellerSubstitutionStatus}>Variant items cannot be changed through this substitution option.</Text>
                    ) : null}
                  </View>
                );
              }) : order.items.length > 0 ? order.items.map((item, index) => <Text key={`${order.dbId}-${index}`} style={styles.sellerOrderItem}>{item}</Text>) : <Text style={styles.sellerOrderItem}>Order items unavailable</Text>}
              <Text style={styles.sellerOrderTotal}>Items total {formatCurrency(order.total)}</Text>
              {order.promoCode ? <Text style={styles.sellerOrderMeta}>Promo {order.promoCode} · seller discount {formatCurrency(order.promoDiscount)} · estimated product payout {formatCurrency(Math.max(0, order.total - order.promoDiscount))}</Text> : null}
              <Text style={styles.sellerOrderAssignment}>{order.assignedDeliveryId ? 'A delivery partner is assigned.' : 'No delivery partner assigned yet.'} Pickup: {pickupDetails || 'add stall details in Store profile'}.</Text>
              <Text style={styles.sellerOrderMeta}>Scheduled · {order.deliveryDate} · {getDeliveryWindowLabel(order.deliverySlot)}</Text>
              {order.status === 'ready' ? (
                <View style={styles.sellerOrderActionDone}><Text style={styles.sellerOrderActionDoneText}>Waiting for collection</Text></View>
              ) : order.status === 'preparing' && order.orderItems.some((item) => ['pending', 'pending_payment', 'refund_pending'].includes(item.substitutionStatus || '')) ? (
                <View style={styles.sellerOrderActionDone}>
                  <Text style={styles.sellerOrderActionDoneText}>
                    {order.orderItems.some((item) => item.substitutionStatus === 'pending_payment')
                      ? 'Waiting for the buyer to pay the price difference'
                      : order.orderItems.some((item) => item.substitutionStatus === 'refund_pending')
                        ? 'Waiting for GetBuy support to process the buyer refund'
                        : 'Waiting for the buyer substitution decision'}
                  </Text>
                </View>
              ) : actionLabel[order.status] ? (
                <Pressable onPress={() => advanceSellerOrder(order)} style={styles.sellerOrderAction}>
                  <Text style={styles.sellerOrderActionText}>{actionLabel[order.status]}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}

        <View style={styles.sellerInventoryHeader}>
          <Text style={styles.sellerSectionTitle}>Your products</Text>
          <Text style={styles.inventoryMeta}>All {inventory.length} listings</Text>
        </View>
        {inventory.length === 0 ? <Text style={styles.sellerEmptyText}>Your listings will appear here after you add a product.</Text> : inventory.map((item) => (
          <View key={item.id} style={styles.sellerProductCard}>
            {item.imageUrl ? <Image source={{ uri: item.imageUrl }} style={styles.groceryThumb} /> : <View style={[styles.groceryThumb, styles.productImage]}><Ionicons color="#5C7FA9" name="leaf-outline" size={26} /></View>}
            <View style={styles.sellerProductDetails}>
              <Text style={styles.groceryName}>{item.name}</Text>
              <Text style={styles.groceryStock}>{item.quantity || '0'} {item.unit || 'item'} base stock{item.variants?.length ? ` · ${item.variants.map((variant) => `${variant.name}: ${variant.stock}`).join(' · ')}` : ''}</Text>
              <Text style={styles.groceryPrice}>{item.price}</Text>
              {item.priceUpdatedAt && isProductPriceStale(item.priceUpdatedAt) ? (
                <Text style={styles.sellerSubstitutionStatus}>
                  Price last reviewed {new Date(item.priceUpdatedAt).toLocaleDateString()}. Review this listing.
                </Text>
              ) : null}
            </View>
            <View style={styles.sellerProductActions}>
              <Text style={[styles.sellerStatusPill, item.isAvailable ? styles.sellerStatusReady : styles.sellerStatusPending, styles.sellerListingStatus]}>{item.isAvailable ? 'Available' : 'Unavailable'}</Text>
              <Pressable onPress={() => editProduct(item)} hitSlop={8} style={styles.sellerActionTap}><Text style={styles.linkText}>Edit</Text></Pressable>
              <Pressable onPress={() => setProductAvailability(item, !item.isAvailable)} hitSlop={8} style={styles.sellerActionTap}>
                <Text style={styles.linkText}>{item.isAvailable ? 'Mark unavailable' : Number(item.quantity || 0) > 0 || (item.variants || []).some((variant) => variant.stock > 0) ? 'Make available' : 'Add stock to activate'}</Text>
              </Pressable>
              <Pressable onPress={() => deleteProduct(item)} hitSlop={8} style={styles.sellerActionTap}><Text style={styles.deleteActionText}>Delete</Text></Pressable>
            </View>
          </View>
        ))}

        <Text style={styles.sellerFootnote}>Stock is shown as available to order. Stock reservation and order confirmation rules depend on your marketplace setup.</Text>

        <View style={styles.featureCard}>
          <Text style={styles.productName}>Stock & sales overview</Text>
          <Text style={styles.productStore}>Sales totals cover the last 30 days of completed orders.</Text>
          {inventory.map((product) => {
            const analytics = inventoryAnalytics.find((row) => row.product_id === product.id);
            return (
              <View key={`stock-${product.id}`} style={styles.featureCard}>
                <Text style={styles.productName}>{product.name}</Text>
                <Text style={styles.productStore}>{analytics?.units_sold_30d || 0} sold · {formatCurrency(Number(analytics?.sales_30d || 0))}</Text>
                {product.id ? (
                  <Field
                    label={`New stock count · ${product.unit || 'item'}`}
                    value={stockDrafts[product.id] || ''}
                    onChangeText={(value) => setStockDrafts((current) => ({ ...current, [product.id!]: value.replace(/[^0-9]/g, '') }))}
                    placeholder={product.quantity || '0'}
                    keyboardType="numeric"
                  />
                ) : null}
              </View>
            );
          })}
          <SecondaryButton label={isSavingBulkStock ? 'Updating stock…' : 'Save stock counts'} disabled={isSavingBulkStock} onPress={() => void saveBulkStock()} />
        </View>
        <View style={styles.featureCard}>
          <Text style={styles.sellerSectionTitle}>Stock alerts</Text>
          {inventory.filter((product) => product.isAvailable && (
            (Number(product.quantity || 0) > 0 && Number(product.quantity || 0) <= 5)
            || (product.variants || []).some((variant) => variant.stock > 0 && variant.stock <= 5)
          )).length === 0
            ? <Text style={styles.sellerEmptyText}>No available listings are at or below 5 units.</Text>
            : inventory.filter((product) => product.isAvailable && (
              (Number(product.quantity || 0) > 0 && Number(product.quantity || 0) <= 5)
              || (product.variants || []).some((variant) => variant.stock > 0 && variant.stock <= 5)
            )).map((product) => (
              <Text key={product.id} style={styles.productStore}>
                {product.name} · {Number(product.quantity || 0) > 0 && Number(product.quantity || 0) <= 5 ? `${product.quantity} ${product.unit} base stock` : ''}
                {(product.variants || []).filter((variant) => variant.stock > 0 && variant.stock <= 5).map((variant) => `${variant.name}: ${variant.stock}`).join(' · ')}
              </Text>
            ))}
          {marketplaceAlerts.filter((alert) => alert.alert_type === 'low_stock').slice(0, 5).map((alert) => (
            <Pressable key={alert.id} onPress={() => void markMarketplaceAlertRead(alert)}>
              <Text style={styles.dashboardNotice}>{alert.read_at ? 'Read · ' : 'New · '}{alert.message}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.featureCard}>
          <Text style={styles.sellerSectionTitle}>10% seller promo</Text>
          <Text style={styles.productStore}>Create one seller-funded code for buyers. The discount comes from your eligible product sales, not delivery or service fees.</Text>
          {!sellerPromoActive ? (
            <Field label="Promo code" value={sellerPromoCode} onChangeText={setSellerPromoCode} placeholder="4–20 letters or numbers" />
          ) : <Text style={styles.productName}>{sellerPromoCode} · 10% off</Text>}
          <PrimaryButton
            label={isSavingPromo ? 'Saving…' : sellerPromoActive ? 'Turn off promo code' : 'Create promo code'}
            disabled={isSavingPromo || (!sellerPromoActive && !/^[a-z0-9]{4,20}$/i.test(sellerPromoCode.trim()))}
            onPress={() => void saveSellerPromo()}
          />
        </View>
        <View style={styles.sellerBalanceCard}>
          <View style={styles.sellerBalanceHeader}>
            <View>
              <Text style={styles.sellerBalanceEyebrow}>STORE EARNINGS</Text>
              <Text style={styles.sellerBalanceValue}>{sellerPayoutSummary ? formatCurrency(sellerPayoutSummary.ready_for_payout) : 'Loading…'}</Text>
              <Text style={styles.sellerBalanceCaption}>Ready for admin payout</Text>
            </View>
            <Ionicons color="#D9ECFF" name="wallet-outline" size={28} />
          </View>
          <View style={styles.sellerBalanceDetails}>
            <View style={styles.sellerBalanceDetail}>
              <Text style={styles.sellerBalanceDetailValue}>{sellerPayoutSummary ? formatCurrency(sellerPayoutSummary.awaiting_reconciliation) : '—'}</Text>
              <Text style={styles.sellerBalanceDetailLabel}>Awaiting cash reconciliation</Text>
            </View>
            <View style={styles.sellerBalanceDetail}>
              <Text style={styles.sellerBalanceDetailValue}>{sellerPayoutSummary ? formatCurrency(sellerPayoutSummary.paid_to_date) : '—'}</Text>
              <Text style={styles.sellerBalanceDetailLabel}>Paid to date</Text>
            </View>
          </View>
          <Text style={styles.sellerBalanceNote}>On successful payment, seller product amounts are routed to each store’s linked Monnify subaccount, net of seller-funded promo discounts. Buyer payment verification does not confirm the seller’s bank settlement; check the Monnify settlement details below.</Text>
        </View>
        <View style={styles.sellerReviewsCard}>
          <Text style={styles.sellerSectionTitle}>Monnify seller settlements</Text>
          <Text style={styles.sellerEmptyText}>A buyer payment can be verified before Monnify confirms settlement to your account.</Text>
          {sellerMonnifySettlements.length === 0
            ? <Text style={styles.sellerEmptyText}>No Monnify seller payments to show yet.</Text>
            : sellerMonnifySettlements.map((settlement) => {
              const isSettled = settlement.settlement_status === 'settled';
              const statusLabel = settlement.split_status !== 'paid'
                ? 'Waiting for buyer payment'
                : isSettled
                  ? 'Settled by Monnify'
                  : 'Buyer paid · Awaiting Monnify confirmation';
              return (
                <View key={settlement.split_id} style={styles.sellerReviewRow}>
                  <Text style={styles.sellerOrderItem}>
                    Order #{settlement.order_id.slice(0, 8).toUpperCase()} · {settlement.store_name}
                  </Text>
                  <Text style={styles.sellerSettlementAmount}>
                    {formatCurrency(settlement.amount)} · {statusLabel}
                  </Text>
                  {settlement.buyer_paid_at ? (
                    <Text style={styles.sellerReviewDate}>
                      Buyer payment verified {new Date(settlement.buyer_paid_at).toLocaleDateString()}
                    </Text>
                  ) : null}
                  {settlement.settlement_reference ? (
                    <Text style={styles.sellerReviewDate}>Monnify settlement reference: {settlement.settlement_reference}</Text>
                  ) : null}
                </View>
              );
            })}
        </View>
        <View style={styles.sellerReviewsCard}>
          <Text style={styles.sellerSectionTitle}>Recent store reviews</Text>
          {sellerReviews.length === 0
            ? <Text style={styles.sellerEmptyText}>Confirmed order reviews will appear here.</Text>
            : sellerReviews.map((review, index) => (
              <View key={`${review.created_at}-${index}`} style={styles.sellerReviewRow}>
                <Text style={styles.sellerReviewRating}>{'★'.repeat(Number(review.rating))} · {review.rating}/5</Text>
                {review.review ? <Text style={styles.sellerOrderItem}>{review.review}</Text> : <Text style={styles.sellerEmptyText}>No written comment.</Text>}
                <Text style={styles.sellerReviewDate}>{new Date(review.created_at).toLocaleDateString()}</Text>
              </View>
            ))}
        </View>
        {dashboardNotice ? <Text style={styles.dashboardNotice}>{dashboardNotice}</Text> : null}
      </Shell>
    );
  }

  if (screen === 'deliveryDashboard') {
    const activeDeliveryOrders = deliveryOrders.filter((order) =>
      order.assignedToCurrent && ['ready', 'out_for_delivery'].includes(order.status),
    );
    const visibleDeliveryOrders = deliveryOrders.filter((order) =>
      (order.assignedToCurrent && ['ready', 'out_for_delivery'].includes(order.status))
      || (order.status === 'ready' && !order.assignedToCurrent),
    );
    const completedDeliveryOrders = deliveryOrders.filter((order) =>
      order.assignedToCurrent && order.status === 'completed',
    );
    const readyOrder = activeDeliveryOrders.find((order) => order.status === 'ready');

    return (
      <Shell
        toast={toast}
        footer={
          <View style={styles.deliveryTabBar}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: deliveryTab === 'assignments' }}
              onPress={() => setDeliveryTab('assignments')}
              style={styles.deliveryTab}
            >
              <Ionicons color={deliveryTab === 'assignments' ? '#FFF' : '#C9DFFF'} name="clipboard-outline" size={22} />
              <Text style={[styles.deliveryTabLabel, deliveryTab === 'assignments' && styles.deliveryTabSelected]}>Assignments</Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: deliveryTab === 'completed' }}
              onPress={() => setDeliveryTab('completed')}
              style={styles.deliveryTab}
            >
              <Ionicons color={deliveryTab === 'completed' ? '#FFF' : '#C9DFFF'} name="checkmark-done-outline" size={22} />
              <Text style={[styles.deliveryTabLabel, deliveryTab === 'completed' && styles.deliveryTabSelected]}>Completed</Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              onPress={() => setScreen('profile')}
              style={styles.deliveryTab}
            >
              <Ionicons color="#C9DFFF" name="person-outline" size={22} />
              <Text style={styles.deliveryTabLabel}>Profile</Text>
            </Pressable>
          </View>
        }
      >
        <View style={styles.deliveryHeader}>
          <LogoLockup compact />
          <View style={styles.headerActions}>
            <NotificationButton unreadCount={notifications.filter((item) => !item.read_at).length + marketplaceAlerts.filter((item) => !item.read_at).length} onPress={() => setScreen('notifications')} />
            <Pressable accessibilityRole="button" accessibilityLabel="Open profile" onPress={() => setScreen('profile')} style={styles.deliveryProfileButton}>
              <Ionicons color="#143A73" name="person-outline" size={23} />
            </Pressable>
          </View>
        </View>
        <Text style={styles.deliveryEyebrow}>DELIVERY PARTNER · {(serviceArea || location || 'YOUR AREA').toUpperCase()}</Text>
        <Text style={styles.deliveryHeroTitle}>Ready, {name.trim().split(/\s+/)[0] || 'there'}?</Text>
        <Text style={styles.deliverySubtitle}>
          {readyOrder
            ? 'A pickup is ready for you at the market.'
            : activeDeliveryOrders.length
              ? 'Your delivery is in progress.'
              : 'Your next pickup will appear here when it is ready.'}
        </Text>

        <View style={styles.riderVerificationPanel}>
          <View style={styles.riderVerificationHeading}>
            <Text style={styles.riderVerificationTitle}>Rider verification</Text>
            <AdminStatusPill label={riderVerificationStatus} />
          </View>
          {riderVerificationStatus === 'verified' ? (
            <Text style={styles.riderVerificationCopy}>Vehicle plate {riderPlateNumber} is verified. You can go online when you’re ready.</Text>
          ) : riderVerificationStatus === 'pending' ? (
            <Text style={styles.riderVerificationCopy}>Your documents are being reviewed. You can go online after approval.</Text>
          ) : (
            <>
              <Text style={styles.riderVerificationCopy}>
                {riderVerificationStatus === 'rejected'
                  ? 'Your previous submission was not approved. Update the photos and submit again.'
                  : 'Add your vehicle registration number and clear photos of the required documents. Only you and GetBuy admins can see them.'}
              </Text>
              <Field label="Vehicle plate number" value={riderPlateNumber} onChangeText={setRiderPlateNumber} placeholder="e.g. ABC 123 XY" />
              <VerificationPhotoPicker label="Vehicle number plate" photo={verificationPhotos.plate} onPress={() => chooseVerificationPhoto('plate')} />
              <VerificationPhotoPicker label="Roadworthiness document" photo={verificationPhotos.roadworthiness} onPress={() => chooseVerificationPhoto('roadworthiness')} />
              <VerificationPhotoPicker label="Driver licence" photo={verificationPhotos.driverLicense} onPress={() => chooseVerificationPhoto('driverLicense')} />
              <PrimaryButton
                label={isSubmittingVerification ? 'Submitting…' : 'Submit rider verification'}
                disabled={isSubmittingVerification || !riderPlateNumber.trim() || !verificationPhotos.plate || !verificationPhotos.roadworthiness || !verificationPhotos.driverLicense}
                onPress={requestRiderVerification}
              />
            </>
          )}
        </View>

        <View style={styles.deliveryMetrics}>
          <View style={styles.deliveryMetric}>
            <Text style={styles.deliveryMetricValue}>{activeDeliveryOrders.length}</Text>
            <Text style={styles.deliveryMetricLabel}>Active assignment</Text>
          </View>
          <View style={styles.deliveryMetric}>
            <Text style={styles.deliveryMetricValue}>{completedDeliveryOrders.length}</Text>
            <Text style={styles.deliveryMetricLabel}>Delivered today</Text>
          </View>
        </View>

        <View style={styles.riderEarningsCard}>
          <Text style={styles.riderEarningsEyebrow}>RIDER EARNINGS · TODAY</Text>
          <Text style={styles.riderEarningsToday}>{riderPayoutSummary ? formatCurrency(riderPayoutSummary.earned_today) : 'Loading…'}</Text>
          <View style={styles.riderEarningsDetails}>
            <View style={styles.riderEarningsDetail}>
              <Text style={styles.riderEarningsAmount}>{riderPayoutSummary ? formatCurrency(riderPayoutSummary.awaiting_reconciliation) : '—'}</Text>
              <Text style={styles.riderEarningsLabel}>Waiting for payout confirmation</Text>
            </View>
            <View style={styles.riderEarningsDetail}>
              <Text style={styles.riderEarningsAmount}>{riderPayoutSummary ? formatCurrency(riderPayoutSummary.ready_for_payout) : '—'}</Text>
              <Text style={styles.riderEarningsLabel}>Ready for transfer</Text>
            </View>
            <View style={styles.riderEarningsDetail}>
              <Text style={styles.riderEarningsAmount}>{riderPayoutSummary ? formatCurrency(riderPayoutSummary.paid_to_date) : '—'}</Text>
              <Text style={styles.riderEarningsLabel}>Paid to date</Text>
            </View>
          </View>
          <Text style={styles.riderEarningsNote}>Monnify transfers processing: {riderPayoutSummary ? formatCurrency(riderPayoutSummary.transfer_processing) : '—'}</Text>
          <Text style={styles.riderEarningsNote}>Rider earnings match the fixed delivery fees for each pickup. Monnify transfers start after the buyer confirms receipt; cash orders require remittance confirmation.</Text>
        </View>

        {deliveryTab === 'assignments' ? (
          <>
            <View style={styles.deliverySectionHeader}>
              <Text style={styles.deliverySectionTitle}>Your next pickup</Text>
              <Pressable onPress={updateDeliveryAvailability} style={styles.deliveryAvailability}>
                <View style={[styles.deliveryAvailabilityDot, deliveryStatus === 'Available' && styles.deliveryAvailabilityDotOn]} />
                <Text style={styles.deliveryAvailabilityText}>{deliveryStatus}</Text>
              </Pressable>
            </View>
            {visibleDeliveryOrders.length === 0 ? (
              <View style={styles.deliveryEmptyCard}>
                <Text style={styles.deliveryEmptyTitle}>No active assignments</Text>
                <Text style={styles.deliveryEmptyText}>Ready orders in your market will appear here.</Text>
              </View>
            ) : visibleDeliveryOrders.map((order) => {
              const isReady = order.status === 'ready';
              const statusLabel = isReady ? 'Ready for pickup' : 'In transit';
              return (
                <View key={order.id} style={styles.deliveryOrderCard}>
                  <View style={styles.deliveryOrderTop}>
                    <Text style={styles.deliveryOrderId}>Order #{order.orderId.slice(0, 8).toUpperCase()}</Text>
                    <View style={styles.deliveryStatusPill}><Text style={styles.deliveryStatusPillText}>{statusLabel}</Text></View>
                  </View>
                  <Text style={styles.deliveryAssignmentMeta}>
                    {order.assignedToCurrent ? 'Assigned to you' : 'Ready to claim'} · {order.deliveryDate} · {getDeliveryWindowLabel(order.deliverySlot)}
                  </Text>
                  <View style={styles.deliveryProgress}>
                    <View style={[styles.deliveryProgressLine, styles.deliveryProgressActive]} />
                    <View style={[styles.deliveryProgressLine, !isReady && styles.deliveryProgressActive]} />
                    <View style={styles.deliveryProgressLine} />
                  </View>
                  <View style={styles.deliveryProgressLabels}>
                    <Text style={styles.deliveryProgressLabel}>Assigned</Text>
                    <Text style={styles.deliveryProgressLabel}>{isReady ? 'Collect' : 'Collected'}</Text>
                    <Text style={styles.deliveryProgressLabel}>Deliver</Text>
                  </View>

                  <View style={styles.deliveryInfoRow}>
                    <View style={styles.deliveryInfoIcon}><Ionicons color="#143A73" name="storefront-outline" size={21} /></View>
                    <View style={styles.deliveryInfoCopy}>
                      <Text style={styles.deliveryInfoEyebrow}>PICKUP · SELLER</Text>
                      <Text style={styles.deliveryInfoTitle}>{order.marketArea || order.pickupDetails.split(' · ')[0]}</Text>
                      <Text style={styles.deliveryInfoBody}>{order.pickupDetails.split(' · ').slice(1).join(' · ') || 'Seller pickup details'}</Text>
                    </View>
                  </View>
                  <View style={styles.deliveryInfoRow}>
                    <View style={styles.deliveryInfoIcon}><Ionicons color="#143A73" name="location-outline" size={21} /></View>
                    <View style={styles.deliveryInfoCopy}>
                      <Text style={styles.deliveryInfoEyebrow}>DELIVER TO · BUYER</Text>
                      <Text style={styles.deliveryInfoTitle}>{order.buyerName}</Text>
                      <Text style={styles.deliveryInfoBody}>{[order.deliveryAddress, order.buyerDirections].filter(Boolean).join('. ')}</Text>
                    </View>
                  </View>

                  <View style={styles.deliveryCheckCard}>
                    <Text style={styles.deliveryCheckTitle}>Check before collecting</Text>
                    <Text style={styles.deliveryInfoBody}>{order.itemsSummary}</Text>
                    {order.paymentMethod === 'cash_on_delivery' ? (
                      <Text style={styles.deliveryInfoBody}>Collect {formatCurrency(order.total)} cash from the buyer on delivery</Text>
                    ) : order.paymentMethod === 'monnify' ? (
                      <Text style={styles.deliveryInfoBody}>
                        {order.paymentSimulated ? 'Test payment marked successful. Do not collect cash.' : 'Paid online. Do not collect cash.'}
                      </Text>
                    ) : (
                      <Text style={styles.deliveryInfoBody}>Payment method unavailable. Confirm with GetBuy before collecting any money.</Text>
                    )}
                  </View>

                  {order.assignedToCurrent
                    ? <SecondaryButton label={`Chat with buyer · ${order.marketArea || 'order'}`} onPress={() => void openOrderChat(order.orderId, currentUserId || undefined)} />
                    : null}
                  {order.assignedToCurrent && order.status === 'out_for_delivery' ? (
                    <SecondaryButton
                      label={isCallingDeliveryContact ? 'Opening phone…' : 'Call buyer'}
                      disabled={isCallingDeliveryContact}
                      onPress={() => void callDeliveryContact(order.orderId, order.status, order.fulfillmentId)}
                    />
                  ) : null}
                  {!order.assignedToCurrent && isReady ? (
                    <Pressable
                      disabled={deliveryStatus !== 'Available'}
                      onPress={() => claimDeliveryOrder(order.id)}
                      style={[styles.deliveryPrimaryButton, deliveryStatus !== 'Available' && styles.disabledButton]}
                    >
                      <Text style={styles.deliveryPrimaryButtonText}>Accept this assignment</Text>
                    </Pressable>
                  ) : isReady ? (
                    <Pressable                     onPress={() => startDeliveryOrder(order)} style={styles.deliveryPrimaryButton}>
                      <View style={styles.deliveryPrimaryButtonContent}><Ionicons color="#FFF" name="cube-outline" size={18} /><Text style={styles.deliveryPrimaryButtonText}>Mark collected · start delivery</Text></View>
                    </Pressable>
                  ) : (
                    <View>
                      <SecondaryButton
                        label={deliveryProofDrafts[order.id] ? 'Retake delivery photo' : 'Take delivery photo'}
                        onPress={() => void captureDeliveryProof(order.id)}
                      />
                      {deliveryProofDrafts[order.id] ? (
                        <Image
                          accessibilityLabel="Selected delivery proof"
                          source={{ uri: deliveryProofDrafts[order.id].uri }}
                          style={styles.deliveryProofImage}
                        />
                      ) : (
                        <Text style={styles.deliveryHint}>Add a clear photo at the buyer’s address before completing delivery.</Text>
                      )}
                      <Text style={styles.deliveryInfoEyebrow}>BUYER HANDOFF CODE</Text>
                      <TextInput
                        accessibilityLabel="Enter the buyer's handoff code"
                        autoCapitalize="characters"
                        autoCorrect={false}
                        maxLength={8}
                        onChangeText={(value) => setDeliveryOtpDrafts((current) => ({
                          ...current,
                          [order.id]: value.replace(/[^0-9a-f]/gi, '').toUpperCase(),
                        }))}
                        placeholder="8-character code"
                        style={styles.customQuantityInput}
                        value={deliveryOtpDrafts[order.id] || ''}
                      />
                      <Pressable
                        disabled={!deliveryProofDrafts[order.id]
                          || !/^[0-9A-F]{8}$/.test(deliveryOtpDrafts[order.id] || '')
                          || submittingDeliveryProofId === order.id}
                        onPress={() => { void finishDeliveryOrder(order.id); }}
                        style={[styles.deliveryPrimaryButton, (!deliveryProofDrafts[order.id]
                          || !/^[0-9A-F]{8}$/.test(deliveryOtpDrafts[order.id] || '')
                          || submittingDeliveryProofId === order.id) && styles.disabledButton]}
                      >
                        <View style={styles.deliveryPrimaryButtonContent}>
                          <Ionicons color="#FFF" name="checkmark-circle-outline" size={18} />
                          <Text style={styles.deliveryPrimaryButtonText}>
                            {submittingDeliveryProofId === order.id ? 'Verifying handoff…' : 'Verify code & mark delivered'}
                          </Text>
                        </View>
                      </Pressable>
                    </View>
                  )}
                  <Text style={styles.deliveryHint}>
                    {isReady ? 'After collection, status becomes in transit. Mark delivered at the destination.' : 'When you arrive, mark the order delivered to complete the handoff.'}
                  </Text>
                </View>
              );
            })}
            <Text style={[styles.deliverySectionTitle, styles.deliveryCompletedHeading]}>Completed today</Text>
            {completedDeliveryOrders.length === 0 ? (
              <Text style={styles.deliveryInfoBody}>No deliveries completed today.</Text>
            ) : completedDeliveryOrders.map((order) => (
              <View key={order.id} style={styles.deliveryCompletedCard}>
                <View style={styles.deliveryOrderTop}>
                  <Text style={styles.deliveryOrderId}>Order #{order.id.slice(0, 8).toUpperCase()}</Text>
                  <View style={styles.deliveryStatusPill}><Text style={styles.deliveryStatusPillText}>Delivered</Text></View>
                </View>
                <View style={styles.deliveryRoute}><Text style={styles.deliveryInfoBody}>{order.pickupDetails.split(' · ')[0]}</Text><Ionicons color="#536A86" name="arrow-forward" size={15} /><Text style={styles.deliveryInfoBody}>{order.buyerName}</Text></View>
                <Text style={styles.deliveryInfoBody}>{order.deliveryAddress} · Delivered at {new Date(order.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
                <View style={styles.remittancePanel}>
                  {order.paymentMethod === 'monnify' ? (
                    <Text style={styles.remittanceStatus}>
                      {order.paymentSimulated ? 'Test payment; no cash is due from the buyer.' : 'Paid online; no cash remittance is due.'}
                    </Text>
                  ) : order.paymentMethod !== 'cash_on_delivery' ? (
                    <Text style={styles.remittanceStatus}>Payment method unavailable. Do not collect or remit cash until GetBuy confirms the payment type.</Text>
                  ) : (
                    <>
                      <Text style={styles.remittanceTitle}>Cash remittance · {formatCurrency(order.total)}</Text>
                      {riderRemittances[order.id]?.status === 'confirmed' ? (
                        <Text style={styles.remittanceStatus}>Transfer confirmed. Your cash-order payout is ready for GetBuy to process.</Text>
                      ) : riderRemittances[order.id]?.status === 'pending' ? (
                        <Text style={styles.remittanceStatus}>Transfer reference {riderRemittances[order.id].transfer_reference} is awaiting admin confirmation.</Text>
                      ) : (
                        <>
                          {collectionAccount ? (
                            <Text style={styles.remittanceHint}>Transfer the full cash collected to {collectionAccount.bank_name}, {collectionAccount.account_name} · {collectionAccount.account_number}.</Text>
                          ) : (
                            <Text style={styles.remittanceHint}>GetBuy’s collection account has not been configured. Contact marketplace support before transferring the cash.</Text>
                          )}
                          <Field
                            label="Bank transfer reference"
                            value={remittanceReferences[order.id] || ''}
                            onChangeText={(value) => setRemittanceReferences((current) => ({ ...current, [order.id]: value }))}
                            placeholder="Transfer reference"
                          />
                          <Pressable disabled={submittingRemittanceId === order.id || !collectionAccount || !(remittanceReferences[order.id] || '').trim()} onPress={() => { void submitCodRemittance(order.id); }} style={[styles.deliveryRemitButton, (!collectionAccount || !(remittanceReferences[order.id] || '').trim()) && styles.disabledButton]}>
                            <Text style={styles.deliveryPrimaryButtonText}>{submittingRemittanceId === order.id ? 'Submitting…' : 'Submit remittance reference'}</Text>
                          </Pressable>
                        </>
                      )}
                    </>
                  )}
                </View>
              </View>
            ))}
          </>
        ) : (
          <>
            <Text style={styles.deliverySectionTitle}>Completed today</Text>
            {completedDeliveryOrders.length === 0 ? (
              <View style={styles.deliveryEmptyCard}>
                <Text style={styles.deliveryEmptyTitle}>No completed deliveries yet</Text>
                <Text style={styles.deliveryEmptyText}>Completed assignments will be listed here.</Text>
              </View>
            ) : completedDeliveryOrders.map((order) => (
              <View key={order.id} style={styles.deliveryCompletedCard}>
                <View style={styles.deliveryOrderTop}>
                  <Text style={styles.deliveryOrderId}>Order #{order.id.slice(0, 8).toUpperCase()}</Text>
                  <View style={styles.deliveryStatusPill}><Text style={styles.deliveryStatusPillText}>Delivered</Text></View>
                </View>
                <View style={styles.deliveryRoute}><Text style={styles.deliveryInfoBody}>{order.pickupDetails.split(' · ')[0]}</Text><Ionicons color="#536A86" name="arrow-forward" size={15} /><Text style={styles.deliveryInfoBody}>{order.buyerName}</Text></View>
                <Text style={styles.deliveryInfoBody}>{order.deliveryAddress} · Delivered at {new Date(order.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
                <View style={styles.remittancePanel}>
                  {order.paymentMethod === 'monnify' ? (
                    <Text style={styles.remittanceStatus}>
                      {order.paymentSimulated ? 'Test payment; no cash is due from the buyer.' : 'Paid online; no cash remittance is due.'}
                    </Text>
                  ) : order.paymentMethod !== 'cash_on_delivery' ? (
                    <Text style={styles.remittanceStatus}>Payment method unavailable. Do not collect or remit cash until GetBuy confirms the payment type.</Text>
                  ) : (
                    <>
                      <Text style={styles.remittanceTitle}>Cash remittance · {formatCurrency(order.total)}</Text>
                      {riderRemittances[order.id]?.status === 'confirmed' ? (
                        <Text style={styles.remittanceStatus}>Transfer confirmed. Your cash-order payout is ready for GetBuy to process.</Text>
                      ) : riderRemittances[order.id]?.status === 'pending' ? (
                        <Text style={styles.remittanceStatus}>Transfer reference {riderRemittances[order.id].transfer_reference} is awaiting admin confirmation.</Text>
                      ) : (
                        <>
                          {collectionAccount ? (
                            <Text style={styles.remittanceHint}>Transfer the full cash collected to {collectionAccount.bank_name}, {collectionAccount.account_name} · {collectionAccount.account_number}.</Text>
                          ) : (
                            <Text style={styles.remittanceHint}>GetBuy’s collection account has not been configured. Contact marketplace support before transferring the cash.</Text>
                          )}
                          <Field
                            label="Bank transfer reference"
                            value={remittanceReferences[order.id] || ''}
                            onChangeText={(value) => setRemittanceReferences((current) => ({ ...current, [order.id]: value }))}
                            placeholder="Transfer reference"
                          />
                          <Pressable disabled={submittingRemittanceId === order.id || !collectionAccount || !(remittanceReferences[order.id] || '').trim()} onPress={() => { void submitCodRemittance(order.id); }} style={[styles.deliveryRemitButton, (!collectionAccount || !(remittanceReferences[order.id] || '').trim()) && styles.disabledButton]}>
                            <Text style={styles.deliveryPrimaryButtonText}>{submittingRemittanceId === order.id ? 'Submitting…' : 'Submit remittance reference'}</Text>
                          </Pressable>
                        </>
                      )}
                    </>
                  )}
                </View>
              </View>
            ))}
          </>
        )}
        {deliveryTab === 'completed' ? (
          <>
            <Text style={[styles.deliverySectionTitle, styles.deliveryCompletedHeading]}>Delivery history</Text>
            {riderHistory.length === 0 ? (
              <Text style={styles.deliveryInfoBody}>No previous deliveries to show.</Text>
            ) : riderHistory.map((item) => (
              <View key={item.order_id} style={styles.deliveryCompletedCard}>
                <View style={styles.deliveryOrderTop}>
                  <Text style={styles.deliveryOrderId}>Order #{item.order_id.slice(0, 8).toUpperCase()}</Text>
                  <AdminStatusPill label={item.status} />
                </View>
                <Text style={styles.deliveryInfoBody}>{item.delivery_date} · {getDeliveryWindowLabel(item.delivery_slot)}</Text>
                <Text style={styles.deliveryInfoBody}>Rider payout · {formatCurrency(Number(item.rider_payout))} · {item.remittance_status.replace('_', ' ')}</Text>
                {item.buyer_confirmed_at ? <Text style={styles.remittanceStatus}>Buyer confirmed receipt.</Text> : null}
              </View>
            ))}
          </>
        ) : null}
        {dashboardNotice ? <Text style={styles.dashboardNotice}>{dashboardNotice}</Text> : null}
      </Shell>
    );
  }

  if (screen === 'adminDashboard') {
    const snapshot = adminSnapshot;
    const query = adminSearch.trim().toLowerCase();
    const filteredOrders = (snapshot?.orders || []).filter((order) =>
      `${order.id} ${order.status} ${order.buyer_name} ${order.delivery_address}`.toLowerCase().includes(query),
    );
    const filteredStores = (snapshot?.stores || []).filter((store) =>
      `${store.name} ${store.category} ${store.market_area} ${store.owner_name} ${store.verification_status}`.toLowerCase().includes(query),
    );
    const filteredProducts = (snapshot?.products || []).filter((product) =>
      `${product.name} ${product.category} ${product.store_name}`.toLowerCase().includes(query),
    );
    const filteredUsers = (snapshot?.users || []).filter((user) =>
      `${user.full_name} ${user.role} ${user.area}`.toLowerCase().includes(query),
    );
    const filteredIssues = adminIssues.filter((issue) =>
      `${issue.order_id} ${issue.buyer_id} ${issue.issue_type} ${issue.description} ${issue.status}`.toLowerCase().includes(query),
    );
    const adminTabs: Array<{ id: typeof adminTab; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = [
      { id: 'overview', label: 'Overview', icon: 'grid-outline' },
      { id: 'orders', label: 'Orders', icon: 'receipt-outline' },
      { id: 'stores', label: 'Stores', icon: 'storefront-outline' },
      { id: 'products', label: 'Products', icon: 'pricetag-outline' },
      { id: 'people', label: 'People & riders', icon: 'people-outline' },
      { id: 'issues', label: 'Support & refunds', icon: 'alert-circle-outline' },
    ];

    return (
      <Shell>
        <View style={styles.adminPanel}>
        <View style={styles.adminHeader}>
          <View style={styles.adminHeaderCopy}>
            <Text style={styles.adminEyebrow}>GETBUY OPERATIONS</Text>
            <Text style={styles.adminTitle}>Admin panel</Text>
            <Text style={styles.adminSubtitle}>Monitor orders, sellers, products and delivery partners.</Text>
          </View>
          <View style={styles.adminHeaderActions}>
            <Pressable
              accessibilityLabel="Refresh admin dashboard"
              accessibilityRole="button"
              disabled={isLoadingAdminSnapshot}
              onPress={() => setAdminRefreshKey((key) => key + 1)}
              style={styles.adminIconButton}
            >
              <Ionicons color="#143A73" name="refresh-outline" size={20} />
            </Pressable>
            <Pressable onPress={handleSignOut} style={styles.adminSignOutButton}>
              <Ionicons color="#9C3D3D" name="log-out-outline" size={18} />
              <Text style={styles.adminSignOutText}>Sign out</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.adminTabBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.adminTabScroll}>
            {adminTabs.map((tab) => (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: adminTab === tab.id }}
                key={tab.id}
                onPress={() => { setAdminTab(tab.id); setAdminSearch(''); }}
                style={[styles.adminTab, adminTab === tab.id && styles.adminTabActive]}
              >
                <Ionicons color={adminTab === tab.id ? '#FFF' : '#536A86'} name={tab.icon} size={17} />
                <Text style={[styles.adminTabText, adminTab === tab.id && styles.adminTabTextActive]}>{tab.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {adminTab !== 'overview' ? (
          <View style={styles.adminSearchBox}>
            <Ionicons color="#536A86" name="search-outline" size={19} />
            <TextInput
              accessibilityLabel={`Search ${adminTab}`}
              onChangeText={setAdminSearch}
              placeholder={`Search ${adminTab === 'people' ? 'people and riders' : adminTab}...`}
              placeholderTextColor="#7D91A8"
              style={styles.adminSearchInput}
              value={adminSearch}
            />
            {adminSearch ? <Pressable accessibilityLabel="Clear search" onPress={() => setAdminSearch('')}><Ionicons color="#536A86" name="close-circle" size={19} /></Pressable> : null}
          </View>
        ) : null}

        {isLoadingAdminSnapshot && !snapshot ? <Text style={styles.adminLoading}>Loading marketplace data…</Text> : null}
        {!isSupabaseConfigured ? <Text style={styles.authError}>Connect Supabase to load admin data.</Text> : null}

        {adminTab === 'overview' && snapshot ? (
          <>
            <View style={styles.adminMetricGrid}>
              <View style={styles.adminMetricCard}><Text style={styles.adminMetricLabel}>Live orders</Text><Text style={styles.adminMetricValue}>{snapshot.metrics.live_orders}</Text><Ionicons color="#1D4E89" name="receipt-outline" size={20} /></View>
              <View style={styles.adminMetricCard}><Text style={styles.adminMetricLabel}>Stores</Text><Text style={styles.adminMetricValue}>{snapshot.metrics.stores}</Text><Ionicons color="#1D4E89" name="storefront-outline" size={20} /></View>
              <View style={styles.adminMetricCard}><Text style={styles.adminMetricLabel}>Buyers</Text><Text style={styles.adminMetricValue}>{snapshot.metrics.buyers}</Text><Ionicons color="#1D4E89" name="people-outline" size={20} /></View>
              <View style={styles.adminMetricCard}><Text style={styles.adminMetricLabel}>Riders online</Text><Text style={styles.adminMetricValue}>{snapshot.metrics.available_riders}</Text><Ionicons color="#1D4E89" name="bicycle-outline" size={20} /></View>
            </View>
            <Pressable onPress={() => setAdminTab('stores')} style={styles.adminAttentionCard}>
              <View style={styles.adminAttentionIcon}><Ionicons color="#A44A13" name="shield-checkmark-outline" size={21} /></View>
              <View style={styles.adminAttentionCopy}>
                <Text style={styles.adminAttentionTitle}>Store verification</Text>
                <Text style={styles.adminAttentionSubtitle}>{snapshot.metrics.pending_verification} request{snapshot.metrics.pending_verification === 1 ? '' : 's'} awaiting review</Text>
                <Text style={styles.adminAttentionSubtitle}>{snapshot.metrics.pending_rider_verification} rider request{snapshot.metrics.pending_rider_verification === 1 ? '' : 's'} awaiting review</Text>
              </View>
              <Ionicons color="#536A86" name="chevron-forward" size={20} />
            </Pressable>
            <View style={styles.adminSectionHeading}>
              <Text style={styles.adminSectionTitle}>Recent orders</Text>
              <Pressable accessibilityRole="button" onPress={() => setAdminTab('orders')}><Text style={styles.adminSeeAll}>View all</Text></Pressable>
            </View>
            {snapshot.orders.slice(0, 5).map((order) => (
              <View key={order.id} style={styles.adminListCard}>
                <View style={styles.adminListMain}>
                  <Text style={styles.adminListTitle}>Order #{order.id.slice(0, 8).toUpperCase()}</Text>
                  <Text style={styles.adminListSub}>{order.buyer_name} · {order.item_count} item{order.item_count === 1 ? '' : 's'}</Text>
                </View>
                <View style={styles.adminListEnd}>
                  <Text style={styles.adminListAmount}>{formatCurrency(Number(order.total))}</Text>
                  <AdminStatusPill label={order.status.replaceAll('_', ' ')} />
                </View>
              </View>
            ))}
            {snapshot.orders.length === 0 ? <Text style={styles.adminEmpty}>No orders have been placed yet.</Text> : null}
          </>
        ) : null}

        {adminTab === 'orders' ? (
          <>
            <View style={styles.adminSectionHeading}><Text style={styles.adminSectionTitle}>Orders</Text><Text style={styles.adminCount}>{filteredOrders.length} shown · latest 100</Text></View>
            {filteredOrders.map((order) => (
              <View key={order.id} style={styles.adminListCard}>
                <View style={styles.adminListMain}>
                  <Text style={styles.adminListTitle}>#{order.id.slice(0, 8).toUpperCase()} · {order.buyer_name}</Text>
                  <Text style={styles.adminListSub}>{order.item_count} item{order.item_count === 1 ? '' : 's'} · {order.payment_method.replaceAll('_', ' ')} · Rider: {order.rider_name}</Text>
                  <Text style={styles.adminListSub} numberOfLines={2}>{order.delivery_address}</Text>
                  <Text style={styles.adminListDate}>{new Date(order.created_at).toLocaleString()}</Text>
                </View>
                <View style={styles.adminListEnd}>
                  <Text style={styles.adminListAmount}>{formatCurrency(Number(order.total))}</Text>
                  <AdminStatusPill label={order.status.replaceAll('_', ' ')} />
                </View>
              </View>
            ))}
            {filteredOrders.length === 0 ? <Text style={styles.adminEmpty}>No matching orders.</Text> : null}
          </>
        ) : null}

        {adminTab === 'stores' ? (
          <>
            <View style={styles.adminSectionHeading}><Text style={styles.adminSectionTitle}>Stores & verification</Text><Text style={styles.adminCount}>{filteredStores.length} shown</Text></View>
            {verificationRequests.length > 0 ? <Text style={styles.adminHelper}>Review store information and contact each seller before approving their verified badge.</Text> : null}
            {verificationRequests.filter((request) => `${request.store_name} ${request.category} ${request.market_area} ${request.owner_name}`.toLowerCase().includes(query)).map((request) => (
              <View key={request.store_id} style={styles.verificationRequestCard}>
                <View style={styles.adminVerificationHeader}>
                  <Text style={styles.verificationStoreName}>{request.store_name}</Text>
                  <AdminStatusPill label="pending review" />
                </View>
                <Text style={styles.verificationRequestText}>{request.category} · {request.market_area}</Text>
                <Text style={styles.verificationRequestText}>Pickup: {request.pickup_details}</Text>
                {request.description ? <Text style={styles.verificationRequestText}>{request.description}</Text> : null}
                <View style={styles.verificationDocumentRow}>
                  {request.storefront_photo_url ? <Image accessibilityLabel="Storefront or stall photo" source={{ uri: request.storefront_photo_url }} style={styles.verificationDocumentImage} /> : null}
                  {request.seller_id_url ? <Image accessibilityLabel="Seller identity photo" source={{ uri: request.seller_id_url }} style={styles.verificationDocumentImage} /> : null}
                </View>
                {!request.storefront_photo_url || !request.seller_id_url ? <Text style={styles.adminMissingDocuments}>Required photos are missing. Ask the seller to submit a new request before approving.</Text> : null}
                <Text style={styles.verificationRequestOwner}>{request.owner_name || 'Store owner'}</Text>
                {request.owner_email ? (
                  <Pressable accessibilityRole="button" onPress={() => contactStoreOwner(request.owner_email)} style={styles.verificationContact}>
                    <Text style={styles.verificationContactText}>{request.owner_email}</Text>
                  </Pressable>
                ) : <Text style={styles.adminListSub}>No seller email is available.</Text>}
                <View style={styles.verificationActions}>
                  <Pressable accessibilityRole="button" disabled={isReviewingVerification === request.store_id || !request.storefront_photo_url || !request.seller_id_url} onPress={() => reviewStoreVerification(request.store_id, true)} style={styles.verificationApproveButton}>
                    <Text style={styles.verificationApproveText}>{isReviewingVerification === request.store_id ? 'Saving…' : 'Approve'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={isReviewingVerification === request.store_id} onPress={() => reviewStoreVerification(request.store_id, false)} style={styles.verificationRejectButton}>
                    <Text style={styles.verificationRejectText}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            ))}
            <Text style={styles.adminSubheading}>All stores</Text>
            {filteredStores.map((store) => (
              <View key={store.id} style={styles.adminListCard}>
                <View style={styles.adminListMain}>
                  <Text style={styles.adminListTitle}>{store.name}</Text>
                  <Text style={styles.adminListSub}>{store.category} · {store.market_area || 'Area not provided'}</Text>
                  <Text style={styles.adminListSub}>Owner: {store.owner_name} · {store.product_count} products</Text>
                </View>
                <AdminStatusPill label={store.verification_status} />
              </View>
            ))}
            {filteredStores.length === 0 && verificationRequests.length === 0 ? <Text style={styles.adminEmpty}>No stores match this search.</Text> : null}
          </>
        ) : null}

        {adminTab === 'products' ? (
          <>
            <View style={styles.adminSectionHeading}><Text style={styles.adminSectionTitle}>Product catalog</Text><Text style={styles.adminCount}>{filteredProducts.length} shown · latest 100</Text></View>
            <Text style={styles.adminHelper}>Hide inappropriate listings or restore products when they meet marketplace standards.</Text>
            {filteredProducts.map((product) => (
              <View key={product.id} style={styles.adminListCard}>
                <View style={styles.adminListMain}>
                  <Text style={styles.adminListTitle}>{product.name}</Text>
                  <Text style={styles.adminListSub}>{product.store_name} · {product.category}</Text>
                  <Text style={styles.adminListSub}>{formatCurrency(Number(product.price))} / {product.unit} · {product.stock_quantity} in stock</Text>
                </View>
                <View style={styles.adminListEnd}>
                  <AdminStatusPill label={product.is_available ? 'listed' : 'hidden'} />
                  <Pressable
                    accessibilityRole="button"
                    disabled={adminProductBusyId === product.id || (!product.is_available && Number(product.stock_quantity) <= 0)}
                    onPress={() => setAdminProductAvailability(product)}
                    style={styles.adminProductAction}
                  >
                    <Text style={styles.adminProductActionText}>{adminProductBusyId === product.id ? 'Saving…' : product.is_available ? 'Hide' : 'Restore'}</Text>
                  </Pressable>
                </View>
              </View>
            ))}
            {filteredProducts.length === 0 ? <Text style={styles.adminEmpty}>No products match this search.</Text> : null}
          </>
        ) : null}

        {adminTab === 'issues' ? (
          <>
            <View style={styles.adminSectionHeading}>
              <Text style={styles.adminSectionTitle}>Cancellation requests</Text>
              <Text style={styles.adminCount}>{adminCancellationRequests.filter((request) => request.status === 'pending').length} awaiting review</Text>
            </View>
            {adminCancellationRequests.filter((request) => request.status === 'pending').map((request) => (
              <View key={request.id} style={styles.adminListCard}>
                <View style={styles.adminIssueContent}>
                  <View style={styles.adminVerificationHeader}>
                    <Text style={styles.adminListTitle}>Order #{request.order_id.slice(0, 8).toUpperCase()}</Text>
                    <AdminStatusPill label={request.status} />
                  </View>
                  <Text style={styles.adminListSub}>Buyer {request.buyer_id.slice(0, 8)} · {new Date(request.created_at).toLocaleDateString()}</Text>
                  <Text style={styles.adminListSub}>{request.reason}</Text>
                  <Field
                    label="Admin note (optional)"
                    value={adminCancellationNotes[request.id] ?? ''}
                    onChangeText={(value) => setAdminCancellationNotes((current) => ({ ...current, [request.id]: value }))}
                    placeholder="Explain your decision"
                    multiline
                  />
                  <View style={styles.adminIssueActions}>
                    <SecondaryButton label="Decline" onPress={() => void reviewOrderCancellation(request, false)} />
                    <PrimaryButton label="Approve & cancel" onPress={() => void reviewOrderCancellation(request, true)} />
                  </View>
                </View>
              </View>
            ))}
            {adminCancellationRequests.every((request) => request.status !== 'pending') ? <Text style={styles.adminEmpty}>No cancellation requests need review.</Text> : null}
            <View style={styles.adminSectionHeading}>
              <Text style={styles.adminSectionTitle}>Manual refunds</Text>
              <Text style={styles.adminCount}>{adminRefundRequests.filter((refund) => ['pending_manual', 'processing'].includes(refund.status)).length} open</Text>
            </View>
            {adminRefundRequests.filter((refund) => ['pending_manual', 'processing'].includes(refund.status)).map((refund) => {
              const draft = adminRefundDrafts[refund.id] || {
                status: refund.status === 'pending_manual' ? 'processing' : refund.status,
                reference: refund.provider_reference || '',
                note: refund.admin_note || '',
              };
              return (
                <View key={refund.id} style={styles.adminListCard}>
                  <View style={styles.adminIssueContent}>
                    <View style={styles.adminVerificationHeader}>
                      <Text style={styles.adminListTitle}>Order #{refund.order_id.slice(0, 8).toUpperCase()}</Text>
                      <AdminStatusPill label={refund.status.replaceAll('_', ' ')} />
                    </View>
                    <Text style={styles.adminListSub}>Buyer {refund.buyer_id.slice(0, 8)} · {formatCurrency(Number(refund.amount))}</Text>
                    <Text style={styles.adminHelper}>Process the refund through the payment provider before recording it here.</Text>
                    <Field label="Transfer reference (required when refunded)" value={draft.reference} onChangeText={(value) => setAdminRefundDrafts((current) => ({ ...current, [refund.id]: { ...draft, reference: value } }))} placeholder="Provider or bank reference" />
                    <Field label="Note for buyer" value={draft.note} onChangeText={(value) => setAdminRefundDrafts((current) => ({ ...current, [refund.id]: { ...draft, note: value } }))} placeholder="Add a status update" multiline />
                    <View style={styles.adminIssueActions}>
                      {(['processing', 'refunded', 'rejected'] as const).map((status) => (
                        <Pressable
                          accessibilityRole="button"
                          key={status}
                          onPress={() => setAdminRefundDrafts((current) => ({ ...current, [refund.id]: { ...draft, status } }))}
                          style={[styles.issueTypeChoice, draft.status === status && styles.issueTypeChoiceSelected]}
                        >
                          <Text style={[styles.issueTypeChoiceText, draft.status === status && styles.issueTypeChoiceTextSelected]}>{status}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <PrimaryButton label="Save refund update" onPress={() => void updateOrderRefund(refund)} />
                  </View>
                </View>
              );
            })}
            {adminRefundRequests.every((refund) => !['pending_manual', 'processing'].includes(refund.status)) ? <Text style={styles.adminEmpty}>No manual refunds need an update.</Text> : null}
            <View style={styles.adminSectionHeading}>
              <Text style={styles.adminSectionTitle}>Buyer issue reports</Text>
              <Text style={styles.adminCount}>{filteredIssues.length} shown · latest 100</Text>
            </View>
            {filteredIssues.map((issue) => (
              <View key={issue.id} style={styles.adminListCard}>
                <View style={styles.adminIssueContent}>
                  <View style={styles.adminVerificationHeader}>
                    <Text style={styles.adminListTitle}>Order #{issue.order_id.slice(0, 8).toUpperCase()}</Text>
                    <AdminStatusPill label={issue.status.replaceAll('_', ' ')} />
                  </View>
                  <Text style={styles.adminListSub}>{issue.issue_type.replaceAll('_', ' ')} · Buyer {issue.buyer_id.slice(0, 8)}</Text>
                  <Text style={styles.adminListSub}>{issue.description}</Text>
                  <Field
                    label="Response for buyer (optional)"
                    value={adminIssueNotes[issue.id] ?? issue.admin_note}
                    onChangeText={(value) => setAdminIssueNotes((current) => ({ ...current, [issue.id]: value }))}
                    placeholder="Add an update for the buyer"
                    multiline
                  />
                  <View style={styles.adminIssueActions}>
                    {(['open', 'in_review', 'resolved'] as const).map((status) => (
                      <Pressable
                        accessibilityRole="button"
                        key={status}
                        onPress={() => void updateAdminIssue(issue, status)}
                        style={[styles.issueTypeChoice, issue.status === status && styles.issueTypeChoiceSelected]}
                      >
                        <Text style={[styles.issueTypeChoiceText, issue.status === status && styles.issueTypeChoiceTextSelected]}>
                          {status.replaceAll('_', ' ')}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>
            ))}
            {filteredIssues.length === 0 ? <Text style={styles.adminEmpty}>No issue reports match this search.</Text> : null}
          </>
        ) : null}

        {adminTab === 'people' && snapshot ? (
          <>
            <View style={styles.adminSectionHeading}><Text style={styles.adminSectionTitle}>Rider verification</Text><Text style={styles.adminCount}>{riderVerificationRequests.length} awaiting review</Text></View>
            <Text style={styles.adminHelper}>Check the plate against the rider’s licence and current roadworthiness document before approving.</Text>
            {riderVerificationRequests.filter((request) => `${request.rider_name} ${request.rider_email} ${request.plate_number}`.toLowerCase().includes(query)).map((request) => (
              <View key={request.verification_id} style={styles.verificationRequestCard}>
                <View style={styles.adminVerificationHeader}>
                  <Text style={styles.verificationStoreName}>{request.rider_name || 'Delivery partner'}</Text>
                  <AdminStatusPill label="pending review" />
                </View>
                <Text style={styles.verificationRequestText}>Vehicle plate: {request.plate_number}</Text>
                {request.rider_email ? (
                  <Pressable accessibilityRole="button" onPress={() => contactStoreOwner(request.rider_email)} style={styles.verificationContact}>
                    <Text style={styles.verificationContactText}>{request.rider_email}</Text>
                  </Pressable>
                ) : <Text style={styles.adminListSub}>No rider email is available.</Text>}
                <View style={styles.verificationDocumentGrid}>
                  {request.plate_photo_url ? <View style={styles.verificationDocumentCard}><Image accessibilityLabel="Vehicle number plate photo" source={{ uri: request.plate_photo_url }} style={styles.verificationDocumentImageLarge} /><Text style={styles.verificationDocumentLabel}>Number plate</Text></View> : null}
                  {request.roadworthiness_photo_url ? <View style={styles.verificationDocumentCard}><Image accessibilityLabel="Roadworthiness document" source={{ uri: request.roadworthiness_photo_url }} style={styles.verificationDocumentImageLarge} /><Text style={styles.verificationDocumentLabel}>Roadworthiness</Text></View> : null}
                  {request.driver_license_photo_url ? <View style={styles.verificationDocumentCard}><Image accessibilityLabel="Driver licence" source={{ uri: request.driver_license_photo_url }} style={styles.verificationDocumentImageLarge} /><Text style={styles.verificationDocumentLabel}>Driver licence</Text></View> : null}
                </View>
                {!request.plate_photo_url || !request.roadworthiness_photo_url || !request.driver_license_photo_url ? <Text style={styles.adminMissingDocuments}>Required photos are missing. Do not approve this request.</Text> : null}
                <View style={styles.verificationActions}>
                  <Pressable accessibilityRole="button" disabled={isReviewingVerification === request.verification_id || !request.plate_photo_url || !request.roadworthiness_photo_url || !request.driver_license_photo_url} onPress={() => reviewRiderVerification(request, true)} style={styles.verificationApproveButton}>
                    <Text style={styles.verificationApproveText}>{isReviewingVerification === request.verification_id ? 'Saving…' : 'Approve rider'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={isReviewingVerification === request.verification_id} onPress={() => reviewRiderVerification(request, false)} style={styles.verificationRejectButton}>
                    <Text style={styles.verificationRejectText}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            ))}
            {riderVerificationRequests.length === 0 ? <Text style={styles.adminEmpty}>No rider verification requests are waiting.</Text> : null}
            <View style={styles.adminSectionHeading}><Text style={styles.adminSectionTitle}>Delivery partners</Text><Text style={styles.adminCount}>{snapshot.delivery_partners.length} listed</Text></View>
            {snapshot.delivery_partners.map((rider) => (
              <View key={rider.id} style={styles.adminListCard}>
                <View style={styles.adminListMain}>
                  <Text style={styles.adminListTitle}>{rider.full_name}</Text>
                  <Text style={styles.adminListSub}>{rider.vehicle_type || 'Vehicle not provided'}</Text>
                  {rider.plate_number ? <Text style={styles.adminListSub}>Plate: {rider.plate_number}</Text> : null}
                </View>
                <View style={styles.adminListEnd}><AdminStatusPill label={rider.verification_status} /><AdminStatusPill label={rider.is_available ? 'available' : 'offline'} /></View>
              </View>
            ))}
            <View style={styles.adminSectionHeading}><Text style={styles.adminSectionTitle}>Accounts</Text><Text style={styles.adminCount}>{filteredUsers.length} shown · latest 100</Text></View>
            {filteredUsers.map((user) => (
              <View key={user.id} style={styles.adminListCard}>
                <View style={styles.adminListMain}>
                  <Text style={styles.adminListTitle}>{user.full_name || 'Unnamed account'}</Text>
                  <Text style={styles.adminListSub}>{user.area || 'Area not provided'} · joined {new Date(user.created_at).toLocaleDateString()}</Text>
                </View>
                <AdminStatusPill label={user.role} />
              </View>
            ))}
            {filteredUsers.length === 0 ? <Text style={styles.adminEmpty}>No accounts match this search.</Text> : null}
          </>
        ) : null}

        {isLoadingAdminSnapshot && snapshot ? <Text style={styles.adminLoading}>Refreshing marketplace data…</Text> : null}
        {dashboardNotice ? <Text style={styles.dashboardNotice}>{dashboardNotice}</Text> : null}
        </View>
      </Shell>
    );
  }

  if (screen === 'auth') {
    const roleLabel = role === 'buyer' ? 'Buyer' : role === 'seller' ? 'Seller' : role === 'delivery' ? 'Delivery partner' : 'Administrator';
    const roleIcon = role === 'buyer' ? 'basket-outline' : role === 'seller' ? 'storefront-outline' : role === 'delivery' ? 'bicycle-outline' : 'grid-outline';
    const roleDescription = role === 'buyer'
      ? 'Shop fresh finds from nearby sellers.'
      : role === 'seller'
        ? 'List products and manage your store orders.'
        : role === 'delivery'
          ? 'Deliver local orders on your schedule.'
          : 'Manage marketplace operations.';
    return (
      <Shell>
        <View style={styles.authWelcomeTopBar}>
          <LogoLockup green compact />
        </View>
        <View style={styles.authWelcomeHero}>
          <View style={styles.authWelcomeOrb} />
          <View style={styles.authWelcomeOrbSmall} />
          <Text style={styles.authWelcomeEyebrow}>YOUR LOCAL MARKETPLACE</Text>
          <View style={styles.authWelcomeIcon}><Ionicons color="#143A73" name={roleIcon} size={29} /></View>
          <Text style={styles.authWelcomeTitle}>{role === 'admin' ? 'Welcome back' : 'Welcome to getBuy'}</Text>
          <Text style={styles.authWelcomeRole}>{roleLabel} access</Text>
          <Text style={styles.authWelcomeDescription}>{roleDescription}</Text>
        </View>
        {role === 'admin' ? (
          <>
            <Text style={styles.authWelcomeAdminNote}>Administrator access is invitation-only. Sign in with the account provisioned for you.</Text>
            <Pressable accessibilityRole="button" onPress={() => setScreen('signin')} style={({ pressed }) => [styles.authWelcomePrimaryButton, pressed && styles.pressedButton]}>
              <Text style={styles.authWelcomePrimaryText}>Sign in to operations</Text>
              <Ionicons color="#D5F0FF" name="arrow-forward" size={22} style={styles.authWelcomeArrow} />
            </Pressable>
          </>
        ) : (
          <>
            <Pressable accessibilityRole="button" onPress={beginAccountCreation} style={({ pressed }) => [styles.authWelcomePrimaryButton, pressed && styles.pressedButton]}>
              <Text style={styles.authWelcomePrimaryText}>Create {role === 'buyer' ? 'buyer' : role === 'seller' ? 'seller' : 'delivery'} account</Text>
              <Ionicons color="#D5F0FF" name="arrow-forward" size={22} style={styles.authWelcomeArrow} />
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setScreen('signin')} style={({ pressed }) => [styles.authWelcomeSecondaryButton, pressed && styles.pressedButton]}>
              <Text style={styles.authWelcomeSecondaryText}>I already have an account</Text>
            </Pressable>
          </>
        )}
        {role !== 'admin' ? <Terms onOpen={() => openTerms('auth')} /> : null}
      </Shell>
    );
  }

  if (screen === 'create') {
    if (role === 'admin') {
      return (
        <FormShell title="" description="" onBack={goBack} hideHeader>
          <View style={styles.accountHeaderRow}>
            <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
            <View style={styles.accountBrand}><LogoLockup green compact /></View>
          </View>
          <Text style={styles.accountEyebrow}>ADMINISTRATOR · INVITATION ONLY</Text>
          <Text style={styles.accountTitle}>Admin access is by invitation</Text>
          <Text style={styles.accountDescription}>Use the email and password provided by your marketplace administrator to sign in.</Text>
          <PrimaryButton label="Sign in to operations" onPress={() => setScreen('signin')} />
        </FormShell>
      );
    }
    const hasValidSignupPhone = isValidNigerianMobileNumber(signupPhone);
    const signupPhoneExpectedLength = signupPhone.startsWith('234') ? 13 : signupPhone.startsWith('0') ? 11 : 10;
    const showSignupPhoneError = signupPhone.length >= signupPhoneExpectedLength && !hasValidSignupPhone;
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green compact /></View>
        </View>
        <Text style={styles.accountEyebrow}>{role === 'buyer' ? 'BUYER ACCOUNT · CHANGE ROLE' : role === 'seller' ? 'ACCOUNT · SELLER' : role === 'delivery' ? 'ACCOUNT · DELIVERY' : 'ACCOUNT · ADMIN'}</Text>
        <Text style={styles.accountTitle}>{signupStep === 1 ? 'Join your local market' : 'Create your password'}</Text>
        <Text style={styles.accountDescription}>{signupStep === 1 ? 'Contact details · 1 of 2' : 'Password · 2 of 2'}</Text>
        {signupStep === 1 ? (
          <>
            <Field label="First name (required)" value={firstName} onChangeText={setFirstName} placeholder="Your first name" autoCapitalize="words" />
            <Field label="Surname (required)" value={surname} onChangeText={setSurname} placeholder="Your surname" autoCapitalize="words" />
            <Field label="Email address (required)" value={email} onChangeText={setEmail} placeholder="maya@example.com" keyboardType="email-address" />
            <Field
              invalid={showSignupPhoneError}
              label="Nigerian phone (required)"
              value={signupPhone}
              onChangeText={(value) => setSignupPhone(value.replace(/\D/g, '').slice(0, 13))}
              placeholder="0803 123 4567"
              keyboardType="phone-pad"
            />
            <Text style={[styles.formHint, showSignupPhoneError && styles.fieldLabelError]}>
              {showSignupPhoneError ? 'Enter a valid Nigerian number.' : 'Nigerian numbers only · e.g. 0803 123 4567.'}
            </Text>
            <Text style={styles.accountTerms}>
              Read our{' '}
              <Text accessibilityRole="link" onPress={() => openTerms('create')} style={styles.termsLink}>Terms</Text>
              {' '}and{' '}
              <Text accessibilityRole="link" onPress={() => openPrivacyPolicy('create')} style={styles.termsLink}>Privacy Policy</Text>.
            </Text>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: hasAcceptedTerms }}
              disabled={isSubmittingAuth}
              onPress={() => setHasAcceptedTerms((accepted) => !accepted)}
              style={styles.termsAgreementRow}
            >
              <View style={[styles.rememberLoginCheckbox, hasAcceptedTerms && styles.rememberLoginCheckboxSelected]}>
                {hasAcceptedTerms ? <Ionicons color="#FFF" name="checkmark" size={14} /> : null}
              </View>
              <Text style={styles.termsAgreementLabel}>I agree to the Terms (required).</Text>
            </Pressable>
            <PrimaryButton
              label="Continue"
              disabled={isSubmittingAuth || !hasAcceptedTerms || !hasValidSignupPhone}
              onPress={continueSignupDetails}
            />
            <View style={styles.authDivider}><View style={styles.authDividerLine} /><Text style={styles.authDividerText}>or sign up with</Text><View style={styles.authDividerLine} /></View>
            <View style={styles.socialButtons}>
              {(['google', 'apple'] as const).map((provider) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Continue with ${provider}`}
                  disabled={isSubmittingAuth || !hasAcceptedTerms || !isValidNigerianMobileNumber(signupPhone)}
                  key={provider}
                  onPress={() => signInWithProvider(provider)}
                  style={[styles.socialButton, (isSubmittingAuth || !hasAcceptedTerms || !isValidNigerianMobileNumber(signupPhone)) && styles.disabledButton]}
                >
                  <Ionicons color="#143A73" name={({ google: 'logo-google', apple: 'logo-apple' } as const)[provider]} size={18} />
                  <Text style={styles.socialButtonLabel}>{provider === 'apple' ? 'Apple' : 'Google'}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <>
            <PasswordField
              label="Password (required)"
              value={password}
              onChangeText={setPassword}
              placeholder="At least 8 characters"
              secureTextEntry={!showPassword}
              autoComplete="new-password"
              onToggleVisibility={() => setShowPassword(!showPassword)}
            />
            <PasswordField
              label="Confirm password (required)"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Re-enter your password"
              secureTextEntry={!showConfirmPassword}
              autoComplete="new-password"
              onToggleVisibility={() => setShowConfirmPassword(!showConfirmPassword)}
            />
            {confirmPassword && password !== confirmPassword ? <Text style={styles.authError}>Passwords do not match.</Text> : null}
            <Text style={styles.formHint}>At least 8 characters.</Text>
            {role === 'seller' || role === 'delivery' ? <Text style={styles.formHint}>NIN is optional.</Text> : null}
            <PrimaryButton
              label={isSubmittingAuth ? 'Creating account...' : role === 'buyer' ? 'Create buyer account' : 'Create account'}
              loading={isSubmittingAuth}
              disabled={isSubmittingAuth || password.length < 8 || !confirmPassword || password !== confirmPassword}
              onPress={createAccount}
            />
            <Pressable accessibilityRole="button" onPress={() => { setAuthError(''); setSignupStep(1); }} style={styles.registeredLink}>
              <Text style={styles.registeredLinkText}>Edit contact details</Text>
            </Pressable>
          </>
        )}
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        <Pressable onPress={() => setScreen('signin')} style={styles.registeredLink}>
          <Text style={styles.registeredLinkText}>Already registered? Sign in</Text>
        </Pressable>
      </FormShell>
    );
  }

  if (screen === 'verifySignup') {
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green compact /></View>
        </View>
        <Text style={styles.accountTitle}>Verify your email</Text>
        <Text style={styles.accountDescription}>
          Enter the code we sent to {email.trim()} to verify your email and finish creating your account.
        </Text>
        <Text style={styles.fieldLabel}>6-digit email verification code (required)</Text>
        <OtpCodeInput
          accessibilityLabel="Email verification code"
          onChangeText={setSignupCode}
          value={signupCode}
        />
        <Text style={styles.formHint}>This code expires {EMAIL_OTP_EXPIRY_MINUTES} minutes after it was sent.</Text>
        <View style={styles.recoveryResendRow}>
          <Text style={styles.recoveryResendText}>Didn’t receive a code?</Text>
          <Pressable
            accessibilityRole="button"
            disabled={isSubmittingAuth || isSendingSignupCode}
            onPress={() => void resendSignupCode()}
          >
            <View style={styles.resendAction}>
              {isSendingSignupCode ? <ActivityIndicator color="#143A73" size="small" /> : null}
              <Text style={styles.recoveryResendLink}>{isSendingSignupCode ? 'Sending…' : 'Resend code'}</Text>
            </View>
          </Pressable>
        </View>
        {signupNotice ? <CodeSentNotice message={signupNotice} /> : null}
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        <PrimaryButton
          label={isSubmittingAuth ? 'Verifying…' : 'Verify email'}
          loading={isSubmittingAuth}
          disabled={isSubmittingAuth || !isValidEmailOtp(signupCode)}
          onPress={() => void verifySignupCode()}
        />
      </FormShell>
    );
  }

  if (screen === 'emailVerified') {
    return (
      <Shell>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap} />
          <View style={styles.accountBrand}><LogoLockup green compact /></View>
        </View>
        <View style={styles.centerContent}>
          <View style={styles.successMark}><Ionicons color="#16804A" name="checkmark" size={42} /></View>
          <Text style={styles.pageTitle}>Email verified successfully</Text>
          <Text style={styles.pageDescription}>Your GetBuy account is ready. Continue to finish setting it up.</Text>
          {authError ? <Text style={styles.authError}>{authError}</Text> : null}
          <PrimaryButton
            label={isSubmittingAuth ? 'Continuing…' : 'Continue'}
            loading={isSubmittingAuth}
            disabled={isSubmittingAuth}
            onPress={() => void continueAfterEmailVerified()}
          />
        </View>
      </Shell>
    );
  }

  if (screen === 'forgotPassword') {
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green /></View>
        </View>
        <Text style={styles.accountTitle}>Forgot password</Text>
        <Text style={styles.accountDescription}>Please enter your registered email address to receive a verification code.</Text>
        <Field
          label="Email address"
          value={email}
          onChangeText={setEmail}
          placeholder="maya@example.com"
          keyboardType="email-address"
        />
        {recoveryError ? <Text style={styles.authError}>{recoveryError}</Text> : null}
        <PrimaryButton
          label={isSendingRecoveryCode ? 'Sending code…' : 'Continue'}
          loading={isSendingRecoveryCode}
          disabled={isSendingRecoveryCode || !email.trim()}
          onPress={() => void resetPassword()}
        />
      </FormShell>
    );
  }

  if (screen === 'verifyRecovery') {
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green /></View>
        </View>
        <Text style={styles.accountTitle}>Verification</Text>
        <Text style={styles.accountDescription}>
          We’ve sent a verification code to {email.trim()}. Enter the code below to continue.
        </Text>
        <Text style={styles.fieldLabel}>6-digit verification code (required)</Text>
        <OtpCodeInput
          accessibilityLabel="Password reset verification code"
          onChangeText={setRecoveryCode}
          value={recoveryCode}
        />
        <Text style={styles.formHint}>This code expires {EMAIL_OTP_EXPIRY_MINUTES} minutes after it was sent.</Text>
        <View style={styles.recoveryResendRow}>
          <Text style={styles.recoveryResendText}>Didn’t receive a code?</Text>
          <Pressable
            accessibilityRole="button"
            disabled={isSubmittingRecovery || isSendingRecoveryCode}
            onPress={() => void resetPassword()}
          >
            <View style={styles.resendAction}>
              {isSendingRecoveryCode ? <ActivityIndicator color="#143A73" size="small" /> : null}
              <Text style={styles.recoveryResendLink}>{isSendingRecoveryCode ? 'Sending…' : 'Resend code'}</Text>
            </View>
          </Pressable>
        </View>
        {recoveryNotice ? <CodeSentNotice message={recoveryNotice} /> : null}
        {recoveryError ? <Text style={styles.authError}>{recoveryError}</Text> : null}
        <PrimaryButton
          label={isSubmittingRecovery ? 'Verifying…' : 'Continue'}
          loading={isSubmittingRecovery}
          disabled={isSubmittingRecovery || !isValidEmailOtp(recoveryCode)}
          onPress={() => void verifyRecoveryCode()}
        />
      </FormShell>
    );
  }

  if (screen === 'newPassword') {
    const passwordsMatch = !confirmNewPassword || newPassword === confirmNewPassword;
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green /></View>
        </View>
        <Text style={styles.accountTitle}>Create New Password</Text>
        <Text style={styles.accountDescription}>Enter your new password below.</Text>
        {recoveryNotice ? (
          <View style={styles.recoverySuccessCard}>
            <Ionicons color="#FFF" name="checkmark-circle" size={25} />
            <Text style={styles.recoverySuccessText}>{recoveryNotice}</Text>
          </View>
        ) : (
          <>
            <Text style={styles.fieldLabel}>New Password</Text>
            <View style={styles.recoveryPasswordInputWrap}>
              <TextInput
                accessibilityLabel="New password"
                autoCapitalize="none"
                autoComplete="new-password"
                onChangeText={setNewPassword}
                placeholder="Enter at least 8 characters"
                placeholderTextColor="#8B9DB2"
                secureTextEntry={!showNewPassword}
                style={styles.recoveryPasswordInput}
                textContentType="newPassword"
                value={newPassword}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={showNewPassword ? 'Hide password' : 'Show password'} onPress={() => setShowNewPassword((value) => !value)} style={styles.recoveryPasswordToggle}>
                <Ionicons color="#143A73" name={showNewPassword ? 'eye-off-outline' : 'eye-outline'} size={22} />
              </Pressable>
            </View>
            <Text style={styles.recoveryPasswordHint}>Use at least 8 characters.</Text>
            <Text style={styles.fieldLabel}>Confirm Password</Text>
            <View style={[styles.recoveryPasswordInputWrap, !passwordsMatch && styles.recoveryPasswordInputError]}>
              <TextInput
                accessibilityLabel="Confirm new password"
                autoCapitalize="none"
                autoComplete="new-password"
                onChangeText={setConfirmNewPassword}
                placeholder="Re-enter your new password"
                placeholderTextColor="#8B9DB2"
                secureTextEntry={!showConfirmNewPassword}
                style={styles.recoveryPasswordInput}
                textContentType="newPassword"
                value={confirmNewPassword}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={showConfirmNewPassword ? 'Hide password' : 'Show password'} onPress={() => setShowConfirmNewPassword((value) => !value)} style={styles.recoveryPasswordToggle}>
                <Ionicons color="#143A73" name={showConfirmNewPassword ? 'eye-off-outline' : 'eye-outline'} size={22} />
              </Pressable>
            </View>
            {!passwordsMatch ? <Text style={styles.authError}>Passwords do not match.</Text> : null}
          </>
        )}
        {recoveryError ? <Text style={styles.authError}>{recoveryError}</Text> : null}
        {recoveryNotice ? (
          <PrimaryButton
            label={isSubmittingRecovery ? 'Finishing…' : 'Back to sign in'}
            disabled={isSubmittingRecovery}
            onPress={() => void finishPasswordRecovery()}
          />
        ) : (
          <PrimaryButton
            label={isSubmittingRecovery ? 'Updating password…' : 'Continue'}
            disabled={isSubmittingRecovery || !newPassword || !confirmNewPassword || !passwordsMatch}
            onPress={() => void updateRecoveredPassword()}
          />
        )}
      </FormShell>
    );
  }

  if (screen === 'ninVerification') {
    const accountType = role === 'delivery' ? 'rider' : 'seller';
    return (
      <FormShell title="" description="" onBack={() => setScreen('profile')} hideHeader>
        <View style={styles.accountHeaderRow}>
          <BackButton onPress={() => setScreen('profile')} />
          <View style={styles.accountBrand}><LogoLockup green /></View>
          <Pressable accessibilityRole="button" disabled={isSubmittingNin} onPress={() => void handleSignOut()}>
            <Text style={styles.registeredLinkText}>Sign out</Text>
          </Pressable>
        </View>
        <Text style={styles.accountEyebrow}>{accountType.toUpperCase()} ACCOUNT · IDENTITY CHECK</Text>
        <Text style={styles.accountTitle}>Optional NIN verification</Text>
        <Text style={styles.accountDescription}>
          You can use your {accountType} account without verifying your NIN. If you choose to verify, use the legal name on your GetBuy profile.
        </Text>
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>11-digit NIN</Text>
          <TextInput
            accessibilityLabel="11-digit NIN"
            keyboardType="number-pad"
            maxLength={11}
            onChangeText={(value) => setNinNumber(value.replace(/\D/g, '').slice(0, 11))}
            placeholder="Enter your NIN"
            placeholderTextColor="#8B9DB2"
            style={styles.input}
            value={ninNumber}
          />
        </View>
        <Text style={styles.formHint}>
          If you choose to verify, GetBuy sends your NIN to Dojah and compares the returned name with your profile. GetBuy does not store your NIN or the identity record returned by Dojah.
        </Text>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: ninConsent }}
          disabled={isSubmittingNin}
          onPress={() => setNinConsent((accepted) => !accepted)}
          style={styles.termsAgreementRow}
        >
          <View style={[styles.rememberLoginCheckbox, ninConsent && styles.rememberLoginCheckboxSelected]}>
            {ninConsent ? <Ionicons color="#FFF" name="checkmark" size={14} /> : null}
          </View>
          <Text style={styles.termsAgreementLabel}>I consent to GetBuy sending my NIN to Dojah for identity verification.</Text>
        </Pressable>
        <Text style={styles.formHint}>
          Read the{' '}
          <Text accessibilityRole="link" onPress={() => openPrivacyPolicy('ninVerification')} style={styles.termsLink}>Privacy Policy</Text>
          {' '}for details about NIN processing.
        </Text>
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        <PrimaryButton
          label={isSubmittingNin || isSubmittingAuth ? 'Verifying NIN…' : 'Verify NIN'}
          disabled={isSubmittingNin || isSubmittingAuth || ninNumber.replace(/\D/g, '').length !== 11 || !ninConsent}
          onPress={() => void submitNinVerification()}
        />
        <SecondaryButton
          label="Edit profile name"
          disabled={isSubmittingNin || isSubmittingAuth}
          onPress={openNinProfile}
        />
      </FormShell>
    );
  }

  if (screen === 'signin') {
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green compact /></View>
        </View>
        <Text style={styles.accountEyebrow}>WELCOME BACK</Text>
        <Text style={styles.accountTitle}>{role === 'admin' ? 'Welcome back' : 'Back to fresh.'}</Text>
        <Text style={styles.accountDescription}>{role === 'admin' ? 'Sign in with the administrator account provisioned for you.' : 'Sign in to pick up where you left off.'}</Text>
        {role === 'seller' || role === 'delivery'
          ? <Text style={styles.formHint}>NIN verification is optional. You can verify later from your Profile.</Text>
          : null}
        <Field
          label="Email address (required)"
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            setIsEmailInvalid(false);
            setAuthError('');
          }}
          placeholder="maya@example.com"
          keyboardType="email-address"
          invalid={isEmailInvalid}
        />
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: rememberLogin }}
          onPress={toggleRememberLogin}
          style={styles.rememberLoginRow}
        >
          <View style={[styles.rememberLoginCheckbox, rememberLogin && styles.rememberLoginCheckboxSelected]}>
            {rememberLogin ? <Ionicons color="#FFF" name="checkmark" size={14} /> : null}
          </View>
          <Text style={styles.rememberLoginLabel}>Remember my email on this device</Text>
        </Pressable>
        <PasswordField
          label="Password (required)"
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            setAuthError('');
          }}
          placeholder="••••••••••"
          secureTextEntry={!showPassword}
          autoComplete="current-password"
          onToggleVisibility={() => setShowPassword(!showPassword)}
        />
        <Pressable onPress={() => { setRecoveryError(''); setRecoveryNotice(''); setScreen('forgotPassword'); }} hitSlop={8}>
          <Text style={styles.forgotPassword}>Forgot password?</Text>
        </Pressable>
        <PrimaryButton
          label={isSubmittingAuth ? 'Signing in...' : 'Sign in'}
          loading={isSubmittingAuth}
          disabled={isSubmittingAuth || !email.trim() || !password}
          onPress={signIn}
        />
        {biometricEnabled && Platform.OS !== 'web' ? (
          <SecondaryButton
            label={isBiometricBusy ? 'Checking device unlock…' : 'Unlock with Face ID or phone passcode'}
            disabled={isBiometricBusy}
            onPress={unlockWithBiometrics}
          />
        ) : null}
        {role !== 'admin' ? (
          <>
            <View style={styles.authDivider}><View style={styles.authDividerLine} /><Text style={styles.authDividerText}>or continue with</Text><View style={styles.authDividerLine} /></View>
            <View style={styles.socialButtons}>
              {(['google', 'apple'] as const).map((provider) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Continue with ${provider}`}
                  disabled={isSubmittingAuth}
                  key={provider}
                  onPress={() => signInWithProvider(provider)}
                  style={[styles.socialButton, isSubmittingAuth && styles.disabledButton]}
                >
                  <Ionicons color="#143A73" name={({ google: 'logo-google', apple: 'logo-apple' } as const)[provider]} size={18} />
                  <Text style={styles.socialButtonLabel}>{provider === 'apple' ? 'Apple' : 'Google'}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        {role !== 'admin' ? (
          <>
            <Pressable onPress={() => role ? beginAccountCreation() : setScreen('roleChoice')} style={styles.registeredLink}><Text style={styles.registeredLinkText}>New here? Create an account</Text></Pressable>
          </>
        ) : null}
      </FormShell>
    );
  }

  if (screen === 'location') {
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.accountHeaderRow}>
          <View style={styles.backButtonWrap}><BackButton onPress={goBack} /></View>
          <View style={styles.accountBrand}><LogoLockup green /></View>
        </View>
        <Text style={styles.accountEyebrow}>BUYER · LOCATION</Text>
        <Text style={styles.accountTitle}>Where’s local for you?</Text>
        <Text style={styles.accountDescription}>Choose your neighbourhood so the marketplace can show nearby shops and products. Pick a Google Maps address suggestion to save an exact delivery pin.</Text>
        <Pressable disabled={isGettingCurrentLocation} onPress={useCurrentLocation} style={[styles.currentLocationButton, isGettingCurrentLocation && styles.disabledButton]}>
          <Ionicons color="#143A73" name="navigate-outline" size={21} style={styles.currentLocationIcon} />
          <Text style={styles.currentLocationButtonText}>{isGettingCurrentLocation ? 'Finding your area…' : 'Use my current area'}</Text>
        </Pressable>
        <Text style={styles.locationHintText}>We’ll use your location to identify your area, not display coordinates. You can edit the address or enter it manually below.</Text>
        <Field label="Address / location details (required)" value={location} onChangeText={updateAddressText} placeholder="Enter your delivery address" />
        {isLoadingAddressSuggestions ? <Text style={styles.addressSuggestionHint}>Searching addresses…</Text> : null}
        {isResolvingAddressSuggestion ? <Text style={styles.addressSuggestionHint}>Confirming selected address…</Text> : null}
        {addressSuggestionError ? <Text style={styles.authError}>{addressSuggestionError}</Text> : null}
        {addressSuggestions.length > 0 ? (
          <View style={styles.addressSuggestionList}>
            {addressSuggestions.map((suggestion) => (
              <Pressable
                accessibilityRole="button"
                disabled={isResolvingAddressSuggestion}
                key={suggestion.placeId}
                onPress={() => void selectAddressSuggestion(suggestion)}
                style={styles.addressSuggestionOption}
              >
                <Ionicons color="#143A73" name="location-outline" size={18} />
                <View style={styles.addressSuggestionCopy}>
                  <Text style={styles.addressSuggestionTitle}>{suggestion.primaryText}</Text>
                  {suggestion.area ? <Text style={styles.addressSuggestionArea}>{suggestion.area}</Text> : null}
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}
        {selectedAddressCoordinates ? <Text style={styles.addressSuggestionHint}>Exact map location selected.</Text> : null}
        {!selectedAddressCoordinates && location.trim().length > 0
          ? <Text style={styles.addressSuggestionHint}>Choose a Google Maps suggestion to pin the exact drop-off point.</Text>
          : null}
        <Field label="Area / neighbourhood (optional)" value={area} onChangeText={setArea} placeholder="Your neighbourhood" />
        <Field label="Helpful directions (optional)" value={directions} onChangeText={setDirections} placeholder="Landmarks or delivery instructions" />
        <View style={styles.infoCard}><Text style={styles.infoCardTitle}>Prefer to collect?</Text><Text style={styles.infoCardText}>Collection is agreed with the seller. Adding your location does not commit you to delivery.</Text></View>
        <PrimaryButton label={isSavingLocation ? 'Saving location...' : 'Save location & continue'} disabled={isSavingLocation || !location.trim()} onPress={saveBuyerLocation} />
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
      </FormShell>
    );
  }

  if (screen === 'sellerSetup') {
    return (
      <Shell>
        <BackButton onPress={goBack} />
        <View style={styles.localvegRowHeader}>
          <LogoLockup green />
        </View>
        <Text style={styles.sectionEyebrow}>SELLER · STORE DETAILS</Text>
        <Text style={styles.storeSetupTitle}>{`Meet your local\ncustomers`}</Text>
        <Text style={styles.storeSetupSubtitle}>Give buyers the details they need to recognise your stall or store.</Text>

        <Field label="Store / vendor name" value={storeName} onChangeText={setStoreName} placeholder="Your store name" />
        <Field label="Seller type" value={storeCategory} onChangeText={setStoreCategory} placeholder="Market vendor" />
        <Text style={styles.helperText}>Local farmer, grocery trader or vendor</Text>
        <Field label="Market / trading area" value={storeArea} onChangeText={setStoreArea} placeholder="Your local market" />
        <Text style={styles.helperText}>Include your neighbourhood and city, for example “Kubwa, Abuja”, so nearby buyers can find your shop.</Text>
        <Field label="Stall / pickup location" value={pickupDetails} onChangeText={setPickupDetails} placeholder="Stall number or pickup instructions" />
        <Field label="About your store (optional)" value={storeDescription} onChangeText={setStoreDescription} placeholder="Describe your store and produce" multiline />
        <Text style={styles.noticeText}>These details appear with your products. Collection arrangements are agreed with each buyer.</Text>
        <PrimaryButton label={isSavingStore ? 'Saving store...' : 'Save store & add first product'} disabled={isSavingStore || !storeName.trim() || !storeCategory.trim()} onPress={openSellerStore} />
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
      </Shell>
    );
  }

  if (screen === 'complete') {
    if (role === 'buyer') {
      return (
        <Shell>
          <View style={styles.localvegRowHeader}>
            <LogoLockup green />
          </View>
          <View style={styles.completeBadgeWrap}>
            <View style={styles.completeBadge}><Ionicons color="#1D4E89" name="checkmark-circle" size={45} /></View>
          </View>
          <View style={styles.eyebrowPill}><Text style={styles.eyebrowPillText}>BUYER • ALL SET</Text></View>
          <Text style={styles.completeHeadline}>{`You’re part of the\nneighbourhood.`}</Text>
          <Text style={styles.completeSubtitle}>{`Welcome, ${name || 'neighbour'}. Your buyer account is ready. Let’s see what’s fresh near you.`}</Text>
          <View style={styles.locationSummary}>
            <Ionicons color="#1D4E89" name="location" size={23} style={styles.locationSummaryIcon} />
            <View style={styles.locationSummaryTextWrap}>
              <Text style={styles.locationSummaryValue}>{location || 'No location added'}</Text>
              <Text style={styles.locationSummarySub}>{area || 'Your neighbourhood'} • You can update this from your profile.</Text>
            </View>
          </View>
          <Pressable onPress={() => setScreen('dashboard')} style={styles.primaryDarkButtonLarge}>
            <Text style={styles.primaryDarkButtonText}>Explore the marketplace</Text>
          </Pressable>
          <Text style={styles.inlineGuide}>Browse first. Choose delivery or seller-agreed collection when you order.</Text>
          <View style={styles.progressIndicator} />
        </Shell>
      );
    }

    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.centerContent}>
          <View style={styles.successMark}><Ionicons color="#143A73" name="checkmark-circle" size={48} /></View>
          <Text style={styles.pageTitle}>{role === 'seller' ? 'Your store is open' : 'You’re all set'}</Text>
          <Text style={styles.pageDescription}>
            {role === 'seller'
              ? 'Add your first product listing so buyers can discover your store.'
              : 'Your GetBuy account is ready to use.'}
          </Text>
          <PrimaryButton
            label={role === 'seller' ? 'Go to seller dashboard' : 'Continue'}
            onPress={() => setScreen(role === 'seller' ? 'sellerDashboard' : role === 'delivery' ? 'deliveryDashboard' : role === 'admin' ? 'adminSetup' : 'dashboard')}
          />
        </View>
      </FormShell>
    );
  }

  if (screen === 'deliverySetup') {
    const profilePhotoUrl = profilePhotoPath
      ? `${supabase.storage.from('profile-photos').getPublicUrl(profilePhotoPath).data.publicUrl}?v=${profilePhotoVersion}`
      : null;
    return (
      <FormShell title="" description="" onBack={goBack} hideHeader>
        <View style={styles.profileTopBar}>
          <BackButton onPress={goBack} />
          <LogoLockup compact />
        </View>
        <Text style={styles.accountEyebrow}>DELIVERY PARTNER · PROFILE</Text>
        <Text style={styles.accountTitle}>Connect the last mile</Text>
        <Text style={styles.accountDescription}>Set up the practical details for collecting and delivering local orders.</Text>
        <View style={styles.infoCard}>
          <Ionicons color="#143A73" name="bicycle-outline" size={25} />
          <Text style={styles.infoCardTitle}>A clear assignment, every time</Text>
          <Text style={styles.infoCardText}>See the seller’s pickup details, buyer’s destination and order contents. Mark collection before moving on to delivery.</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Upload your profile picture"
          disabled={isUploadingProfilePhoto}
          onPress={() => void chooseProfilePhoto()}
          style={[styles.imagePicker, { marginTop: 18 }]}
        >
          {profilePhotoUrl ? (
            <Image accessibilityLabel="Delivery partner profile picture" source={{ uri: profilePhotoUrl }} style={styles.imagePreview} />
          ) : (
            <>
              <Ionicons color="#143A73" name="camera-outline" size={40} />
              <Text style={styles.imagePickerText}>{isUploadingProfilePhoto ? 'Uploading your photo…' : 'Upload your photo'}</Text>
              <Text style={styles.imagePickerHint}>Add a clear profile picture</Text>
            </>
          )}
        </Pressable>
        {profilePhotoUrl ? (
          <Pressable disabled={isUploadingProfilePhoto} onPress={() => void chooseProfilePhoto()} style={styles.profilePhotoAction}>
            <Text style={styles.profilePhotoActionText}>{isUploadingProfilePhoto ? 'Uploading picture…' : 'Change profile picture'}</Text>
          </Pressable>
        ) : null}
        <Field label="Display name" value={name} onChangeText={setName} placeholder="Your display name" />
        <Field label="Nigerian mobile number (required)" value={signupPhone} onChangeText={setSignupPhone} placeholder="0803 123 4567" keyboardType="phone-pad" />
        <Field label="Service area" value={serviceArea} onChangeText={setServiceArea} placeholder="Your neighbourhood or delivery zone" />
        <Pressable disabled={isGettingCurrentLocation} onPress={useCurrentLocation} style={[styles.currentLocationButton, isGettingCurrentLocation && styles.disabledButton]}>
          <Ionicons color="#143A73" name="navigate-outline" size={21} style={styles.currentLocationIcon} />
          <Text style={styles.currentLocationButtonText}>{isGettingCurrentLocation ? 'Finding your area…' : 'Use my current area'}</Text>
        </Pressable>
        <Text style={styles.locationHintText}>Enter every pickup area you can cover, separated by commas or semicolons (for example: Kubwa, Gwarinpa). Orders with pickups in all listed areas can be assigned to you.</Text>
        <Field label="Address / current location" value={location} onChangeText={setLocation} placeholder="Street or nearby landmark (optional)" />
        <Text style={styles.fieldLabel}>Select ride</Text>
        <View style={styles.choiceRow}>
          {['Bicycle', 'Motorcycle', 'Car', 'Van'].map((ride) => (
            <Pressable key={ride} onPress={() => setVehicle(ride)} style={[styles.choicePill, vehicle === ride && styles.choicePillSelected]}>
              <Text style={[styles.choicePillText, vehicle === ride && styles.choicePillTextSelected]}>{ride}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.formHint}>Vehicle plate and document verification are completed from Rider verification after saving your profile.</Text>
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        <PrimaryButton label="Save profile & continue" disabled={!name.trim() || !isValidNigerianMobileNumber(signupPhone) || !serviceArea.trim() || !vehicle.trim()} onPress={saveDeliveryProfile} />
      </FormShell>
    );
  }

  if (screen === 'bulkProducts') {
    return (
      <FormShell title="" description="" onBack={() => setScreen('addProduct')} hideHeader>
        <View style={styles.sellerListingTopBar}>
          <BackButton onPress={() => setScreen('addProduct')} />
          <LogoLockup compact />
        </View>
        <Text style={styles.sellerListingEyebrow}>SELLER · BULK LISTINGS</Text>
        <Text style={styles.sellerListingTitle}>Add several products</Text>
        <Text style={styles.sellerListingDescription}>Choose or take one photo per product, then enter its details and choose the category yourself. Up to 10 products per batch.</Text>
        <View style={styles.bulkPhotoActions}>
          <Pressable accessibilityRole="button" disabled={isSavingBulkProducts} onPress={() => void chooseBulkProductImages()} style={styles.bulkPhotoAction}>
            <Ionicons color="#143A73" name="images-outline" size={23} />
            <Text style={styles.bulkPhotoActionText}>Choose photos</Text>
            <Text style={styles.bulkPhotoActionHint}>Select several at once</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={isSavingBulkProducts} onPress={() => void takeBulkProductPhoto()} style={styles.bulkPhotoAction}>
            <Ionicons color="#143A73" name="camera-outline" size={23} />
            <Text style={styles.bulkPhotoActionText}>Take a photo</Text>
            <Text style={styles.bulkPhotoActionHint}>Add one product photo</Text>
          </Pressable>
        </View>
        {bulkProductDrafts.map((draft, index) => (
          <View key={draft.id} style={styles.bulkProductCard}>
            <View style={styles.bulkProductHeading}>
              <Image accessibilityLabel={`Product ${index + 1} photo`} source={{ uri: draft.imageUri }} style={styles.bulkProductImage} />
              <View style={styles.bulkProductHeadingCopy}>
                <Text style={styles.bulkProductTitle}>Product {index + 1}</Text>
                <Text style={styles.bulkProductHint}>Review the photo, then fill in its details.</Text>
              </View>
              <Pressable
                accessibilityLabel={`Remove product ${index + 1}`}
                accessibilityRole="button"
                disabled={isSavingBulkProducts}
                onPress={() => setBulkProductDrafts((current) => current.filter((item) => item.id !== draft.id))}
                style={styles.bulkRemoveButton}
              >
                <Ionicons color="#A43F3F" name="trash-outline" size={20} />
              </Pressable>
            </View>
            <Field label="Product name" value={draft.name} onChangeText={(name) => setBulkProductDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, name } : item))} placeholder="e.g. Yam, apples, tomatoes" />
            <CategoryDropdown
              value={draft.category}
              onChange={(category) => setBulkProductDrafts((current) => current.map((product) => product.id === draft.id ? { ...product, category } : product))}
            />
            <View style={styles.sellerProductFormRow}>
              <View style={styles.sellerProductFormColumn}>
                <Field label="Price (₦)" value={draft.price} onChangeText={(price) => setBulkProductDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, price: price.replace(/[^0-9.]/g, '') } : item))} placeholder="e.g. 4500" keyboardType="decimal-pad" />
              </View>
              <View style={styles.sellerProductFormColumn}>
                <Field label="Stock" value={draft.quantity} onChangeText={(quantity) => setBulkProductDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, quantity: quantity.replace(/[^0-9]/g, '') } : item))} placeholder="e.g. 12" keyboardType="numeric" />
              </View>
            </View>
            <Text style={styles.fieldLabel}>Price is per</Text>
            <View style={styles.sellerUnitChoices}>
              {PRODUCT_UNITS.map((unit) => (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: draft.unit === unit }}
                  key={unit}
                  onPress={() => setBulkProductDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, unit } : item))}
                  style={[styles.sellerUnitChoice, draft.unit === unit && styles.sellerUnitChoiceSelected]}
                >
                  <Ionicons color={draft.unit === unit ? '#286446' : '#769082'} name={draft.unit === unit ? 'checkmark-circle' : 'ellipse-outline'} size={21} />
                  <Text style={styles.sellerUnitChoiceText}>{unit}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
        {!bulkProductDrafts.length ? (
          <View style={styles.bulkEmptyState}>
            <Ionicons color="#143A73" name="leaf-outline" size={36} />
            <Text style={styles.bulkEmptyTitle}>Your products will appear here</Text>
            <Text style={styles.bulkEmptyText}>Choose multiple gallery photos or take pictures one at a time.</Text>
          </View>
        ) : null}
        {bulkProductError ? <Text style={styles.authError}>{bulkProductError}</Text> : null}
        <Text style={styles.sellerCurrencyNote}>Each product publishes separately. If one fails, its details stay here so you can retry it. Prices are in Nigerian naira (₦).</Text>
        <PrimaryButton
          label={isSavingBulkProducts ? 'Publishing products…' : `Publish ${bulkProductDrafts.length} product${bulkProductDrafts.length === 1 ? '' : 's'}`}
          disabled={isSavingBulkProducts || !bulkProductDrafts.length}
          onPress={() => void publishBulkProducts()}
        />
      </FormShell>
    );
  }

  if (screen === 'addProduct') {
    return (
      <FormShell title="" description="" onBack={() => { setEditingProductId(null); setScreen('sellerDashboard'); }} hideHeader>
        <View style={styles.sellerListingTopBar}>
          <BackButton onPress={() => { setEditingProductId(null); setScreen('sellerDashboard'); }} />
          <LogoLockup compact />
        </View>
        <Text style={styles.sellerListingEyebrow}>SELLER · {editingProductId ? 'EDIT LISTING' : 'FIRST LISTING'}</Text>
        <Text style={styles.sellerListingTitle}>{editingProductId ? 'Keep your listing fresh' : 'Add to your store'}</Text>
        <Text style={styles.sellerListingDescription}>List local produce, pantry goods, household essentials, or prepared meals. A clear photo and accurate stock help buyers order with confidence.</Text>
        {!editingProductId ? (
          <Pressable accessibilityRole="button" onPress={() => { setBulkProductError(''); setScreen('bulkProducts'); }} style={styles.bulkModeButton}>
            <Ionicons color="#143A73" name="albums-outline" size={20} />
            <Text style={styles.bulkModeButtonText}>Add multiple products with photos</Text>
          </Pressable>
        ) : null}

        <Text style={styles.fieldLabel}>Product photo</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={newProductImage ? 'Replace product photo' : 'Add product photo'} onPress={() => void chooseProductImage()} style={styles.sellerProductPhotoPicker}>
          {newProductImage ? (
            <Image source={{ uri: newProductImage }} style={styles.sellerProductPhoto} />
          ) : (
            <View style={styles.sellerProductPhotoPlaceholder}>
              <Ionicons color="#143A73" name="camera-outline" size={34} />
              <Text style={styles.imagePickerText}>Add a clear product photo</Text>
              <Text style={styles.imagePickerHint}>Choose from your photo library</Text>
            </View>
          )}
        </Pressable>
        {newProductImage ? (
          <Pressable accessibilityRole="button" onPress={() => void chooseProductImage()} style={styles.sellerReplacePhoto}>
            <Text style={styles.sellerReplacePhotoText}>Replace photo · JPG or PNG</Text>
          </Pressable>
        ) : <Text style={styles.formHint}>A product photo is optional, but helps buyers shop with confidence.</Text>}

        <Field label="Product name" value={newProductName} onChangeText={setNewProductName} placeholder="e.g. Vine tomatoes" />
        <View style={styles.sellerProductFormRow}>
          <View style={styles.sellerProductFormColumn}>
            <Field label="Price (₦)" value={newProductPrice} onChangeText={setNewProductPrice} placeholder="e.g. 4500" keyboardType="decimal-pad" />
          </View>
          <View style={styles.sellerProductFormColumn}>
            <Field label="Quantity available" value={newProductQuantity} onChangeText={(value) => setNewProductQuantity(value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 12 or 2.5" keyboardType="decimal-pad" />
          </View>
        </View>

        <Text style={styles.fieldLabel}>Unit</Text>
        <View style={styles.sellerUnitChoices}>
          {PRODUCT_UNITS.map((unit) => {
            const selected = newProductUnit === unit;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                key={unit}
                onPress={() => setNewProductUnit(unit)}
                style={[styles.sellerUnitChoice, selected && styles.sellerUnitChoiceSelected]}
              >
                <Ionicons color={selected ? '#286446' : '#769082'} name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={21} />
                <Text style={styles.sellerUnitChoiceText}>{unit}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.variantEditorHeader}>
          <View style={styles.productCopy}>
            <Text style={styles.productName}>Size and pack options</Text>
            <Text style={styles.productStore}>Each option has its own price and stock; buyers can also order by your base unit.</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={newProductVariants.length >= 20}
            onPress={() => setNewProductVariants((current) => current.length >= 20 ? current : [...current, {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: '',
              unit: 'pack',
              price: '',
              stock: '',
            }])}
            style={[styles.variantAddButton, newProductVariants.length >= 20 && styles.cartQuantityButtonDisabled]}
          >
            <Ionicons color="#143A73" name="add-circle-outline" size={20} />
            <Text style={styles.variantAddButtonText}>Add size</Text>
          </Pressable>
        </View>
        {newProductVariants.map((variant, index) => (
          <View key={variant.id} style={styles.variantEditorCard}>
            <View style={styles.variantEditorHeader}>
              <Text style={styles.productName}>Size option {index + 1}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove size option ${index + 1}`}
                onPress={() => setNewProductVariants((current) => current.filter((item) => item.id !== variant.id))}
              >
                <Ionicons color="#A43F3F" name="trash-outline" size={19} />
              </Pressable>
            </View>
            <Field label="Size or pack name" value={variant.name} onChangeText={(name) => setNewProductVariants((current) => current.map((item) => item.id === variant.id ? { ...item, name } : item))} placeholder="e.g. 500 g bag" />
            <View style={styles.sellerProductFormRow}>
              <View style={styles.sellerProductFormColumn}>
                <Field label="Price (₦)" value={variant.price} onChangeText={(price) => setNewProductVariants((current) => current.map((item) => item.id === variant.id ? { ...item, price: price.replace(/[^0-9.]/g, '') } : item))} placeholder="e.g. 2500" keyboardType="decimal-pad" />
              </View>
              <View style={styles.sellerProductFormColumn}>
                <Field label="Packs in stock" value={variant.stock} onChangeText={(stock) => setNewProductVariants((current) => current.map((item) => item.id === variant.id ? { ...item, stock: stock.replace(/[^0-9.]/g, '') } : item))} placeholder="e.g. 8" keyboardType="decimal-pad" />
              </View>
            </View>
          </View>
        ))}

        <CategoryDropdown value={newProductCategory} onChange={setNewProductCategory} />
        <Field label="Short description" value={newProductDescription} onChangeText={setNewProductDescription} placeholder="Tell buyers what makes it fresh" multiline />
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: newProductBlendingAvailable }}
          onPress={() => setNewProductBlendingAvailable((available) => !available)}
          style={styles.sellerAvailabilityRow}
        >
          <View style={styles.sellerAvailabilityCopy}>
            <Text style={styles.sellerAvailabilityTitle}>Offer blending</Text>
            <Text style={styles.sellerAvailabilityHint}>Let buyers request this product prepared/blended before delivery.</Text>
          </View>
          <View style={[styles.sellerAvailabilityPill, newProductBlendingAvailable && styles.sellerAvailabilityPillOn]}>
            <Text style={[styles.sellerAvailabilityPillText, newProductBlendingAvailable && styles.sellerAvailabilityPillTextOn]}>
              {newProductBlendingAvailable ? '✓ ON' : 'OFF'}
            </Text>
          </View>
        </Pressable>
        {newProductBlendingAvailable ? (
          <Field
            label="Blending fee per unit (₦)"
            value={newProductBlendingFee}
            onChangeText={(value) => setNewProductBlendingFee(value.replace(/[^0-9.]/g, ''))}
            placeholder="e.g. 500"
            keyboardType="decimal-pad"
          />
        ) : null}
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: newProductAvailable && Number(newProductQuantity) > 0 }}
          disabled={Number(newProductQuantity) <= 0}
          onPress={() => setNewProductAvailable((available) => !available)}
          style={styles.sellerAvailabilityRow}
        >
          <View style={styles.sellerAvailabilityCopy}>
            <Text style={styles.sellerAvailabilityTitle}>Available to order</Text>
            <Text style={styles.sellerAvailabilityHint}>{Number(newProductQuantity) > 0 ? 'Switch off when stock runs out.' : 'Add stock to make this listing available.'}</Text>
          </View>
          <View style={[styles.sellerAvailabilityPill, newProductAvailable && Number(newProductQuantity) > 0 && styles.sellerAvailabilityPillOn]}>
            <Text style={[styles.sellerAvailabilityPillText, newProductAvailable && Number(newProductQuantity) > 0 && styles.sellerAvailabilityPillTextOn]}>
              {newProductAvailable && Number(newProductQuantity) > 0 ? '✓ ON' : 'OFF'}
            </Text>
          </View>
        </Pressable>
        <Text style={styles.sellerCurrencyNote}>Prices are shown in Nigerian naira (₦).</Text>
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        <PrimaryButton
          label={isSavingProduct ? 'Publishing…' : editingProductId ? 'Save listing' : 'Publish product'}
          disabled={isSavingProduct || !newProductName.trim() || !newProductPrice.trim() || !newProductQuantity.trim()}
          onPress={() => void addProduct()}
        />
      </FormShell>
    );
  }

  if (screen === 'dashboard') {
    const marketProducts = remoteProducts.filter((product) => {
      const matchesLocation = matchesLocalMarket(product, area, location);
      const matchesSearch = `${product.name} ${product.store} ${product.description || ''}`.toLowerCase().includes(search.trim().toLowerCase());
      const matchesCategory = matchesMarketplaceCategory(product, category);
      const matchesVerification = !verifiedStoresOnly || product.storeVerified;
      return matchesLocation && matchesSearch && matchesCategory && matchesVerification;
    });
    const recentOrder = orders[0];

    return (
      <Shell
        toast={toast}
      >
        <View style={styles.marketBar}>
          <LogoLockup compact />
          <View style={styles.headerActions}>
            {!isGuestBrowsing ? <NotificationButton unreadCount={notifications.filter((item) => !item.read_at).length + marketplaceAlerts.filter((item) => !item.read_at).length} onPress={() => setScreen('notifications')} /> : null}
            <Pressable accessibilityRole="button" onPress={() => setScreen('cart')} style={styles.marketBasketWrap}>
              <Ionicons color="#143A73" name="cart-outline" size={25} />
              <View style={styles.marketBasketBadge}><Text style={styles.marketBasketBadgeText}>{getCartCount(cart)}</Text></View>
            </Pressable>
          </View>
        </View>

        <Pressable accessibilityRole="button" onPress={() => { setIsEditingProfile(true); setScreen('location'); }} style={styles.locationPanel}>
          <Ionicons color="#1D4E89" name="location" size={19} style={styles.locationPin} />
          <View style={styles.locationTextWrap}>
            <Text style={styles.locationLabel}>SHOPS NEAR YOU</Text>
            <Text style={styles.locationValue}>{location ? `${location}${area ? ` • ${area}` : ''}` : 'Add your delivery location'}</Text>
          </View>
          <Ionicons color="#7D91A8" name="chevron-down" size={18} />
        </Pressable>

        <View style={styles.searchPanel}>
          <Ionicons color="#143A73" name="search-outline" size={22} style={styles.searchIcon} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search products or stores"
            placeholderTextColor="#7E8C82"
            style={styles.searchInput}
          />
        </View>

        <View style={styles.marketHero}>
          <Text style={styles.marketHeroEyebrow}>{area ? `${area.toUpperCase()} MARKET` : 'LOCAL MARKET'}</Text>
          <Text style={styles.marketHeroTitle}>{`Fresh picks.\nRight around you.`}</Text>
          <Text style={styles.marketHeroText}>{area || location ? `Showing available products from shops in ${area || location}.` : 'Set your area to see shops and products close to you.'}</Text>
        </View>
        <View style={styles.marketFilterHeader}>
          <View style={styles.marketFilterHeadingCopy}>
            <Text style={styles.marketCategoryHeading}>Browse all categories</Text>
            <Text style={styles.marketFilterHint}>Explore produce, packaged goods, kitchen utensils, and restaurant menus.</Text>
          </View>
          {category !== 'All' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setCategory('All');
                setIsBuyerCategoryDropdownOpen(false);
                setExpandedBuyerCategoryGroup(null);
              }}
              style={styles.marketFilterClear}
            >
              <Text style={styles.marketFilterClearText}>Clear</Text>
            </Pressable>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isBuyerCategoryDropdownOpen }}
          onPress={() => setIsBuyerCategoryDropdownOpen((open) => {
            const nextOpen = !open;
            if (nextOpen) {
              const selectedGroup = MARKETPLACE_CATEGORY_GROUPS.find((group) => group.categories.some((item) => item === category));
              if (category === 'Packaged Goods' || PACKAGED_PRODUCT_CATEGORIES.some((item) => item === category)) {
                setExpandedBuyerCategoryGroup('Packaged Goods');
              } else {
                setExpandedBuyerCategoryGroup(selectedGroup?.label || null);
              }
            }
            return nextOpen;
          })}
          style={styles.marketCategoryDropdown}
        >
          <Text style={styles.marketCategoryDropdownValue}>{category}</Text>
          <Ionicons color="#143A73" name={isBuyerCategoryDropdownOpen ? 'chevron-up' : 'chevron-down'} size={20} />
        </Pressable>
        {isBuyerCategoryDropdownOpen ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            style={styles.marketCategoryDropdownOptions}
          >
            {MARKETPLACE_CATEGORY_GROUPS.map((group) => (
              <View key={group.label}>
                {group.label === 'Shop by type' ? (
                  <View>
                    <Text style={styles.marketCategoryDropdownGroupLabel}>{group.label}</Text>
                    {group.categories.map((item) => (
                      <Pressable
                        accessibilityRole="radio"
                        accessibilityState={{ selected: category === item }}
                        key={item}
                        onPress={() => {
                          setCategory(item);
                          setIsBuyerCategoryDropdownOpen(false);
                        }}
                        style={[styles.marketCategoryDropdownOption, category === item && styles.marketCategoryDropdownOptionSelected]}
                      >
                        <Text style={[styles.marketCategoryDropdownOptionText, category === item && styles.marketCategoryDropdownOptionTextSelected]}>{item}</Text>
                        {category === item ? <Ionicons color="#286446" name="checkmark" size={18} /> : null}
                      </Pressable>
                    ))}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: expandedBuyerCategoryGroup === 'Packaged Goods' }}
                      onPress={() => setExpandedBuyerCategoryGroup((expanded) => expanded === 'Packaged Goods' ? null : 'Packaged Goods')}
                      style={styles.marketCategoryDropdownOption}
                    >
                      <Text style={styles.marketCategoryDropdownOptionText}>Packaged Goods</Text>
                      <Ionicons color="#143A73" name={expandedBuyerCategoryGroup === 'Packaged Goods' ? 'chevron-up' : 'chevron-down'} size={18} />
                    </Pressable>
                    {expandedBuyerCategoryGroup === 'Packaged Goods' ? (
                      <View style={styles.marketCategoryDropdownNested}>
                        {['Packaged Goods', ...PACKAGED_PRODUCT_CATEGORIES].map((item) => {
                          const label = item === 'Packaged Goods' ? 'All packaged goods' : item;
                          return (
                            <Pressable
                              accessibilityRole="radio"
                              accessibilityState={{ selected: category === item }}
                              key={item}
                              onPress={() => {
                                setCategory(item);
                                setIsBuyerCategoryDropdownOpen(false);
                              }}
                              style={[styles.marketCategoryDropdownOption, styles.marketCategoryDropdownNestedOption, category === item && styles.marketCategoryDropdownOptionSelected]}
                            >
                              <Text style={[styles.marketCategoryDropdownOptionText, category === item && styles.marketCategoryDropdownOptionTextSelected]}>{label}</Text>
                              {category === item ? <Ionicons color="#286446" name="checkmark" size={18} /> : null}
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: expandedBuyerCategoryGroup === group.label }}
                      onPress={() => setExpandedBuyerCategoryGroup((expanded) => expanded === group.label ? null : group.label)}
                      style={styles.marketCategoryDropdownOption}
                    >
                      <Text style={styles.marketCategoryDropdownOptionText}>{group.label}</Text>
                      <Ionicons color="#143A73" name={expandedBuyerCategoryGroup === group.label ? 'chevron-up' : 'chevron-down'} size={18} />
                    </Pressable>
                    {expandedBuyerCategoryGroup === group.label ? (
                      <View style={styles.marketCategoryDropdownNested}>
                        {group.categories.map((item) => (
                          <Pressable
                            accessibilityRole="radio"
                            accessibilityState={{ selected: category === item }}
                            key={item}
                            onPress={() => {
                              setCategory(item);
                              setIsBuyerCategoryDropdownOpen(false);
                            }}
                            style={[styles.marketCategoryDropdownOption, styles.marketCategoryDropdownNestedOption, category === item && styles.marketCategoryDropdownOptionSelected]}
                          >
                            <Text style={[styles.marketCategoryDropdownOptionText, category === item && styles.marketCategoryDropdownOptionTextSelected]}>{item}</Text>
                            {category === item ? <Ionicons color="#286446" name="checkmark" size={18} /> : null}
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                )}
              </View>
            ))}
          </ScrollView>
        ) : null}
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: verifiedStoresOnly }}
          onPress={() => setVerifiedStoresOnly((current) => !current)}
          style={[styles.verifiedOnlyFilter, verifiedStoresOnly && styles.verifiedOnlyFilterActive]}
        >
          <Ionicons
            color={verifiedStoresOnly ? '#0F6B46' : '#536A86'}
            name={verifiedStoresOnly ? 'checkbox' : 'square-outline'}
            size={20}
          />
          <Text style={styles.verifiedOnlyFilterText}>Show verified stores only</Text>
          <Ionicons color="#0F6B46" name="checkmark-circle" size={16} />
        </Pressable>

        <View style={styles.marketSectionHeader}>
          <Text style={styles.marketSectionTitle}>{category === 'All' ? (area ? `In ${area}` : 'Nearby products') : category}</Text>
          <Text style={styles.marketSectionMeta}>{isLoadingProducts
            ? 'Loading…'
            : `${remoteProducts.length}${hasMoreProducts ? '+' : ''} nearby`}</Text>
        </View>

        {marketError ? <Text style={styles.authError}>{marketError}</Text> : null}
        {storeRatingError ? <Text style={styles.authError}>{storeRatingError}</Text> : null}
        {marketProducts.length === 0 && !isLoadingProducts ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="location-outline" size={38} /></View>
            <Text style={styles.emptyTitle}>{!area && !location ? 'Choose your area first' : search || category !== 'All' || verifiedStoresOnly ? 'No nearby matches' : 'Fresh finds are on the way'}</Text>
            <Text style={styles.emptyText}>{!area && !location
              ? 'Add your neighbourhood, such as Kubwa, so we can show shops in your area instead of distant locations.'
              : search || category !== 'All' || verifiedStoresOnly
                ? 'Try another search or category, clear the category filter, or turn off the verified-stores filter.'
                : 'We’re welcoming more local sellers every day. Try another area or check back soon for fresh local listings.'}</Text>
            {!area && !location ? (
              <PrimaryButton label="Set my area" onPress={() => { setIsEditingProfile(true); setScreen('location'); }} />
            ) : null}
          </View>
        ) : null}
        <View style={styles.productGrid}>
          {marketProducts.map((product) => (
            <View key={product.id} style={[styles.marketProductCard, { width: productCardWidth }]}>
              <Pressable
                accessibilityLabel={`View details for ${product.name}`}
                accessibilityRole="button"
                onPress={() => openProductDetail(product, 'dashboard')}
              >
                {product.imageUrl ? <Image source={{ uri: product.imageUrl }} style={styles.marketProductImage} /> : <View style={[styles.marketProductImage, styles.productImage]}><Ionicons color="#5C7FA9" name="leaf-outline" size={31} /></View>}
                <View style={styles.marketProductInfo}>
                  <Text style={styles.marketProductName}>{product.name}</Text>
                  <Text style={styles.marketProductPrice}>{product.price}</Text>
                  <View style={styles.marketProductStoreRow}>
                    <Text style={styles.marketProductStore}>{product.store}</Text>
                    {product.storeVerified ? <StoreVerifiedMark /> : null}
                  </View>
                  {product.storeId ? (
                    <>
                      <Text style={styles.marketProductRating}>
                        {storeRatingSummaries[product.storeId]
                          ? `★ ${storeRatingSummaries[product.storeId].average.toFixed(1)} · ${storeRatingSummaries[product.storeId].count} rating${storeRatingSummaries[product.storeId].count === 1 ? '' : 's'}`
                          : '☆ No ratings yet'}
                      </Text>
                      {product.id ? (
                        <Text style={styles.marketProductRating}>
                          {productRatingSummaries[product.id]
                            ? `Product ★ ${productRatingSummaries[product.id].average.toFixed(1)} · ${productRatingSummaries[product.id].count}`
                            : 'Product · no ratings yet'}
                        </Text>
                      ) : null}
                    </>
                  ) : null}
                  {product.blendingAvailable ? <Text style={styles.marketProductPreparation}>Blending available</Text> : null}
                  <Text style={styles.marketProductMeta}>{product.variants?.length ? `${product.quantity} ${product.unit} base · ${product.variants.length} size option${product.variants.length === 1 ? '' : 's'}` : `${product.quantity} ${product.unit} available`}</Text>
                </View>
              </Pressable>
              <View style={styles.marketProductFooter}>
                <Pressable onPress={() => openProductDetail(product, 'dashboard')}><Text style={styles.marketProductLink}>View details</Text></Pressable>
                <Pressable accessibilityLabel={saved.some((item) => item.id === product.id) ? 'Remove from saved products' : 'Save product'} accessibilityRole="button" onPress={() => toggleSavedProduct(product)} style={styles.saveButton}><Ionicons color="#143A73" name={saved.some((item) => item.id === product.id) ? 'heart' : 'heart-outline'} size={21} /></Pressable>
                <Pressable onPress={() => addToCart(product)} style={styles.marketProductAdd}>
                  <Ionicons color="#D5F0FF" name="add" size={23} />
                </Pressable>
              </View>
            </View>
          ))}
        </View>
        {hasMoreProducts ? (
          <Pressable
            accessibilityRole="button"
            disabled={isLoadingMoreProducts}
            onPress={() => void loadMoreMarketplaceProducts()}
            style={[styles.marketLoadMoreButton, isLoadingMoreProducts && styles.disabledButton]}
          >
            <Text style={styles.marketLoadMoreText}>{isLoadingMoreProducts ? 'Loading more…' : 'Load more products'}</Text>
          </Pressable>
        ) : null}

        {recentOrder ? <View style={styles.recentOrderCard}>
          <View style={styles.recentOrderHeader}>
            <Text style={styles.recentOrderTitle}>Your recent order</Text>
            <View style={styles.orderStatusPill}><Text style={styles.orderStatusText}>{recentOrder.status.replace('_', ' ')}</Text></View>
          </View>
          <Text style={styles.recentOrderId}>Order #{recentOrder.id.slice(0, 6)}</Text>
          <Text style={styles.recentOrderAddress}>{recentOrder.deliveryAddress}</Text>
          <Text style={styles.recentOrderItems}>
            {recentOrder.items.map((item) => `${item.quantity || 1} ${item.unit || 'item'} ${item.name}`).join(' + ') || 'Order item details are unavailable.'}
          </Text>
          <View style={styles.orderProgressTrack}>
            {[
              ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'completed'].includes(recentOrder.status),
              ['ready', 'out_for_delivery', 'completed'].includes(recentOrder.status),
              recentOrder.status === 'completed',
            ].map((complete, index) => (
              <View key={index} style={complete ? styles.orderProgressSegmentFilled : styles.orderProgressSegmentEmpty} />
            ))}
          </View>
          <View style={styles.orderProgressLabels}>
            <Text style={styles.progressLabel}>{recentOrder.status === 'pending' ? 'Placed' : 'Confirmed'}</Text>
            <Text style={styles.progressLabel}>{recentOrder.status === 'out_for_delivery' || recentOrder.status === 'completed' ? 'In transit' : 'Ready'}</Text>
            <Text style={styles.progressLabel}>Delivered</Text>
          </View>
          <Text style={styles.orderSummaryText}>
            {recentOrder.status === 'completed' ? 'Order delivered' : `Delivery requested · ${recentOrder.status.replace('_', ' ')}`}
            {' · Items '}{formatCurrency(recentOrder.total)}
          </Text>
          <Pressable onPress={() => setScreen('orders')} style={styles.orderLinkButton}>
            <View style={styles.orderLinkContent}><Text style={styles.orderLinkText}>View order details</Text><Ionicons color="#0F3D6E" name="arrow-forward" size={17} /></View>
          </Pressable>
        </View> : null}
        {ordersError ? <Text style={styles.authError}>{ordersError}</Text> : null}
        {dashboardNotice ? <Text style={styles.dashboardNotice}>{dashboardNotice}</Text> : null}
      </Shell>
    );
  }

  if (screen === 'storefront' && productDetail?.storeId) {
    const storeProducts = remoteProducts.filter((product) => matchesLocalMarket(product, area, location) && product.storeId === productDetail.storeId);
    const ratingSummary = storeRatingSummaries[productDetail.storeId];
    const averageRating = ratingSummary?.average ?? (storefrontReviews.length
      ? storefrontReviews.reduce((sum, review) => sum + Number(review.rating), 0) / storefrontReviews.length
      : 0);
    const ratingCount = ratingSummary?.count ?? storefrontReviews.length;
    return (
      <Shell toast={toast}>
        <BackButton onPress={() => setScreen(storefrontReturnScreen)} />
        <View style={styles.storefrontHeader}>
          <View style={styles.storefrontIcon}><Ionicons color="#143A73" name="storefront-outline" size={30} /></View>
          <View style={styles.storefrontHeading}>
            <Text style={styles.pageTitleLeft}>{productDetail.store}</Text>
            {productDetail.storeVerified ? <StoreVerifiedMark /> : null}
          </View>
          <Text style={styles.storefrontRating}>
            {ratingCount ? `★ ${averageRating.toFixed(1)} · ${ratingCount} review${ratingCount === 1 ? '' : 's'}` : 'No reviews yet'}
          </Text>
          {storeRatingError ? <Text style={styles.authError}>{storeRatingError}</Text> : null}
          <Text style={styles.pageDescriptionLeft}>Reviews from buyers who completed an order with this store.</Text>
        </View>

        <View style={styles.storefrontSection}>
          <Text style={styles.dashboardSectionTitle}>Buyer comments</Text>
          {isLoadingStorefrontReviews ? <Text style={styles.emptyText}>Loading reviews…</Text> : null}
          {storefrontReviewsError ? <Text style={styles.authError}>{storefrontReviewsError}</Text> : null}
          {!isLoadingStorefrontReviews && !storefrontReviewsError && storefrontReviews.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="chatbubble-ellipses-outline" size={38} /></View>
              <Text style={styles.emptyTitle}>No buyer comments yet</Text>
              <Text style={styles.emptyText}>After a completed order, buyers can leave a rating and comment here.</Text>
            </View>
          ) : storefrontReviews.map((review, index) => (
            <View key={`${review.created_at}-${index}`} style={styles.storeReviewCard}>
              <View style={styles.storeReviewHeader}>
                <View style={styles.storeBuyerBadge}><Ionicons color="#1D4E89" name="person-outline" size={16} /></View>
                <View style={styles.storeReviewMeta}>
                  <Text style={styles.storeReviewBuyer}>{review.buyer_label}</Text>
                  <Text style={styles.storeReviewDate}>{new Date(review.created_at).toLocaleDateString()}</Text>
                </View>
                <Text style={styles.storeReviewStars}>{'★'.repeat(Number(review.rating))}{'☆'.repeat(5 - Number(review.rating))}</Text>
              </View>
              <Text style={styles.storeReviewComment}>{review.review || 'Buyer left a rating without a written comment.'}</Text>
              <Text style={styles.storeVerifiedPurchase}>Verified purchase</Text>
            </View>
          ))}
        </View>

        <View style={styles.storefrontSection}>
          <Text style={styles.dashboardSectionTitle}>Products from this store</Text>
          {storeProducts.length === 0 ? (
            <Text style={styles.emptyText}>This store has no currently available products.</Text>
          ) : storeProducts.map((product) => (
            <View key={product.id} style={styles.storefrontProductCard}>
              <Pressable onPress={() => openProductDetail(product, 'storefront')} style={styles.storefrontProductDetails}>
                {product.imageUrl ? <Image source={{ uri: product.imageUrl }} style={styles.storefrontProductImage} /> : <View style={styles.storefrontProductImageFallback}><Ionicons color="#5C7FA9" name="leaf-outline" size={25} /></View>}
                <View style={styles.productCopy}>
                  <Text style={styles.productName}>{product.name}</Text>
                  <Text style={styles.productStore}>{product.variants?.length ? `${product.quantity} ${product.unit} base · ${product.variants.length} sizes` : `${product.quantity} ${product.unit} available`}</Text>
                  <Text style={styles.productPrice}>{product.price}</Text>
                </View>
              </Pressable>
              <Pressable accessibilityLabel={`Add ${product.name} to cart`} accessibilityRole="button" onPress={() => addToCart(product)} style={styles.addButton}>
                <Ionicons color="#D5F0FF" name="add" size={23} />
              </Pressable>
            </View>
          ))}
        </View>
      </Shell>
    );
  }

  if (screen === 'productDetail' && productDetail) {
    const selectedVariant = productDetail.variants?.find((variant) => variant.id === selectedProductVariantId);
    const productCartQuantity = productDetail.id
      ? cart.find((line) => line.key === `${productDetail.id}:${selectedVariant?.id || 'base'}`)?.quantity || 0
      : 0;
    const requestedQuantity = Number(customProductQuantity) > 0 ? Number(customProductQuantity) : 1;
    const selectedPrice = selectedVariant?.price ?? getProductUnitPrice(productDetail);
    const selectedStock = selectedVariant?.stock ?? Number(productDetail.quantity || 0);
    const relatedProducts = remoteProducts.filter((product) => matchesLocalMarket(product, area, location) && product.id !== productDetail.id
      && product.category === productDetail.category).slice(0, 4);
    const sameStoreProducts = remoteProducts.filter((product) => matchesLocalMarket(product, area, location) && product.id !== productDetail.id
      && product.storeId === productDetail.storeId).slice(0, 4);
    const storeRatingSummary = productDetail.storeId ? storeRatingSummaries[productDetail.storeId] : undefined;
    const storeAverage = storeRatingSummary?.average ?? (storefrontReviews.length
      ? storefrontReviews.reduce((sum, review) => sum + Number(review.rating), 0) / storefrontReviews.length
      : 0);
    const storeReviewCount = storeRatingSummary?.count ?? storefrontReviews.length;
    return (
      <Shell toast={toast}>
        <View style={styles.detailTopBar}>
          <BackButton onPress={() => setScreen(productDetailReturnScreen)} />
          <Pressable accessibilityLabel={`Open cart, ${getCartCount(cart)} items`} accessibilityRole="button" onPress={() => setScreen('cart')} style={styles.detailCartButton}>
            <Ionicons color="#143A73" name="cart-outline" size={23} />
            <View style={styles.marketBasketBadge}><Text style={styles.marketBasketBadgeText}>{getCartCount(cart)}</Text></View>
          </Pressable>
        </View>
        <View style={styles.detailPanel}>
          <View style={styles.detailGallery}>
            {productDetail.imageUrl
              ? <Image accessibilityLabel={`${productDetail.name} product photo`} source={{ uri: productDetail.imageUrl }} style={styles.detailImage} />
              : <View style={styles.detailImageFallback}><Ionicons color="#5C7FA9" name="leaf-outline" size={50} /></View>}
            <View style={styles.detailGalleryCount}><Text style={styles.detailGalleryCountText}>Product photo</Text></View>
          </View>
          <View style={styles.detailTitleRow}>
            <Text style={styles.detailTitle}>{productDetail.name}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={saved.some((item) => item.id === productDetail.id) ? 'Remove from saved products' : 'Save product'} onPress={() => toggleSavedProduct(productDetail)} style={styles.detailSaveButton}>
              <Ionicons color="#143A73" name={saved.some((item) => item.id === productDetail.id) ? 'heart' : 'heart-outline'} size={22} />
            </Pressable>
          </View>
          <View style={styles.marketProductStoreRow}>
            {productDetail.storeId ? (
              <Pressable accessibilityRole="button" onPress={() => openStorefront('productDetail')}>
                <Text style={[styles.marketProductStore, styles.storefrontLink]}>{productDetail.store} · View store</Text>
              </Pressable>
            ) : <Text style={styles.marketProductStore}>{productDetail.store}</Text>}
            {productDetail.storeVerified ? <StoreVerifiedMark /> : null}
          </View>
          <View style={styles.detailRatingRow}>
            <Text style={styles.detailRatingStars}>{storeReviewCount ? `★ ${storeAverage.toFixed(1)}` : '☆ No ratings yet'}</Text>
            <Text style={styles.detailRatingCaption}>{storeReviewCount ? `${storeReviewCount} verified store review${storeReviewCount === 1 ? '' : 's'}` : 'Store rating'}</Text>
          </View>
          {storeRatingError ? <Text style={styles.authError}>{storeRatingError}</Text> : null}
          <View style={styles.detailRatingRow}>
            <Text style={styles.detailRatingStars}>
              {productDetail.id && productRatingSummaries[productDetail.id]
                ? `★ ${productRatingSummaries[productDetail.id].average.toFixed(1)}`
                : '☆ No ratings yet'}
            </Text>
            <Text style={styles.detailRatingCaption}>
              {productDetail.id && productRatingSummaries[productDetail.id]
                ? `${productRatingSummaries[productDetail.id].count} verified product review${productRatingSummaries[productDetail.id].count === 1 ? '' : 's'}`
                : 'Product rating'}
            </Text>
          </View>
          {productRatingError ? <Text style={styles.authError}>{productRatingError}</Text> : null}
          <Text style={styles.marketProductPrice}>{formatCurrency(selectedPrice)} / {selectedVariant?.unit || productDetail.unit}</Text>
          <View style={styles.detailMetaRow}>
            <View style={styles.detailMetaItem}><Text style={styles.detailMetaLabel}>CATEGORY</Text><Text style={styles.detailMetaValue}>{productDetail.category}</Text></View>
            <View style={styles.detailMetaItem}><Text style={styles.detailMetaLabel}>AVAILABLE</Text><Text style={styles.detailMetaValue}>{selectedStock} {selectedVariant ? `${selectedVariant.name} packs` : productDetail.unit || 'item'}</Text></View>
          </View>
          {productDetail.variants?.length ? (
            <View style={styles.detailSection}>
              <Text style={styles.detailSectionTitle}>Choose a size</Text>
              {Number(productDetail.quantity || 0) > 0 ? (
                <Pressable accessibilityRole="radio" accessibilityState={{ selected: !selectedVariant }} onPress={() => { setSelectedProductVariantId(null); setCustomProductQuantity(''); }} style={[styles.sizeChoice, !selectedVariant && styles.sizeChoiceSelected]}>
                  <View><Text style={styles.sizeChoiceName}>Custom amount</Text><Text style={styles.sizeChoiceMeta}>{productDetail.unit} · {formatCurrency(getProductUnitPrice(productDetail))} per {productDetail.unit}</Text></View>
                  {!selectedVariant ? <Ionicons color="#1D6A46" name="checkmark-circle" size={21} /> : null}
                </Pressable>
              ) : null}
              {productDetail.variants.map((variant) => (
                <Pressable key={variant.id} accessibilityRole="radio" accessibilityState={{ selected: selectedVariant?.id === variant.id }} onPress={() => { setSelectedProductVariantId(variant.id); setCustomProductQuantity(''); }} style={[styles.sizeChoice, selectedVariant?.id === variant.id && styles.sizeChoiceSelected]}>
                  <View><Text style={styles.sizeChoiceName}>{variant.name}</Text><Text style={styles.sizeChoiceMeta}>{variant.stock} available · {formatCurrency(variant.price)} / {variant.unit}</Text></View>
                  {selectedVariant?.id === variant.id ? <Ionicons color="#1D6A46" name="checkmark-circle" size={21} /> : null}
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={styles.detailSection}>
            <Text style={styles.detailSectionTitle}>{selectedVariant ? `Quantity (${selectedVariant.unit})` : `Amount (${productDetail.unit || 'item'})`}</Text>
            <TextInput
              accessibilityLabel={selectedVariant ? 'Enter pack quantity' : `Enter ${productDetail.unit || 'item'} amount`}
              keyboardType="decimal-pad"
              onChangeText={(value) => setCustomProductQuantity(value.replace(/[^0-9.]/g, ''))}
              placeholder={selectedVariant ? 'e.g. 2' : 'e.g. 0.5'}
              style={styles.customQuantityInput}
              value={customProductQuantity}
            />
            <Text style={styles.detailPriceEstimate}>Estimated total · {formatCurrency((selectedPrice + (productDetailBlendingRequested ? Number(productDetail.blendingFee || 0) : 0)) * requestedQuantity)}</Text>
          </View>
          {productDetail.blendingAvailable ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: productDetailBlendingRequested }}
              onPress={() => setProductDetailBlendingRequested((requested) => !requested)}
              style={styles.blendingOptionRow}
            >
              <View style={styles.productCopy}>
                <Text style={styles.productName}>Have it blended</Text>
                <Text style={styles.productStore}>{Number(productDetail.blendingFee || 0) > 0
                  ? `Seller preparation fee · ${formatCurrency(Number(productDetail.blendingFee))} per unit`
                  : 'No extra preparation charge'}</Text>
              </View>
              <View style={[styles.sellerAvailabilityPill, productDetailBlendingRequested && styles.sellerAvailabilityPillOn]}>
                <Text style={[styles.sellerAvailabilityPillText, productDetailBlendingRequested && styles.sellerAvailabilityPillTextOn]}>
                  {productDetailBlendingRequested ? '✓ YES' : 'NO'}
                </Text>
              </View>
            </Pressable>
          ) : null}
          <View style={styles.detailSection}>
            <Text style={styles.detailSectionTitle}>About this product</Text>
            <Text style={styles.pageDescriptionLeft}>{productDetail.description || 'The seller has not added a product description yet.'}</Text>
            <Text style={styles.detailMetaValue}>{productDetail.category} · Sold by {productDetail.store}</Text>
          </View>
          <PrimaryButton
            label={`Add to cart · ${formatCurrency((selectedPrice + (productDetailBlendingRequested ? Number(productDetail.blendingFee || 0) : 0)) * requestedQuantity)}`}
            onPress={() => addToCart(productDetail, requestedQuantity, selectedVariant, !selectedVariant, productDetailBlendingRequested)}
            disabled={!productDetail.isAvailable || selectedStock <= 0 || requestedQuantity <= 0 || !Number.isFinite(requestedQuantity)
              || Math.round(requestedQuantity * 100) !== requestedQuantity * 100
              || productCartQuantity + requestedQuantity > selectedStock}
          />
          {!productDetail.isAvailable && productDetail.id ? (
            <SecondaryButton
              label={productStockAlertIds.has(productDetail.id) ? 'Turn off back-in-stock alert' : 'Alert me when available'}
              onPress={() => void toggleProductStockAlert(productDetail)}
            />
          ) : null}
          {productCartQuantity > 0 ? <SecondaryButton label={`Go to cart · ${productCartQuantity} ${selectedVariant?.unit || productDetail.unit}`} onPress={() => setScreen('cart')} /> : null}
        </View>
        <View style={styles.detailSection}>
          <View style={styles.detailSectionHeading}>
            <Text style={styles.detailSectionTitle}>Store buyer reviews</Text>
            {productDetail.storeId ? <Pressable onPress={() => openStorefront('productDetail')}><Text style={styles.marketProductLink}>All store reviews</Text></Pressable> : null}
          </View>
          {isLoadingStorefrontReviews ? <Text style={styles.emptyText}>Loading verified buyer reviews…</Text> : null}
          {storefrontReviewsError ? <Text style={styles.authError}>{storefrontReviewsError}</Text> : null}
          {!isLoadingStorefrontReviews && !storefrontReviewsError && !storefrontReviews.length ? (
            <Text style={styles.emptyText}>No verified buyer reviews yet. Reviews appear after a buyer completes an order.</Text>
          ) : storefrontReviews.slice(0, 2).map((review, index) => (
            <View key={`${review.created_at}-${index}`} style={styles.storeReviewCard}>
              <View style={styles.storeReviewHeader}>
                <Text style={styles.storeReviewBuyer}>{review.buyer_label}</Text>
                <Text style={styles.storeReviewStars}>{'★'.repeat(Number(review.rating))}{'☆'.repeat(5 - Number(review.rating))}</Text>
              </View>
              <Text style={styles.storeReviewComment}>{review.review || 'Buyer left a rating without a written comment.'}</Text>
              <Text style={styles.storeVerifiedPurchase}>Verified store purchase</Text>
            </View>
          ))}
        </View>
        <View style={styles.detailSection}>
          <View style={styles.detailSectionHeading}>
            <Text style={styles.detailSectionTitle}>Product reviews</Text>
            {productDetail.id && productRatingSummaries[productDetail.id]
              ? <Text style={styles.marketProductLink}>{productRatingSummaries[productDetail.id].count} verified</Text>
              : null}
          </View>
          {productReviewsError ? <Text style={styles.authError}>{productReviewsError}</Text> : null}
          {!productReviewsError && productReviews.length === 0 ? (
            <Text style={styles.emptyText}>No verified product reviews yet. Buyers can review after confirming a completed order.</Text>
          ) : productReviews.slice(0, 3).map((review, index) => (
            <View key={`${review.created_at}-${index}`} style={styles.storeReviewCard}>
              <View style={styles.storeReviewHeader}>
                <Text style={styles.storeReviewBuyer}>{review.buyer_label}</Text>
                <Text style={styles.storeReviewStars}>{'★'.repeat(Number(review.rating))}{'☆'.repeat(5 - Number(review.rating))}</Text>
              </View>
              <Text style={styles.storeReviewComment}>{review.review || 'Buyer left a rating without a written comment.'}</Text>
              <Text style={styles.storeVerifiedPurchase}>Verified product purchase</Text>
            </View>
          ))}
        </View>
        {sameStoreProducts.length ? (
          <View style={styles.detailSection}>
            <Text style={styles.detailSectionTitle}>More from {productDetail.store}</Text>
            {sameStoreProducts.map((product) => (
              <Pressable key={product.id} onPress={() => openProductDetail(product, productDetailReturnScreen)} style={styles.relatedProductCard}>
                <CartProductImage imageUrl={product.imageUrl} />
                <View style={styles.productCopy}><Text style={styles.productName}>{product.name}</Text><Text style={styles.productStore}>{product.price}</Text></View>
                <Ionicons color="#143A73" name="chevron-forward" size={19} />
              </Pressable>
            ))}
          </View>
        ) : null}
        {relatedProducts.length ? (
          <View style={styles.detailSection}>
            <Text style={styles.detailSectionTitle}>Similar products</Text>
            {relatedProducts.map((product) => (
              <Pressable key={product.id} onPress={() => openProductDetail(product, productDetailReturnScreen)} style={styles.relatedProductCard}>
                <CartProductImage imageUrl={product.imageUrl} />
                <View style={styles.productCopy}><Text style={styles.productName}>{product.name}</Text><Text style={styles.productStore}>{product.store}</Text><Text style={styles.productPrice}>{product.price}</Text></View>
                <Ionicons color="#143A73" name="chevron-forward" size={19} />
              </Pressable>
            ))}
          </View>
        ) : null}
      </Shell>
    );
  }

  if (screen === 'cart') {
    const cartSubtotal = getCartSubtotal(selectedCartLines);
    const cartDeliveryFee = selectedCartLines.length
      ? getDeliveryFee(location) * getCartPickupCount(selectedCartLines)
      : 0;
    const cartServiceFees = 200;
    const cartTotal = selectedCartLines.length
      ? Math.max(0, cartSubtotal - promoDiscount) + cartDeliveryFee + cartServiceFees
      : 0;
    return (
      <Shell
        toast={toast}
        footer={cart.length ? (
          <View style={styles.shoppingStickyFooter}>
            <View style={styles.shoppingFooterTotal}>
              <Text style={styles.shoppingFooterLabel}>ORDER TOTAL</Text>
              <Text style={styles.shoppingFooterAmount}>{formatCurrency(cartTotal)}</Text>
              <Text style={styles.shoppingFooterHint}>{selectedCartLines.length} {selectedCartLines.length === 1 ? 'item' : 'items'} selected</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={!selectedCartLines.length}
              onPress={() => setScreen('checkout')}
              style={[styles.shoppingFooterButton, !selectedCartLines.length && styles.shoppingFooterButtonDisabled]}
            >
              <Text style={styles.shoppingFooterButtonText}>{selectedCartLines.length ? 'Continue to checkout' : 'Select items'}</Text>
              {selectedCartLines.length ? <Ionicons color="#FFF" name="arrow-forward" size={19} /> : null}
            </Pressable>
          </View>
        ) : undefined}
      >
        <BackButton onPress={goBack} />
        <View style={styles.cartHeader}>
          <View style={styles.cartHeaderCopy}>
            <Text style={styles.pageTitleLeft}>Your cart</Text>
            <Text style={styles.pageDescriptionLeft}>Review your items before checkout.</Text>
          </View>
          <View style={styles.cartCountBadge}>
            <Ionicons color="#143A73" name="bag-handle-outline" size={18} />
            <Text style={styles.cartCountText}>{getCartCount(cart)}</Text>
          </View>
        </View>
        {cart.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.cartEmptyIconWrap}>
              <Ionicons color="#1B4D8F" name="cart-outline" size={48} />
            </View>
            <Text style={styles.emptyTitle}>Your cart is empty</Text>
            <Text style={styles.emptyText}>Your local finds will be waiting here when you add them.</Text>
            <PrimaryButton label="Browse products" onPress={() => setScreen('dashboard')} />
          </View>
        ) : (
          <>
            <View style={styles.cartSelectAllRow}>
              <Text style={styles.productStore}>{selectedCartLines.length} selected</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedCartKeys(selectedCartKeys.size === cart.length ? new Set() : new Set(cart.map((line) => line.key)))}
              >
                <Text style={styles.marketProductLink}>{selectedCartKeys.size === cart.length ? 'Clear selection' : 'Select all'}</Text>
              </Pressable>
            </View>
            {cart.map((line) => {
              const product = line.product;
              const selected = selectedCartKeys.has(line.key);
              const unit = line.variant?.unit || product.unit || 'item';
              const available = line.variant?.stock ?? Number(product.quantity || 0);
              const unitPrice = getCartLineUnitPrice(line);
              const isSaved = saved.some((item) => item.id === product.id);
              return (
                <View key={line.key} style={[styles.cartRow, !selected && styles.cartRowUnselected]}>
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} accessibilityLabel={`${selected ? 'Deselect' : 'Select'} ${product.name}`} onPress={() => toggleCartLineSelected(line.key)} style={[styles.cartCheckButton, selected && styles.cartCheckButtonSelected]}>
                    {selected ? <Ionicons color="#FFF" name="checkmark" size={16} /> : null}
                  </Pressable>
                  <CartProductImage imageUrl={product.imageUrl} />
                  <View style={styles.cartItemDetails}>
                    <Text style={styles.productName}>{product.name}{line.variant ? ` · ${line.variant.name}` : ''}</Text>
                    <Text style={styles.productStore}>{product.store}</Text>
                    {product.blendingAvailable ? (
                      <>
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityState={{ checked: line.blendingRequested }}
                          onPress={() => toggleCartLineBlending(line.key)}
                          style={styles.cartBlendingOption}
                        >
                          <Text style={styles.cartBlendingLabel}>
                            {line.blendingRequested
                              ? `Blending requested · ${Number(product.blendingFee || 0) > 0 ? `${formatCurrency(Number(product.blendingFee))} per unit` : 'no extra charge'}`
                              : 'Request blending'}
                          </Text>
                          <View style={[styles.sellerAvailabilityPill, line.blendingRequested && styles.sellerAvailabilityPillOn]}>
                            <Text style={[styles.sellerAvailabilityPillText, line.blendingRequested && styles.sellerAvailabilityPillTextOn]}>
                              {line.blendingRequested ? '✓ YES' : 'NO'}
                            </Text>
                          </View>
                        </Pressable>
                        {line.blendingRequested ? (
                          <TextInput
                            accessibilityLabel={`Preparation note for ${product.name}`}
                            maxLength={240}
                            multiline
                            onChangeText={(value) => updateCartLineBlendingNote(line.key, value)}
                            placeholder="Optional note for the seller (e.g. grind finely)"
                            placeholderTextColor="#8193A8"
                            style={styles.cartPreparationNote}
                            textAlignVertical="top"
                            value={line.blendingNote}
                          />
                        ) : null}
                      </>
                    ) : null}
                    <Text style={styles.cartLineTotal}>{formatCurrency(unitPrice * line.quantity)}</Text>
                    <View style={styles.cartItemActions}>
                      <View style={styles.cartQuantityControls}>
                        <Pressable accessibilityLabel={`Decrease ${product.name} quantity`} accessibilityRole="button" onPress={() => removeOneFromCart(line.key)} style={styles.cartQuantityButton}>
                          <Ionicons color="#143A73" name="remove" size={19} />
                        </Pressable>
                        <Text accessibilityLabel={`Quantity ${line.quantity} ${unit}`} style={styles.cartQuantityText}>{line.quantity}</Text>
                        <Pressable accessibilityLabel={`Increase ${product.name} quantity`} accessibilityRole="button" disabled={available <= 0 || line.quantity >= available} onPress={() => addToCart(product, 1, line.variant, line.customQuantity, line.blendingRequested)} style={[styles.cartQuantityButton, (available <= 0 || line.quantity >= available) && styles.cartQuantityButtonDisabled]}>
                          <Ionicons color="#143A73" name="add" size={19} />
                        </Pressable>
                      </View>
                      <Pressable accessibilityRole="button" onPress={() => void saveCartLineForLater(line)} style={styles.cartActionLink}>
                        <Text style={styles.cartSaveText}>{isSaved ? 'Saved' : 'Save for later'}</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${product.name} from cart`} onPress={() => removeCartLine(line.key)} style={styles.cartActionLink}>
                        <Text style={styles.cartRemoveText}>Remove</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              );
            })}
            {dashboardNotice ? <Text style={styles.authError}>{dashboardNotice}</Text> : null}
            <Pressable accessibilityRole="button" onPress={() => setIsPromoSheetVisible(true)} style={styles.cartPromoButton}>
              <Ionicons color="#143A73" name="pricetag-outline" size={21} />
              <View style={styles.productCopy}><Text style={styles.productName}>{promoDiscount > 0 ? 'Promo applied' : 'Have a promo code?'}</Text><Text style={styles.productStore}>{promoDiscount > 0 ? `${promoCode} · ${formatCurrency(promoDiscount)} off` : 'Apply a seller discount to selected items'}</Text></View>
              <Ionicons color="#143A73" name="chevron-forward" size={19} />
            </Pressable>
            <View style={styles.cartSummaryCard}>
              <View style={styles.cartSummaryLine}>
                <Text style={styles.cartSummaryLabel}>Subtotal</Text>
                <Text style={styles.cartSummaryAmount}>{formatCurrency(cartSubtotal)}</Text>
              </View>
              <View style={styles.cartSummaryLine}>
                <Text style={styles.cartSummaryLabel}>Delivery fee</Text>
                <Text style={styles.cartSummaryAmount}>Calculated before payment</Text>
              </View>
              <View style={styles.cartSummaryLine}>
                <Text style={styles.cartSummaryLabel}>Service fees</Text>
                <Text style={styles.cartSummaryAmount}>{formatCurrency(cartServiceFees)}</Text>
              </View>
              {promoDiscount > 0 ? <View style={styles.cartSummaryLine}><Text style={styles.cartSummaryLabel}>Promo discount</Text><Text style={styles.cartSummaryAmount}>−{formatCurrency(promoDiscount)}</Text></View> : null}
              <View style={[styles.cartSummaryLine, styles.cartSummaryTotal]}>
                <Text style={styles.cartSummaryTotalLabel}>Total</Text>
                <Text style={styles.cartSummaryTotalAmount}>{formatCurrency(cartTotal)}</Text>
              </View>
              <Text style={styles.cartSummaryHint}>A fixed delivery fee is charged for each pickup location and is based on your delivery area.</Text>
            </View>
          </>
        )}
        <Modal animationType="slide" transparent visible={isPromoSheetVisible} onRequestClose={() => setIsPromoSheetVisible(false)}>
          <View style={styles.promoModalOverlay}>
            <Pressable accessibilityLabel="Close promo panel" onPress={() => setIsPromoSheetVisible(false)} style={styles.promoModalBackdrop} />
            <View style={styles.promoModalCard}>
              <View style={styles.promoModalHeader}>
                <View><Text style={styles.detailSectionTitle}>Apply a promo code</Text><Text style={styles.productStore}>Discount applies to eligible products only.</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => setIsPromoSheetVisible(false)}><Ionicons color="#52677D" name="close" size={24} /></Pressable>
              </View>
              <TextInput autoCapitalize="characters" onChangeText={(value) => { setPromoCode(value.toUpperCase()); setPromoDiscount(0); setPromoMessage(''); }} placeholder="Enter code" style={styles.promoCodeInput} value={promoCode} />
              {promoMessage ? <Text style={promoDiscount > 0 ? styles.dashboardNotice : styles.authError}>{promoMessage}</Text> : null}
              <PrimaryButton label={isApplyingPromo ? 'Checking code…' : 'Apply code'} disabled={isApplyingPromo || !selectedCartLines.length} onPress={() => void applyPromoCode()} />
            </View>
          </View>
        </Modal>
      </Shell>
    );
  }

  if (screen === 'checkout') {
    const checkoutSubtotal = getCartSubtotal(selectedCartLines);
    const checkoutFulfillmentCount = getCartPickupCount(selectedCartLines);
    const deliveryFee = getDeliveryFee(location) * Math.max(1, checkoutFulfillmentCount);
    const bookingFee = 100;
    const roadDevelopmentLevy = 100;
    const checkoutTotal = Math.max(0, checkoutSubtotal - promoDiscount) + deliveryFee + bookingFee + roadDevelopmentLevy;
    const todayLagos = getLagosDate();
    const deliveryDateOptions = Array.from({ length: 15 }, (_, index) => {
      const date = new Date(`${todayLagos}T12:00:00.000Z`);
      date.setUTCDate(date.getUTCDate() + index);
      return {
        value: date.toISOString().slice(0, 10),
        label: index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : new Intl.DateTimeFormat('en-NG', {
          timeZone: 'Africa/Lagos',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }).format(date),
      };
    });

    return (
      <FormShell
        title={isGuestBrowsing ? 'Your cart is ready' : 'Check Out'}
        description={isGuestBrowsing ? 'Create an account or sign in when you’re ready to place your order.' : 'Confirm your delivery details and payment method.'}
        onBack={() => setScreen('cart')}
        footer={!isGuestBrowsing ? (
          <View style={styles.shoppingStickyFooter}>
            <View style={styles.shoppingFooterTotal}>
              <Text style={styles.shoppingFooterLabel}>ITEMS + SERVICE ESTIMATE</Text>
              <Text style={styles.shoppingFooterAmount}>{formatCurrency(checkoutTotal)}</Text>
              <Text style={styles.shoppingFooterHint}>Delivery is calculated before payment · one rider claims the ready order</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={isSubmittingOrder || !location.trim() || !selectedCartLines.length}
              style={[
                styles.shoppingFooterButton,
                (isSubmittingOrder || !location.trim() || !selectedCartLines.length) && styles.shoppingFooterButtonDisabled,
              ]}
              onPress={confirmOrder}
            >
              <Text style={styles.shoppingFooterButtonText}>
                {usePaymentSimulator
                  ? isSubmittingOrder ? 'CREATING TEST ORDER…' : 'PLACE TEST ORDER'
                  : isSubmittingOrder
                  ? 'OPENING MONNIFY…'
                  : 'PLACE ORDER'}
              </Text>
              {!isSubmittingOrder && !usePaymentSimulator ? <Ionicons color="#FFF" name="lock-closed-outline" size={17} /> : null}
            </Pressable>
          </View>
        ) : undefined}
      >
        {isGuestBrowsing ? (
          <>
            <View style={styles.guestCheckoutCard}>
              <View style={styles.guestCheckoutIcon}><Ionicons color="#143A73" name="cart-outline" size={28} /></View>
              <Text style={styles.guestCheckoutTitle}>{getCartCount(cart)} {getCartCount(cart) === 1 ? 'item' : 'items'} in your cart</Text>
              <Text style={styles.guestCheckoutDescription}>Your cart is saved on this device. Sign up or sign in to add delivery details and place your order.</Text>
              <View style={styles.totalCard}>
                <Text style={styles.productName}>Subtotal</Text>
                <Text style={styles.totalValue}>{formatCurrency(checkoutSubtotal)}</Text>
              </View>
            </View>
            <PrimaryButton label="Create account to continue" onPress={() => {
              checkoutAfterAuth.current = true;
              setAuthError('');
              setRole('buyer');
              setScreen('create');
            }} />
            <SecondaryButton label="I already have an account" onPress={() => {
              checkoutAfterAuth.current = true;
              setAuthError('');
              setRole('buyer');
              setScreen('signin');
            }} />
            {authError ? <Text style={styles.authError}>{authError}</Text> : null}
          </>
        ) : (
          <>
            <View style={styles.checkoutAddressCard}>
              <View style={styles.checkoutAddressHeader}>
                <Text style={styles.checkoutSectionTitle}>Delivery address</Text>
                {location.trim() ? (
                  <Pressable accessibilityRole="button" onPress={() => setIsEditingCheckoutAddress((editing) => !editing)}>
                    <Text style={styles.checkoutChangeText}>{isEditingCheckoutAddress ? 'Done' : 'Change'}</Text>
                  </Pressable>
                ) : null}
              </View>
              {isEditingCheckoutAddress || !location.trim() ? (
                <>
                  <TextInput
                    accessibilityLabel="Delivery address"
                    autoCapitalize="words"
                    multiline
                    onChangeText={updateAddressText}
                    placeholder="Enter your delivery address"
                    placeholderTextColor="#8B9DB2"
                    style={styles.checkoutAddressInput}
                    value={location}
                  />
                  {isLoadingAddressSuggestions ? <Text style={styles.addressSuggestionHint}>Searching addresses…</Text> : null}
                  {isResolvingAddressSuggestion ? <Text style={styles.addressSuggestionHint}>Confirming selected address…</Text> : null}
                  {addressSuggestionError ? <Text style={styles.authError}>{addressSuggestionError}</Text> : null}
                  {addressSuggestions.length > 0 ? (
                    <View style={styles.addressSuggestionList}>
                      {addressSuggestions.map((suggestion) => (
                        <Pressable
                          accessibilityRole="button"
                          disabled={isResolvingAddressSuggestion}
                          key={suggestion.placeId}
                          onPress={() => void selectAddressSuggestion(suggestion)}
                          style={styles.addressSuggestionOption}
                        >
                          <Ionicons color="#143A73" name="location-outline" size={18} />
                          <View style={styles.addressSuggestionCopy}>
                            <Text style={styles.addressSuggestionTitle}>{suggestion.primaryText}</Text>
                            {suggestion.area ? <Text style={styles.addressSuggestionArea}>{suggestion.area}</Text> : null}
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                  {selectedAddressCoordinates ? <Text style={styles.addressSuggestionHint}>Exact map location selected.</Text> : null}
                </>
              ) : (
                <Text style={styles.checkoutAddressText}>{location}</Text>
              )}
              <Text style={styles.checkoutAddressHint}>
                {selectedAddressCoordinates
                  ? 'Exact map location selected. You can still add landmarks or delivery directions.'
                  : 'Choose a Google Maps suggestion to pin the exact drop-off point. You can still add landmarks or delivery directions.'}
              </Text>
            </View>
            <View style={styles.checkoutDivider} />
            <Text style={styles.checkoutSectionTitle}>Delivery schedule</Text>
            <Text style={styles.fieldLabel}>Delivery date</Text>
            <View style={styles.issueTypeChoices}>
              {deliveryDateOptions.map((option) => (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: deliveryDate === option.value }}
                  key={option.value}
                  onPress={() => setDeliveryDate(option.value)}
                  style={[styles.issueTypeChoice, deliveryDate === option.value && styles.issueTypeChoiceSelected]}
                >
                  <Text style={[styles.issueTypeChoiceText, deliveryDate === option.value && styles.issueTypeChoiceTextSelected]}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.fieldLabel}>Delivery time window</Text>
            <View style={styles.issueTypeChoices}>
              {([
                ['morning', '8am–12pm'],
                ['afternoon', '12pm–4pm'],
                ['evening', '4pm–8pm'],
              ] as const).map(([value, label]) => {
                const unavailable = !isDeliverySlotAvailable(value, deliveryDate);
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ selected: deliverySlot === value, disabled: unavailable }}
                    disabled={unavailable}
                    key={value}
                    onPress={() => setDeliverySlot(value)}
                    style={[styles.issueTypeChoice, deliverySlot === value && styles.issueTypeChoiceSelected, unavailable && styles.issueTypeChoiceDisabled]}
                  >
                    <Text style={[styles.issueTypeChoiceText, deliverySlot === value && styles.issueTypeChoiceTextSelected, unavailable && styles.issueTypeChoiceTextDisabled]}>{label}{unavailable ? ' · Passed' : ''}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.featureCard}>
              <Text style={styles.productName}>Fixed delivery & dispatch</Text>
              <Text style={styles.productStore}>Delivery is {formatCurrency(getDeliveryFee(location))} per pickup location. Pay once; sellers are notified after payment, and one verified, available rider covering all pickup areas can claim the order after all sellers prepare it.</Text>
              {promoDiscount > 0 ? (
                <SecondaryButton
                  label={`Remove promo ${promoCode} · ${formatCurrency(promoDiscount)} off`}
                  onPress={() => { setPromoCode(''); setPromoDiscount(0); setPromoMessage(''); }}
                />
              ) : null}
            </View>
            <View style={styles.checkoutDivider} />
            <Text style={styles.checkoutSectionTitle}>Payment method</Text>
            <Pressable accessibilityRole="radio" accessibilityState={{ selected: !usePaymentSimulator && paymentMethod === 'bank_transfer' }} onPress={() => { setUsePaymentSimulator(false); setPaymentMethod('bank_transfer'); }} style={[styles.paymentOption, !usePaymentSimulator && paymentMethod === 'bank_transfer' && styles.selectedPayment]}>
              <Ionicons color="#143A73" name="swap-horizontal-outline" size={23} style={styles.paymentIcon} />
              <View style={styles.productCopy}><Text style={styles.productName}>Bank transfer</Text><Text style={styles.productStore}>Monnify checkout</Text></View>
              {!usePaymentSimulator && paymentMethod === 'bank_transfer' ? <Ionicons color="#143A73" name="checkmark-circle" size={22} /> : <View style={styles.paymentRadioEmpty} />}
            </Pressable>
            <Pressable accessibilityRole="radio" accessibilityState={{ selected: !usePaymentSimulator && paymentMethod === 'card' }} onPress={() => { setUsePaymentSimulator(false); setPaymentMethod('card'); }} style={[styles.paymentOption, !usePaymentSimulator && paymentMethod === 'card' && styles.selectedPayment]}>
              <Ionicons color="#143A73" name="card-outline" size={23} style={styles.paymentIcon} />
              <View style={styles.productCopy}><Text style={styles.productName}>Card payment</Text><Text style={styles.productStore}>Monnify checkout</Text></View>
              {!usePaymentSimulator && paymentMethod === 'card' ? <Ionicons color="#143A73" name="checkmark-circle" size={22} /> : <View style={styles.paymentRadioEmpty} />}
            </Pressable>
            {PAYMENT_SIMULATOR_AVAILABLE ? (
              <Pressable accessibilityRole="radio" accessibilityState={{ selected: usePaymentSimulator }} onPress={() => setUsePaymentSimulator(true)} style={[styles.paymentOption, usePaymentSimulator && styles.selectedPayment]}>
                <Ionicons color="#143A73" name="flask-outline" size={23} style={styles.paymentIcon} />
                <View style={styles.productCopy}><Text style={styles.productName}>Test payment simulation</Text><Text style={styles.productStore}>Developer mode · choose success or failure after placing the test order</Text></View>
                {usePaymentSimulator ? <Ionicons color="#143A73" name="checkmark-circle" size={22} /> : <View style={styles.paymentRadioEmpty} />}
              </Pressable>
            ) : null}
            <View style={[styles.checkoutCostCard, styles.checkoutCostCardBlue]}>
              <Text style={styles.checkoutCostTitle}>Order estimate</Text>
              <View style={styles.checkoutCostRow}>
                <Text style={styles.checkoutCostLabel}>Items subtotal</Text>
                <Text style={styles.checkoutCostValue}>{formatCurrency(checkoutSubtotal)}</Text>
              </View>
              {promoDiscount > 0 ? (
                <View style={styles.checkoutCostRow}>
                  <Text style={styles.checkoutCostLabel}>Promo discount</Text>
                  <Text style={styles.checkoutCostValue}>−{formatCurrency(promoDiscount)}</Text>
                </View>
              ) : null}
              <View style={styles.checkoutCostRow}>
                <View style={styles.checkoutFeeCopy}>
                  <Text style={styles.checkoutCostLabel}>Delivery fee</Text>
                  <Text style={styles.checkoutFeeHint}>
                    {checkoutFulfillmentCount} pickup {checkoutFulfillmentCount === 1 ? 'location' : 'locations'} · {formatCurrency(getDeliveryFee(location))} each
                  </Text>
                </View>
                <Text style={styles.checkoutCostValue}>{formatCurrency(deliveryFee)}</Text>
              </View>
              <View style={styles.checkoutCostRow}>
                <Text style={styles.checkoutCostLabel}>Service fee</Text>
                <Text style={styles.checkoutCostValue}>{formatCurrency(bookingFee)}</Text>
              </View>
              <View style={styles.checkoutCostRow}>
                <Text style={styles.checkoutCostLabel}>Road development levy</Text>
                <Text style={styles.checkoutCostValue}>{formatCurrency(roadDevelopmentLevy)}</Text>
              </View>
              <View style={[styles.checkoutCostRow, styles.checkoutGrandTotal]}>
                <Text style={styles.checkoutGrandTotalLabel}>Current estimate</Text>
                <Text style={styles.checkoutGrandTotalValue}>{formatCurrency(checkoutTotal)}</Text>
              </View>
              <Text style={styles.checkoutFeeHint}>The total is fixed before payment. Sellers are notified after payment succeeds; riders see the order after all sellers mark it ready.</Text>
            </View>
            {usePaymentSimulator ? (
              <View style={styles.paymentSetupNotice}>
                <Ionicons color="#8A5A10" name="flask-outline" size={20} />
                <Text style={styles.paymentSetupNoticeText}>Developer-only simulation. No money moves, simulated orders never generate seller or rider payouts, and this does not contact Monnify.</Text>
              </View>
            ) : (
              <View style={styles.paymentSetupNotice}>
                <Ionicons color="#8A5A10" name="information-circle-outline" size={20} />
                <Text style={styles.paymentSetupNoticeText}>On successful payment, product amounts are split to each seller’s linked Monnify subaccount. Delivery and service fees go to GetBuy. Refunds may require manual processing.</Text>
              </View>
            )}
            {!location.trim() ? <Text style={styles.formHint}>Add a delivery address to prepare your order.</Text> : null}
            {authError ? <Text style={styles.authError}>{authError}</Text> : null}
          </>
        )}
      </FormShell>
    );
  }

  if (screen === 'orderSuccess') {
    return (
      <Shell>
        <View style={styles.orderSuccessScreen}>
          <View style={styles.orderSuccessMark}>
            <Ionicons color="#27D6A4" name="checkmark" size={86} />
          </View>
          <Text style={styles.orderSuccessTitle}>{orderSuccessPaid ? 'Purchase successful' : 'Order placed'}</Text>
          {orderSuccessOrderId ? (
            <Text style={styles.orderSuccessReference}>Order #{orderSuccessOrderId.slice(0, 8).toUpperCase()}</Text>
          ) : null}
          <Text style={styles.orderSuccessDescription}>{orderSuccessMessage}</Text>
          <View style={styles.orderSuccessActions}>
            <PrimaryButton label="View your orders" onPress={() => setScreen('orders')} />
            <Pressable accessibilityRole="link" onPress={() => setScreen('dashboard')} style={styles.orderSuccessReturn}>
              <Text style={styles.orderSuccessReturnText}>Return to dashboard</Text>
            </Pressable>
          </View>
        </View>
      </Shell>
    );
  }

  if (screen === 'orderChat') {
    return (
      <Shell toast={toast}>
        <View style={styles.profileTopBar}>
          <BackButton onPress={() => setScreen(chatReturnScreen)} />
          <Text style={styles.pageTitleLeft}>Buyer–rider chat</Text>
          <View />
        </View>
        <Text style={styles.pageDescriptionLeft}>Order #{chatOrderId.slice(0, 8).toUpperCase()} · Messages are visible only to this order’s buyer and assigned rider.</Text>
        {chatError ? <Text style={styles.authError}>{chatError}</Text> : null}
        {isLoadingChat ? <Text style={styles.emptyText}>Loading messages…</Text> : null}
        {!isLoadingChat && chatMessages.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="chatbubbles-outline" size={40} /></View>
            <Text style={styles.emptyTitle}>Start the conversation</Text>
            <Text style={styles.emptyText}>Ask about this order or coordinate with the rider.</Text>
          </View>
        ) : chatMessages.map((message) => (
          <View
            key={message.id}
            style={[
              styles.featureCard,
              { alignSelf: message.sender_id === currentUserId ? 'flex-end' : 'flex-start', maxWidth: '90%' },
            ]}
          >
            <Text style={styles.productStore}>{message.sender_id === currentUserId ? 'You' : role === 'delivery' ? 'Buyer' : 'Rider'}</Text>
            <Text style={styles.productName}>{message.message}</Text>
            <Text style={styles.notificationTime}>{new Date(message.created_at).toLocaleString()}</Text>
          </View>
        ))}
        <TextInput
          accessibilityLabel="Chat message"
          editable={!isSendingChat}
          maxLength={2000}
          multiline
          onChangeText={setChatDraft}
          placeholder="Write a message…"
          placeholderTextColor="#8B9DB2"
          style={[styles.input, styles.multilineInput]}
          value={chatDraft}
        />
        <PrimaryButton
          label={isSendingChat ? 'Sending…' : 'Send message'}
          disabled={isSendingChat || !chatDraft.trim() || !chatThreadId}
          onPress={() => void sendChatMessage()}
        />
      </Shell>
    );
  }

  if (screen === 'supportChat') {
    return (
      <Shell toast={toast}>
        <View style={styles.profileTopBar}>
          <BackButton onPress={() => setScreen('support')} />
          <Text style={styles.pageTitleLeft}>GetBuy live chat</Text>
          <View />
        </View>
        <Text style={styles.pageDescriptionLeft}>
          {supportChatStatus === 'open'
            ? 'A customer service teammate can see and reply to this conversation.'
            : 'This conversation is closed. Start a new chat if you need more help.'}
        </Text>
        {supportChatError ? <Text style={styles.authError}>{supportChatError}</Text> : null}
        {isLoadingSupportChat ? <Text style={styles.emptyText}>Loading messages…</Text> : null}
        {!isLoadingSupportChat && supportChatMessages.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="chatbubbles-outline" size={40} /></View>
            <Text style={styles.emptyTitle}>How can we help?</Text>
            <Text style={styles.emptyText}>Ask a question or share an order number. The help assistant answers common questions and passes other requests to customer service.</Text>
          </View>
        ) : supportChatMessages.map((message) => (
          <View
            key={message.id}
            style={[
              styles.featureCard,
              { alignSelf: message.sender_type === 'customer' ? 'flex-end' : 'flex-start', maxWidth: '90%' },
            ]}
          >
            <Text style={styles.productStore}>
              {message.sender_type === 'customer' ? 'You' : message.sender_type === 'bot' ? 'GetBuy assistant' : 'Customer service'}
            </Text>
            <Text style={styles.productName}>{message.body}</Text>
            <Text style={styles.notificationTime}>{new Date(message.created_at).toLocaleString()}</Text>
          </View>
        ))}
        {supportChatStatus === 'open' ? (
          <>
            <TextInput
              accessibilityLabel="Live chat message"
              editable={!isSendingSupportChat}
              maxLength={2000}
              multiline
              onChangeText={setSupportChatDraft}
              placeholder="Write a message…"
              placeholderTextColor="#8B9DB2"
              style={[styles.input, styles.multilineInput]}
              value={supportChatDraft}
            />
            <PrimaryButton
              label={isSendingSupportChat ? 'Sending…' : 'Send message'}
              disabled={isSendingSupportChat || !supportChatDraft.trim() || !supportChatId}
              onPress={() => void sendSupportChatMessage()}
            />
          </>
        ) : (
          <PrimaryButton
            label={isLoadingSupportChat ? 'Starting…' : 'Start a new chat'}
            disabled={isLoadingSupportChat}
            onPress={() => void openSupportChat()}
          />
        )}
      </Shell>
    );
  }

  if (screen === 'saved') {
    return (
      <Shell>
        <BackButton onPress={() => setScreen('dashboard')} />
        <Text style={styles.pageTitleLeft}>Saved products</Text>
        <Text style={styles.pageDescriptionLeft}>Keep track of products you want to buy later.</Text>
        {saved.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="heart-outline" size={46} /></View>
            <Text style={styles.emptyTitle}>Nothing saved yet</Text>
            <Text style={styles.emptyText}>Tap the heart on a product to save it here.</Text>
            <PrimaryButton label="Browse products" onPress={() => setScreen('dashboard')} />
          </View>
        ) : saved.map((product) => (
          <View key={product.id ?? product.name} style={styles.productCard}>
            <Pressable onPress={() => openProductDetail(product, 'saved')} style={styles.productImage}><Ionicons color="#5C7FA9" name="leaf-outline" size={30} /></Pressable>
            <View style={styles.productCopy}><Text style={styles.productName}>{product.name}</Text><Text style={styles.productStore}>{product.store}</Text><Text style={styles.productPrice}>{product.price}</Text></View>
            <Pressable accessibilityLabel={product.isAvailable === false ? 'Product unavailable' : 'Add product to cart'} accessibilityRole="button" disabled={product.isAvailable === false} onPress={() => addToCart(product)} style={[styles.addButton, product.isAvailable === false && styles.addButtonDisabled]}><Ionicons color={product.isAvailable === false ? '#A8B5C4' : '#D5F0FF'} name={product.isAvailable === false ? 'remove' : 'add'} size={23} /></Pressable>
            <Pressable accessibilityLabel="Remove from saved products" accessibilityRole="button" onPress={() => toggleSavedProduct(product)} style={styles.saveButton}><Ionicons color="#143A73" name="heart" size={21} /></Pressable>
          </View>
        ))}
      </Shell>
    );
  }

  if (screen === 'orders') {
    return (
      <Shell toast={toast}>
        <BackButton onPress={goBack} />
        <Text style={styles.pageTitleLeft}>{role === 'admin' ? 'Marketplace orders' : 'Your orders'}</Text>
        <Text style={styles.pageDescriptionLeft}>{role === 'admin' ? 'Orders currently visible to your administrator account.' : 'Track orders placed from your account.'}</Text>
        {ordersError ? <Text style={styles.authError}>{ordersError}</Text> : null}
        {isLoadingOrders ? <Text style={styles.emptyText}>Loading orders…</Text> : null}
        {orders.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconWrap}><Ionicons color="#1B4D8F" name="receipt-outline" size={46} /></View>
            <Text style={styles.emptyTitle}>{isLoadingOrders ? 'Loading orders' : 'No orders yet'}</Text>
            {!isLoadingOrders ? <Text style={styles.emptyText}>Orders placed from this account will appear here.</Text> : null}
            {role === 'buyer' ? <PrimaryButton label="Start shopping" onPress={() => setScreen('dashboard')} /> : null}
          </View>
        ) : (
          <>
            {orders.map((order) => (
              <View key={order.id}>
                <Pressable onPress={() => { setPaymentCheckMessage(''); setSelectedOrder(order); setScreen('tracking'); }} style={styles.cartRow}>
                  <View style={styles.productCopy}>
                    <Text style={styles.productName}>Order #{order.id.slice(0, 6)}</Text>
                    <Text style={styles.productStore}>{order.items.length} items • {formatCurrency(order.total)}</Text>
                    <Text style={styles.productStore}>{order.deliveryAddress}</Text>
                    <Text style={styles.productStore}>Delivery · {order.deliveryDate} · {getDeliveryWindowLabel(order.deliverySlot)}</Text>
                    {order.promoCode ? <Text style={styles.productStore}>Promo {order.promoCode} · −{formatCurrency(order.promoDiscount)}</Text> : null}
                    {order.paymentMethod === 'monnify' ? <Text style={styles.productStore}>{order.paymentSimulated ? 'Test simulation' : 'Monnify payment'} · {order.paymentStatus.replace('_', ' ')}</Text> : null}
                    {refundRequests.filter((refund) => refund.order_id === order.dbId).slice(0, 1).map((refund) => (
                      <Text key={refund.id} style={styles.productStore}>Refund · {refund.status.replace('_', ' ')} · {getRefundNextStep(refund)}</Text>
                    ))}
                    {cancellationRequests.filter((request) => request.order_id === order.dbId && request.status === 'pending').slice(0, 1).map((request) => (
                      <Text key={request.id} style={styles.productStore}>Cancellation request · GetBuy support is reviewing it.</Text>
                    ))}
                    {order.buyerConfirmedAt ? <Text style={styles.productStore}>Delivery receipt confirmed</Text> : null}
                  </View>
                  <Text style={styles.statusText}>{order.status.replace('_', ' ')}</Text>
                </Pressable>
                {role === 'buyer' && order.deliveryFulfillments.length ? (
                  <View style={styles.featureCard}>
                    <Text style={styles.productName}>Pickup locations and fixed delivery fees</Text>
                    {order.deliveryFulfillments.map((fulfillment) => (
                      <View key={fulfillment.id} style={styles.deliveryFeeSummaryRow}>
                        <View style={styles.productCopy}>
                          <Text style={styles.productName}>{fulfillment.marketArea}</Text>
                          <Text style={styles.productStore}>
                            {fulfillment.riderName
                              ? `Rider · ${fulfillment.riderName} · ${fulfillment.status.replace(/_/g, ' ')}`
                              : fulfillment.status === 'approved'
                                ? order.paymentStatus === 'pending'
                                  ? `Fixed delivery fee · ${formatCurrency(fulfillment.offeredFee || fulfillment.recommendedFee)} · ready for payment`
                                  : 'Waiting for seller to prepare the order'
                                : fulfillment.status.replace(/_/g, ' ')}
                          </Text>
                        </View>
                        <Text style={styles.productPrice}>
                          {fulfillment.offeredFee === null
                            ? '—'
                            : formatCurrency(fulfillment.offeredFee)}
                        </Text>
                      </View>
                    ))}
                    {order.paymentStatus === 'pending'
                      && order.status === 'pending'
                      && order.deliveryFulfillments.every((fulfillment) =>
                        fulfillment.status === 'offered' || fulfillment.status === 'approved') ? (
                        <PrimaryButton
                          label={isSubmittingOrder
                            ? 'Starting secure payment…'
                            : order.paymentSimulated
                              ? 'Continue test payment'
                              : 'Pay securely'}
                          disabled={isSubmittingOrder}
                          onPress={() => void startOrderPayment(order)}
                        />
                      ) : null}
                  </View>
                ) : null}
                {role === 'buyer' && order.deliveryFulfillments.some((fulfillment) => fulfillment.riderId) ? (
                  order.deliveryFulfillments.filter((fulfillment) => fulfillment.riderId).map((fulfillment) => (
                    <SecondaryButton
                      key={`chat-${fulfillment.id}`}
                      label={`Chat with rider · ${fulfillment.marketArea}`}
                      onPress={() => void openOrderChat(order.dbId, fulfillment.riderId || undefined)}
                    />
                  ))
                ) : role === 'buyer' && order.assignedDeliveryId ? (
                  <SecondaryButton label="Chat with rider" onPress={() => void openOrderChat(order.dbId)} />
                ) : null}
                {role === 'buyer' ? <SecondaryButton label="Reorder these items" onPress={() => void reorderOrder(order)} /> : null}
              </View>
            ))}
            {role === 'buyer' ? <PrimaryButton label="Continue shopping" onPress={() => setScreen('dashboard')} /> : null}
          </>
        )}
      </Shell>
    );
  }

  if (screen === 'tracking' && selectedOrder) {
    return (
      <Shell toast={toast}>
        <BackButton onPress={() => setScreen('orders')} />
        <Text style={styles.pageTitleLeft}>Track your order</Text>
        <Text style={styles.pageDescriptionLeft}>Order #{selectedOrder.id.slice(0, 6)} · {selectedOrder.status.replace('_', ' ')}</Text>
        <View style={styles.featureCard}>
          <Text style={styles.productName}>Delivery · {selectedOrder.deliveryDate} · {getDeliveryWindowLabel(selectedOrder.deliverySlot)}</Text>
          {selectedOrder.promoCode ? <Text style={styles.productStore}>Promo {selectedOrder.promoCode} · {formatCurrency(selectedOrder.promoDiscount)} off</Text> : null}
          {selectedOrder.deliveryFulfillments.map((fulfillment) => (
            <View key={`tracking-fulfillment-${fulfillment.id}`}>
              <View style={styles.deliveryFeeSummaryRow}>
                <View style={styles.productCopy}>
                  <Text style={styles.productName}>{fulfillment.marketArea}</Text>
                  <Text style={styles.productStore}>
                    {fulfillment.riderName ? `Rider · ${fulfillment.riderName} · ` : ''}
                    {fulfillment.status.replace(/_/g, ' ')}
                  </Text>
                </View>
                <Text style={styles.productPrice}>
                  {formatCurrency(fulfillment.offeredFee ?? fulfillment.recommendedFee)}
                </Text>
              </View>
              {role === 'buyer' && fulfillment.status === 'out_for_delivery' ? (
                <View style={styles.featureCard}>
                  {buyerDeliveryOtps[fulfillment.id] ? (
                    <Text style={styles.orderStatusText}>
                      Handoff code · {buyerDeliveryOtps[fulfillment.id]}
                    </Text>
                  ) : (
                    <SecondaryButton
                      label={loadingBuyerDeliveryOtpId === fulfillment.id ? 'Loading code…' : 'Show rider handoff code'}
                      disabled={Boolean(loadingBuyerDeliveryOtpId)}
                      onPress={() => void revealBuyerDeliveryOtp(selectedOrder.dbId, fulfillment.id)}
                    />
                  )}
                  <Text style={styles.productStore}>Share this one-time code with the assigned rider only when your order is handed to you.</Text>
                </View>
              ) : null}
            </View>
          ))}
          {role === 'buyer' && selectedOrder.status === 'out_for_delivery' && selectedOrder.deliveryFulfillments.length === 0 ? (
            <View style={styles.featureCard}>
              {buyerDeliveryOtps[selectedOrder.dbId] ? (
                <Text style={styles.orderStatusText}>Handoff code · {buyerDeliveryOtps[selectedOrder.dbId]}</Text>
              ) : (
                <SecondaryButton
                  label={loadingBuyerDeliveryOtpId === selectedOrder.dbId ? 'Loading code…' : 'Show rider handoff code'}
                  disabled={Boolean(loadingBuyerDeliveryOtpId)}
                  onPress={() => void revealBuyerDeliveryOtp(selectedOrder.dbId, null)}
                />
              )}
              <Text style={styles.productStore}>Share this one-time code with the assigned rider only when your order is handed to you.</Text>
            </View>
          ) : null}
          {role === 'buyer' && selectedOrder.deliveryFulfillments.some((fulfillment) => fulfillment.riderId) ? (
            selectedOrder.deliveryFulfillments.filter((fulfillment) => fulfillment.riderId).map((fulfillment) => (
              <SecondaryButton
                key={`tracking-chat-${fulfillment.id}`}
                label={`Chat with rider · ${fulfillment.marketArea}`}
                onPress={() => void openOrderChat(selectedOrder.dbId, fulfillment.riderId || undefined)}
              />
            ))
          ) : role === 'buyer' && selectedOrder.assignedDeliveryId ? (
            <SecondaryButton label="Chat with rider" onPress={() => void openOrderChat(selectedOrder.dbId)} />
          ) : null}
          {role === 'buyer' && selectedOrder.status === 'out_for_delivery' && selectedOrder.deliveryFulfillments.some((fulfillment) => fulfillment.status === 'out_for_delivery') ? (
            selectedOrder.deliveryFulfillments.filter((fulfillment) => fulfillment.status === 'out_for_delivery').map((fulfillment) => (
              <SecondaryButton
                key={`tracking-call-${fulfillment.id}`}
                label={isCallingDeliveryContact ? 'Opening phone…' : `Call rider · ${fulfillment.marketArea}`}
                disabled={isCallingDeliveryContact}
                onPress={() => void callDeliveryContact(selectedOrder.dbId, selectedOrder.status, fulfillment.id)}
              />
            ))
          ) : role === 'buyer' && selectedOrder.status === 'out_for_delivery' ? (
            <SecondaryButton label={isCallingDeliveryContact ? 'Opening phone…' : 'Call assigned rider'} disabled={isCallingDeliveryContact} onPress={() => void callDeliveryContact(selectedOrder.dbId, selectedOrder.status)} />
          ) : null}
        </View>
        <View style={styles.trackingCard}>
          <View style={styles.productCopy}>
            {selectedOrder.items.map((item) => (
              <View key={`${item.orderItemId || item.id}-${item.name}`} style={styles.substitutionOfferCard}>
                <Text style={styles.productName}>{item.quantity} × {item.name}</Text>
                {item.blendingRequested ? (
                  <Text style={styles.substitutionOfferText}>
                    Blending requested · {formatCurrency(Number(item.blendingFeeApplied || 0))} per unit
                  </Text>
                ) : null}
                {item.blendingRequested && item.blendingNote ? (
                  <Text style={styles.substitutionOfferText}>Preparation note: {item.blendingNote}</Text>
                ) : null}
                {item.substitutionOffer ? (
                  item.substitutionOffer.status === 'pending' ? (
                    <View style={styles.substitutionBuyerOffer}>
                      <Text style={styles.substitutionOfferText}>
                        Seller suggests {item.substitutionOffer.quantity} × {item.substitutionOffer.product.name} at {formatCurrency(item.substitutionOffer.unitPrice)} per {item.substitutionOffer.product.unit || 'item'}.
                      </Text>
                      <Text style={styles.substitutionOfferText}>
                        {item.substitutionOffer.priceDifference > 0
                          ? `Additional payment · ${formatCurrency(item.substitutionOffer.priceDifference)}`
                          : item.substitutionOffer.priceDifference < 0
                            ? `Refund to you · ${formatCurrency(Math.abs(item.substitutionOffer.priceDifference))}`
                            : 'No price difference'}
                      </Text>
                      <View style={styles.substitutionResponseRow}>
                        <Pressable accessibilityRole="button" disabled={isSubmittingOrder} onPress={() => void respondToSubstitution(selectedOrder, item, true)} style={styles.substitutionAcceptButton}>
                          <Text style={styles.substitutionAcceptText}>Accept</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" disabled={isSubmittingOrder} onPress={() => void respondToSubstitution(selectedOrder, item, false)} style={styles.substitutionDeclineButton}>
                          <Text style={styles.substitutionDeclineText}>Decline</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : item.substitutionOffer.status === 'pending_payment' ? (
                    <View>
                      <Text style={styles.substitutionOfferText}>
                        You approved the change. The seller is waiting for the additional {formatCurrency(item.substitutionOffer.priceDifference)} payment.
                      </Text>
                      {item.substitutionOffer.paymentId ? (
                        <SecondaryButton
                          label={isSubmittingOrder ? 'Opening Monnify…' : 'Pay price difference'}
                          disabled={isSubmittingOrder}
                          onPress={() => void startAdjustmentPayment(selectedOrder, item.substitutionOffer!.paymentId!)}
                        />
                      ) : null}
                    </View>
                  ) : item.substitutionOffer.status === 'refund_pending' ? (
                    <Text style={styles.substitutionOfferText}>
                      You approved the change. GetBuy support is processing the {formatCurrency(Math.abs(item.substitutionOffer.priceDifference))} refund before the seller continues.
                    </Text>
                  ) : item.substitutionOffer.status === 'accepted'
                    ? <Text style={styles.substitutionOfferText}>{getAcceptedSubstitutionMessage(selectedOrder, item)}</Text>
                    : <Text style={styles.substitutionOfferText}>You declined the suggested replacement.</Text>
                ) : null}
              </View>
            ))}
            <Text style={styles.productStore}>Total {formatCurrency(selectedOrder.total)}</Text>
          </View>
          <Text style={styles.statusText}>{selectedOrder.status.replace('_', ' ')}</Text>
        </View>
        <View style={styles.timeline}>
          <TimelineStep title="Order placed" detail="Order received" complete />
          <TimelineStep title="Accepted / preparing" detail="Seller is processing your order" complete={['accepted', 'preparing', 'ready', 'out_for_delivery', 'completed'].includes(selectedOrder.status)} />
          <TimelineStep title="Ready / out for delivery" detail="Ready for handover or on its way" complete={['ready', 'out_for_delivery', 'completed'].includes(selectedOrder.status)} />
          <TimelineStep title="Completed" detail={selectedOrder.status === 'completed' ? 'Order completed' : 'Not completed yet'} complete={selectedOrder.status === 'completed'} />
        </View>
        <View style={styles.deliveryAddress}>
          <Text style={styles.profileLabel}>Delivering to</Text>
          <Text style={styles.profileValue}>{selectedOrder.deliveryAddress}</Text>
        </View>
        <View style={styles.deliveryAddress}>
          <Text style={styles.profileLabel}>Payment</Text>
          <Text style={styles.profileValue}>{selectedOrder.paymentMethod === 'monnify'
            ? `${selectedOrder.paymentSimulated ? 'Test simulation' : 'Monnify'} · ${selectedOrder.paymentStatus.replace('_', ' ')}`
            : 'Cash on delivery'}</Text>
        </View>
        {selectedOrder.deliveryProofUrl ? (
          <View style={styles.deliveryAddress}>
            <Text style={styles.profileLabel}>Delivery photo proof</Text>
            <Image accessibilityLabel="Photo proof of delivery" source={{ uri: selectedOrder.deliveryProofUrl }} style={styles.deliveryProofImage} />
          </View>
        ) : selectedOrder.status === 'completed' ? (
          <Text style={styles.deliveryEmptyText}>No delivery photo was attached to this order.</Text>
        ) : null}
        {selectedOrder.paymentSimulated && selectedOrder.paymentStatus === 'pending'
          && selectedOrder.deliveryFulfillments.length > 0
          && selectedOrder.deliveryFulfillments.every((fulfillment) => fulfillment.status === 'approved') ? (
          <View>
            <Text style={styles.deliveryEmptyText}>Test mode only—these buttons do not move money or contact Monnify.</Text>
            <PrimaryButton label={isCheckingPayment ? 'Recording test result…' : 'Simulate successful payment'} disabled={isCheckingPayment} onPress={() => void recordPaymentSimulation(selectedOrder, 'success')} />
            <SecondaryButton label="Simulate unsuccessful payment" disabled={isCheckingPayment} onPress={() => void recordPaymentSimulation(selectedOrder, 'failure')} />
          </View>
        ) : null}
        {selectedOrder.paymentMethod === 'monnify' && !selectedOrder.paymentSimulated && selectedOrder.paymentStatus !== 'paid' ? (
          <>
            <Text style={styles.deliveryEmptyText}>Payment is not verified yet. The seller and rider cannot begin this order until Monnify confirms it.</Text>
            <SecondaryButton label={isCheckingPayment ? 'Checking payment…' : 'Check Monnify payment'} disabled={isCheckingPayment} onPress={() => void checkMonnifyPayment(selectedOrder)} />
          </>
        ) : null}
        {paymentCheckMessage ? <Text style={styles.deliveryEmptyText}>{paymentCheckMessage}</Text> : null}
        {role === 'buyer' && ['pending', 'accepted', 'preparing'].includes(selectedOrder.status) ? (
          <View style={styles.featureCard}>
            <Text style={styles.productName}>Need to cancel this order?</Text>
            <Text style={styles.productStore}>Orders cancel automatically before seller acceptance. Later requests are reviewed by GetBuy support.</Text>
            {cancellationRequests.some((request) => request.order_id === selectedOrder.dbId && request.status === 'pending') ? (
              <Text style={styles.dashboardNotice}>Your cancellation request is with GetBuy support for review. No further action is needed while it is pending.</Text>
            ) : (
              <>
                <Field
                  label="Reason for cancellation"
                  value={cancellationReasons[selectedOrder.id] || ''}
                  onChangeText={(value) => setCancellationReasons((current) => ({ ...current, [selectedOrder.id]: value }))}
                  placeholder="Tell us why you need to cancel"
                />
                <SecondaryButton
                  label={isRequestingCancellation ? 'Sending request…' : 'Request cancellation'}
                  disabled={isRequestingCancellation || (cancellationReasons[selectedOrder.id]?.trim().length || 0) < 5}
                  onPress={() => void requestOrderCancellation(selectedOrder)}
                />
              </>
            )}
          </View>
        ) : null}
        {role === 'buyer' && ['ready', 'out_for_delivery'].includes(selectedOrder.status) ? (
          <View style={styles.featureCard}>
            <Text style={styles.productName}>Cancellation is no longer available automatically</Text>
            <Text style={styles.productStore}>This order has already been prepared or dispatched. Use GetBuy support from the Help section if you need assistance.</Text>
          </View>
        ) : null}
        {refundRequests.filter((refund) => refund.order_id === selectedOrder.dbId).slice(0, 1).map((refund) => (
          <View key={refund.id} style={styles.featureCard}>
            <Text style={styles.productName}>Refund status · {refund.status.replace('_', ' ')}</Text>
            <Text style={styles.productStore}>{getRefundNextStep(refund)}</Text>
            {refund.admin_note ? <Text style={styles.productStore}>Support update · {refund.admin_note}</Text> : null}
          </View>
        ))}
        {cancellationRequests.find((request) => request.order_id === selectedOrder.dbId && request.status !== 'pending') ? (
          <View style={styles.featureCard}>
            <Text style={styles.productName}>Cancellation · {cancellationRequests.find((request) => request.order_id === selectedOrder.dbId && request.status !== 'pending')?.status}</Text>
            <Text style={styles.productStore}>{cancellationRequests.find((request) => request.order_id === selectedOrder.dbId && request.status !== 'pending')?.admin_note || 'Your order cancellation request has been reviewed.'}</Text>
          </View>
        ) : null}
        {dashboardNotice ? <Text style={styles.dashboardNotice}>{dashboardNotice}</Text> : null}
        {selectedOrder.status === 'completed' && !selectedOrder.buyerConfirmedAt
          && (selectedOrder.paymentMethod !== 'monnify' || selectedOrder.paymentStatus === 'paid') ? (
          <PrimaryButton label={isConfirmingReceived ? 'Confirming…' : 'Confirm I received this order'} disabled={isConfirmingReceived} onPress={() => void confirmOrderReceived(selectedOrder)} />
        ) : null}
        {selectedOrder.buyerConfirmedAt ? <Text style={styles.dashboardNotice}>Receipt confirmed. Seller and rider payouts can now be processed.</Text> : null}
        {role === 'buyer' && selectedOrder.status === 'completed' && selectedOrder.buyerConfirmedAt ? (
          <View style={styles.orderFeatureSection}>
            <Text style={styles.dashboardSectionTitle}>Rate your stores</Text>
            {[...new Map(selectedOrder.items.filter((item) => item.storeId).map((item) => [item.storeId!, item.store])).entries()].map(([storeId, storeName]) => {
              const savedReview = selectedOrder.reviews.find((review) => review.storeId === storeId);
              const key = `${selectedOrder.id}:${storeId}`;
              const draft = reviewDrafts[key] || { rating: savedReview?.rating || 5, review: savedReview?.review || '' };
              return (
                <View key={storeId} style={styles.featureCard}>
                  <Text style={styles.productName}>{storeName}</Text>
                  <View style={styles.ratingChoices}>
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <Pressable
                        accessibilityLabel={`Rate ${rating} out of 5`}
                        accessibilityRole="button"
                        key={rating}
                        onPress={() => setReviewDrafts((current) => ({ ...current, [key]: { ...draft, rating } }))}
                        style={[styles.ratingChoice, rating <= draft.rating && styles.ratingChoiceSelected]}
                      >
                        <Text style={[styles.ratingChoiceText, rating <= draft.rating && styles.ratingChoiceTextSelected]}>★</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Field
                    label="Review (optional)"
                    value={draft.review}
                    onChangeText={(review) => setReviewDrafts((current) => ({ ...current, [key]: { ...draft, review } }))}
                    placeholder="Share a few words about this store"
                    multiline
                  />
                  <PrimaryButton
                    label={submittingReviewKey === key ? 'Saving review…' : savedReview ? 'Update review' : 'Submit review'}
                    disabled={Boolean(submittingReviewKey)}
                    onPress={() => void submitStoreReview(selectedOrder, storeId)}
                  />
                </View>
              );
            })}
            <Text style={styles.dashboardSectionTitle}>Rate your products</Text>
            {selectedOrder.items.filter((item) => item.orderItemId).map((item) => {
              const savedReview = selectedOrder.productReviews.find((review) => review.orderItemId === item.orderItemId);
              const key = `${selectedOrder.id}:${item.orderItemId}`;
              const draft = reviewDrafts[key] || { rating: savedReview?.rating || 5, review: savedReview?.review || '' };
              return (
                <View key={item.orderItemId} style={styles.featureCard}>
                  <Text style={styles.productName}>{item.name}</Text>
                  <View style={styles.ratingChoices}>
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <Pressable
                        accessibilityLabel={`Rate ${item.name} ${rating} out of 5`}
                        accessibilityRole="button"
                        key={rating}
                        onPress={() => setReviewDrafts((current) => ({ ...current, [key]: { ...draft, rating } }))}
                        style={[styles.ratingChoice, rating <= draft.rating && styles.ratingChoiceSelected]}
                      >
                        <Text style={[styles.ratingChoiceText, rating <= draft.rating && styles.ratingChoiceTextSelected]}>★</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Field
                    label="Product review (optional)"
                    value={draft.review}
                    onChangeText={(review) => setReviewDrafts((current) => ({ ...current, [key]: { ...draft, review } }))}
                    placeholder="Share a few words about this product"
                    multiline
                  />
                  <PrimaryButton
                    label={submittingReviewKey === key ? 'Saving review…' : savedReview ? 'Update review' : 'Submit review'}
                    disabled={Boolean(submittingReviewKey)}
                    onPress={() => void submitProductReview(selectedOrder, item)}
                  />
                </View>
              );
            })}
            {selectedOrder.assignedDeliveryId ? (() => {
              const key = `${selectedOrder.id}:rider`;
              const savedReview = selectedOrder.riderReview;
              const draft = reviewDrafts[key] || { rating: savedReview?.rating || 5, review: savedReview?.review || '' };
              return (
                <View style={styles.featureCard}>
                  <Text style={styles.productName}>Your delivery rider</Text>
                  <View style={styles.ratingChoices}>
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <Pressable
                        accessibilityLabel={`Rate rider ${rating} out of 5`}
                        accessibilityRole="button"
                        key={rating}
                        onPress={() => setReviewDrafts((current) => ({ ...current, [key]: { ...draft, rating } }))}
                        style={[styles.ratingChoice, rating <= draft.rating && styles.ratingChoiceSelected]}
                      >
                        <Text style={[styles.ratingChoiceText, rating <= draft.rating && styles.ratingChoiceTextSelected]}>★</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Field
                    label="Rider review (optional)"
                    value={draft.review}
                    onChangeText={(review) => setReviewDrafts((current) => ({ ...current, [key]: { ...draft, review } }))}
                    placeholder="Share a few words about your delivery"
                    multiline
                  />
                  <PrimaryButton
                    label={submittingReviewKey === key ? 'Saving rating…' : savedReview ? 'Update rider rating' : 'Submit rider rating'}
                    disabled={Boolean(submittingReviewKey)}
                    onPress={() => void submitRiderReview(selectedOrder)}
                  />
                </View>
              );
            })() : null}
          </View>
        ) : null}
        {role === 'buyer' ? (
          <View style={styles.orderFeatureSection}>
            <Text style={styles.dashboardSectionTitle}>Order issue reports</Text>
            {selectedOrder.issues.map((issue) => (
              <View key={issue.id} style={styles.featureCard}>
                <Text style={styles.productName}>{issue.issueType.replaceAll('_', ' ')} · {issue.status.replaceAll('_', ' ')}</Text>
                <Text style={styles.productStore}>{issue.description}</Text>
                {issue.adminNote ? <Text style={styles.dashboardNotice}>Support: {issue.adminNote}</Text> : null}
              </View>
            ))}
            {selectedOrder.status !== 'cancelled' ? (
              <View style={styles.featureCard}>
                <Text style={styles.productStore}>Tell GetBuy support what went wrong with this order.</Text>
                <View style={styles.issueTypeChoices}>
                  {[
                    ['missing_item', 'Missing item'],
                    ['damaged_item', 'Damaged'],
                    ['late_delivery', 'Late delivery'],
                    ['payment', 'Payment'],
                    ['other', 'Other'],
                  ].map(([value, label]) => (
                    <Pressable
                      accessibilityRole="button"
                      key={value}
                      onPress={() => setIssueType(value)}
                      style={[styles.issueTypeChoice, issueType === value && styles.issueTypeChoiceSelected]}
                    >
                      <Text style={[styles.issueTypeChoiceText, issueType === value && styles.issueTypeChoiceTextSelected]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                <Field label="Details" value={issueDescription} onChangeText={setIssueDescription} placeholder="Describe the issue (at least 5 characters)" multiline />
                <PrimaryButton
                  label={isSubmittingIssue ? 'Sending report…' : 'Send issue report'}
                  disabled={isSubmittingIssue || issueDescription.trim().length < 5}
                  onPress={() => void submitOrderIssue(selectedOrder)}
                />
              </View>
            ) : null}
          </View>
        ) : null}
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        {selectedOrder.status === 'out_for_delivery' ? (
          <View style={styles.riderMapCard}>
            <Text style={styles.deliveryCheckTitle}>Live rider location</Text>
            {riderLocation ? (
              <>
                <RiderMap
                  destination={typeof selectedOrder.deliveryLatitude === 'number'
                    && typeof selectedOrder.deliveryLongitude === 'number'
                    ? {
                      latitude: selectedOrder.deliveryLatitude,
                      longitude: selectedOrder.deliveryLongitude,
                    }
                    : null}
                  location={riderLocation}
                />
                <Text style={styles.riderMapUpdated}>
                  Updated {new Date(riderLocation.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  {typeof riderLocation.accuracy === 'number' ? ` · GPS accuracy ±${Math.round(riderLocation.accuracy)} m` : ''}
                </Text>
              </>
            ) : (
              <Text style={styles.deliveryEmptyText}>Waiting for the rider’s first location update. The map will appear when location sharing is available.</Text>
            )}
            <Text style={styles.riderMapPrivacy}>
              Rider location is shared only during an active assigned delivery. The destination pin appears when the address was selected from Google Maps. Map tiles by OpenStreetMap.
            </Text>
          </View>
        ) : null}
        <SecondaryButton label="Contact support" onPress={() => setScreen('support')} />
      </Shell>
    );
  }

  if (screen === 'support') {
    const canStartSupportChat = role === 'buyer' && Boolean(currentUserId) && !isGuestBrowsing;

    return (
      <Shell>
        <BackButton onPress={() => setScreen('tracking')} />
        <Text style={styles.pageTitleLeft}>How can we help?</Text>
        <Text style={styles.pageDescriptionLeft}>Contact GetBuy or find answers to common order questions.</Text>
        {supportChatError ? <Text style={styles.authError}>{supportChatError}</Text> : null}
        <Text style={styles.dashboardSectionTitle}>Contact GetBuy</Text>
        <View style={styles.supportOptions}>
          <View style={styles.supportOption}>
            <View style={styles.supportIcon}><Ionicons color="#143A73" name="location-outline" size={19} /></View>
            <View style={styles.productCopy}>
              <Text style={styles.productName}>Business address</Text>
              <Text style={styles.productStore}>{SUPPORT_ADDRESS}</Text>
            </View>
          </View>
          <Pressable accessibilityRole="link" onPress={callSupport} style={styles.supportOption}>
            <View style={styles.supportIcon}><Ionicons color="#143A73" name="call-outline" size={19} /></View>
            <View style={styles.productCopy}>
              <Text style={styles.productName}>Call GetBuy support</Text>
              <Text style={styles.productStore}>{SUPPORT_PHONE}</Text>
            </View>
            <Ionicons color="#143A73" name="arrow-forward" size={19} />
          </Pressable>
          <Pressable accessibilityRole="link" onPress={contactSupport} style={styles.supportOption}>
            <View style={styles.supportIcon}><Ionicons color="#143A73" name="mail-outline" size={19} /></View>
            <View style={styles.productCopy}>
              <Text style={styles.productName}>Email GetBuy support</Text>
              <Text style={styles.productStore}>{SUPPORT_EMAIL}</Text>
            </View>
            <Ionicons color="#143A73" name="arrow-forward" size={19} />
          </Pressable>
        </View>
        <Text style={styles.dashboardSectionTitle}>Live support</Text>
        <View style={styles.supportOptions}>
          <Pressable
            accessibilityRole="button"
            disabled={isLoadingSupportChat}
            onPress={() => {
              if (canStartSupportChat) {
                void openSupportChat();
                return;
              }
              if (!currentUserId || isGuestBrowsing) {
                setRole('buyer');
                setIsGuestBrowsing(false);
                setAuthError('Sign in with a buyer account to start a live chat.');
                setScreen('signin');
                return;
              }
              setSupportChatError('Live chat is available to buyer accounts. Please email support for seller or delivery help.');
            }}
            style={styles.supportOption}
          >
            <View style={styles.supportIcon}><Ionicons color="#143A73" name="chatbubbles-outline" size={19} /></View>
            <View style={styles.productCopy}>
              <Text style={styles.productName}>
                {isLoadingSupportChat
                  ? 'Opening live chat…'
                  : canStartSupportChat
                    ? 'Chat with customer service'
                    : role === 'buyer'
                      ? 'Sign in to chat with customer service'
                      : 'Live chat for buyer accounts'}
              </Text>
              <Text style={styles.productStore}>
                {canStartSupportChat
                  ? 'Get quick FAQ help or talk to our team'
                  : role === 'buyer'
                    ? 'Sign in with a buyer account to start a chat'
                    : 'Email support is available for seller and delivery accounts'}
              </Text>
            </View>
            <Ionicons color="#143A73" name="arrow-forward" size={19} />
          </Pressable>
        </View>
        <Text style={styles.dashboardSectionTitle}>Popular questions</Text>
        {['Where is my order?', 'How do I change my delivery address?', 'What is the refund policy?'].map((question) => (
          <View key={question}>
            <Pressable onPress={() => setExpandedSupportQuestion(expandedSupportQuestion === question ? null : question)} style={styles.questionRow}>
              <Text style={styles.questionText}>{question}</Text>
              <Ionicons color="#143A73" name={expandedSupportQuestion === question ? 'remove' : 'add'} size={21} />
            </Pressable>
            {expandedSupportQuestion === question ? (
              <Text style={styles.orderSummaryText}>
                {question === 'Where is my order?'
                  ? 'Open Orders from the marketplace menu to see the latest status provided by the seller or delivery partner.'
                  : question === 'How do I change my delivery address?'
                    ? 'Update your saved address in your profile before placing an order. An address on an existing order cannot be changed in the app.'
                    : 'Refund handling is not configured in this app. Contact the marketplace owner for refund assistance.'}
              </Text>
            ) : null}
          </View>
        ))}
      </Shell>
    );
  }

  return (
    <Shell>
      <BackButton onPress={goBack} />
      <View style={styles.centerContent}>
        <View style={styles.successMark}><Ionicons color="#143A73" name="checkmark" size={42} /></View>
        <Text style={styles.pageTitle}>You’re ready to go</Text>
        <Text style={styles.pageDescription}>Your getBuy account has been set up successfully.</Text>
        <PrimaryButton
          label={role === 'buyer' ? 'Browse marketplace' : role === 'seller' ? 'View store dashboard' : role === 'delivery' ? 'View delivery dashboard' : 'Continue'}
          onPress={() => setScreen(role === 'buyer' ? 'dashboard' : role === 'seller' ? 'sellerDashboard' : role === 'delivery' ? 'deliveryDashboard' : 'adminSetup')}
        />
      </View>
    </Shell>
  );
}

function Shell({ children, footer, toast, hideNavigation = false }: { children: React.ReactNode; footer?: React.ReactNode; toast?: string; hideNavigation?: boolean }) {
  const { isDark } = useAppTheme();
  const entrance = useRef(new Animated.Value(0)).current;
  const { width: windowWidth } = useWindowDimensions();
  const navigation = useSyncExternalStore(subscribeToAppNavigation, getAppNavigationSnapshot, getAppNavigationSnapshot);
  const isShoppingFlow = navigation?.screen === 'cart'
    || navigation?.screen === 'checkout'
    || navigation?.screen === 'orderSuccess';

  useEffect(() => {
    Animated.timing(entrance, {
      toValue: 1,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [entrance]);

  const tabs = !hideNavigation && navigation && navigation.role && navigation.role !== 'admin' && !screensWithoutNavigation.includes(navigation.screen)
    ? getNavigationTabs(navigation)
    : null;

  return (
    <SafeAreaView style={[styles.safeArea, isShoppingFlow && styles.shoppingSafeArea]} edges={['top', 'bottom']}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardAvoidingView}
      >
        <Animated.View
          style={[
            styles.screenTransition,
            {
              opacity: entrance,
              transform: [{
                translateX: entrance.interpolate({
                  inputRange: [0, 1],
                  outputRange: [Platform.OS === 'ios' ? 18 : 8, 0],
                }),
              }],
            },
          ]}
        >
          <ScrollView
            contentContainerStyle={[
              styles.container,
              isShoppingFlow && styles.shoppingContainer,
              Platform.OS === 'web' && styles.webContainer,
              Platform.OS === 'web' && windowWidth < 420 && styles.webContainerCompact,
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          >
            {children}
          </ScrollView>
          {Platform.OS === 'web' ? (
            <Text accessibilityRole="contentinfo" style={styles.ownershipFooter}>
              GETBUY POWERED BY STRATOS LIMITED.
            </Text>
          ) : null}
          {toast ? (
            <View accessibilityLiveRegion="polite" pointerEvents="none" style={styles.toast}>
              <Text style={styles.toastText}>{toast}</Text>
            </View>
          ) : null}
          {isShoppingFlow ? footer : null}
          {tabs && navigation ? (
            <View accessibilityRole="tablist" style={styles.bottomNavigation}>
              {tabs.map((tab) => (
                <Pressable
                  accessibilityLabel={tab.label === 'Cart' && navigation.cartCount > 0 ? `${tab.label}, ${navigation.cartCount} items` : tab.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: tab.active }}
                  key={tab.label}
                  onPress={() => navigation.navigate(tab.destination)}
                  style={styles.bottomNavigationItem}
                >
                  <View style={styles.bottomNavigationIconWrap}>
                    <Ionicons color={tab.active ? '#0F3D6E' : '#71839A'} name={tab.icon} size={21} />
                    {tab.destination === 'cart' && navigation.cartCount > 0 ? (
                      <View style={styles.bottomNavigationBadge}>
                        <Text style={styles.bottomNavigationBadgeText}>{navigation.cartCount > 9 ? '9+' : navigation.cartCount}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.bottomNavigationLabel, tab.active && styles.bottomNavigationLabelActive]}>{tab.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : !isShoppingFlow ? footer : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const systemColorScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const preferenceChanged = useRef(false);
  const isDark = preference === 'system' ? systemColorScheme === 'dark' : preference === 'dark';
  const themeStyles = useMemo(() => createAppStyles(isDark), [isDark]);
  styles = themeStyles;

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_PREFERENCE_STORAGE_KEY).then((storedPreference) => {
      if (!active || preferenceChanged.current) return;
      if (storedPreference === 'system' || storedPreference === 'light' || storedPreference === 'dark') {
        setPreferenceState(storedPreference);
      }
    }).catch((error: unknown) => {
      console.error('Unable to load the saved theme preference.', error);
    });
    return () => {
      active = false;
    };
  }, []);

  const setPreference = async (nextPreference: ThemePreference) => {
    const previousPreference = preference;
    preferenceChanged.current = true;
    setPreferenceState(nextPreference);
    try {
      await AsyncStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, nextPreference);
    } catch (error) {
      setPreferenceState(previousPreference);
      throw error;
    }
  };
  const theme = useMemo(() => ({
    styles: themeStyles,
    isDark,
    preference,
    setPreference,
  }), [themeStyles, isDark, preference]);

  return <AppThemeContext.Provider value={theme}>{children}</AppThemeContext.Provider>;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppThemeProvider>
        <AppContent />
      </AppThemeProvider>
    </SafeAreaProvider>
  );
}

function FormShell({ title, description, onBack, children, footer, hideHeader = false }: { title: string; description: string; onBack: () => void; children: React.ReactNode; footer?: React.ReactNode; hideHeader?: boolean }) {
  return (
    <Shell footer={footer}>
      {!hideHeader && <BackButton onPress={onBack} />}
      {!hideHeader && <View style={styles.formHeader}><Text style={styles.pageTitle}>{title}</Text><Text style={styles.pageDescription}>{description}</Text></View>}
      <View style={styles.form}>{children}</View>
    </Shell>
  );
}

function BrandMark() {
  return <Image accessibilityLabel="GetBuy" resizeMode="contain" source={require('./assets/getbuy-logo.png')} style={styles.brandMark} />;
}

function LogoLockup({ light = false, compact = false }: { light?: boolean; green?: boolean; compact?: boolean }) {
  return (
    <Image
      accessibilityLabel="GetBuy"
      resizeMode="contain"
      source={light ? require('./assets/getbuy-logo-inverse.png') : require('./assets/getbuy-logo.png')}
      style={compact ? styles.logoLockupCompact : styles.logoLockup}
    />
  );
}

function SplashScreen() {
  return (
    <SafeAreaView style={styles.splash} edges={['top', 'bottom']}>
      <StatusBar style="light" />
      <View style={styles.splashContent}>
        <LogoLockup light />
        <Text style={styles.splashTagline}>Fresh from your neighbourhood.</Text>
      </View>
    </SafeAreaView>
  );
}

function BackButton({ onPress }: { onPress: () => void }) {
  return <Pressable accessibilityLabel="Go back" accessibilityRole="button" onPress={onPress} style={styles.backButton}><Ionicons color="#1D4E89" name="arrow-back" size={25} /></Pressable>;
}

function Pressable({ style, ...props }: PressableProps) {
  return (
    <NativePressable
      {...props}
      style={(state) => [
        state.pressed && styles.pressablePressed,
        typeof style === 'function' ? style(state) : style,
      ]}
    />
  );
}

function CodeSentNotice({ message }: { message: string }) {
  const entrance = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    entrance.setValue(0);
    const animation = Animated.spring(entrance, {
      toValue: 1,
      useNativeDriver: true,
      speed: 18,
      bounciness: 7,
    });
    animation.start();
    return () => animation.stop();
  }, [entrance, message]);

  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      style={[
        styles.codeSentCard,
        {
          opacity: entrance,
          transform: [{ scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }],
        },
      ]}
    >
      <Ionicons color="#368544" name="checkmark-circle" size={25} />
      <Text style={styles.codeSentText}>{message}</Text>
    </Animated.View>
  );
}

function OtpCodeInput({
  accessibilityLabel,
  onChangeText,
  value,
}: {
  accessibilityLabel: string;
  onChangeText: (value: string) => void;
  value: string;
}) {
  const inputRef = useRef<React.ElementRef<typeof TextInput> | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const previousValue = useRef(value);
  const cursorOpacity = useRef(new Animated.Value(0)).current;
  const digitScales = useRef(
    Array.from({ length: EMAIL_OTP_MAX_LENGTH }, () => new Animated.Value(1)),
  ).current;

  useEffect(() => {
    const changedDigits = Array.from({ length: EMAIL_OTP_MAX_LENGTH }, (_, index) => index)
      .filter((index) => value[index] && value[index] !== previousValue.current[index]);
    previousValue.current = value;

    if (changedDigits.length === 0) return;

    const animation = Animated.stagger(
      35,
      changedDigits.map((index) => Animated.sequence([
        Animated.timing(digitScales[index], { toValue: 1.12, duration: 90, useNativeDriver: true }),
        Animated.spring(digitScales[index], { toValue: 1, speed: 28, bounciness: 6, useNativeDriver: true }),
      ])),
    );
    animation.start();
    return () => animation.stop();
  }, [digitScales, value]);

  useEffect(() => {
    if (!isFocused || value.length >= EMAIL_OTP_MAX_LENGTH) {
      cursorOpacity.setValue(0);
      return;
    }

    cursorOpacity.setValue(1);
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(cursorOpacity, { toValue: 0, duration: 450, useNativeDriver: true }),
      Animated.timing(cursorOpacity, { toValue: 1, duration: 450, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [cursorOpacity, isFocused, value.length]);

  return (
    <Pressable
      accessible={false}
      onPress={() => inputRef.current?.focus()}
      style={styles.otpInputRow}
    >
      {Array.from({ length: EMAIL_OTP_MAX_LENGTH }, (_, index) => {
        const isActive = isFocused && index === value.length && value.length < EMAIL_OTP_MAX_LENGTH;
        const digit = value[index];

        return (
          <Animated.View
            key={index}
            style={[
              styles.otpDigitCell,
              digit && styles.otpDigitCellFilled,
              isActive && styles.otpDigitCellActive,
              { transform: [{ scale: digitScales[index] }] },
            ]}
          >
            {digit ? <Text style={styles.otpDigitText}>{digit}</Text> : null}
            {isActive ? <Animated.View style={[styles.otpCursor, { opacity: cursorOpacity }]} /> : null}
          </Animated.View>
        );
      })}
      <TextInput
        ref={inputRef}
        accessibilityHint="Enter the code from your email."
        accessibilityLabel={accessibilityLabel}
        autoComplete="one-time-code"
        caretHidden
        keyboardType="number-pad"
        maxLength={EMAIL_OTP_MAX_LENGTH}
        onBlur={() => setIsFocused(false)}
        onChangeText={(code) => onChangeText(code.replace(/\D/g, '').slice(0, EMAIL_OTP_MAX_LENGTH))}
        onFocus={() => setIsFocused(true)}
        selectionColor="transparent"
        style={styles.otpHiddenInput}
        textContentType="oneTimeCode"
        value={value}
      />
    </Pressable>
  );
}

function RoleCard({ icon, title, description, selected, onPress }: { icon: string; title: string; description: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.roleCard, selected && styles.selectedCard, pressed && styles.pressedCard]}><View style={styles.iconCircle}><Text style={styles.iconText}>{icon}</Text></View><View style={styles.roleCopy}><Text style={styles.roleTitle}>{title}</Text><Text style={styles.roleDescription}>{description}</Text></View><View style={[styles.radio, selected && styles.radioSelected]}>{selected && <View style={styles.radioDot} />}</View></Pressable>;
}

function PrimaryButton({ label, onPress, disabled = false, loading = false }: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.primaryButton, disabled && styles.disabledButton, pressed && !disabled && styles.pressedButton]}
    >
      {loading ? <ActivityIndicator color="#FFF" size="small" style={styles.primaryButtonSpinner} /> : null}
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.secondaryButton, disabled && styles.disabledButton, pressed && !disabled && styles.pressedButton]}><Text style={styles.secondaryText}>{label}</Text></Pressable>;
}

function NotificationButton({ unreadCount, onPress }: { unreadCount: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
      accessibilityRole="button"
      onPress={onPress}
      style={styles.notificationButton}
    >
      <Ionicons color="#143A73" name="notifications-outline" size={23} />
      {unreadCount > 0 ? (
        <View style={styles.notificationBadge}>
          <Text style={styles.notificationBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Field({ label, value, onChangeText, placeholder, secureTextEntry, keyboardType, autoCapitalize = 'none', multiline, invalid = false }: { label: string; value: string; onChangeText: (value: string) => void; placeholder: string; secureTextEntry?: boolean; keyboardType?: 'email-address' | 'decimal-pad' | 'numeric' | 'phone-pad' | 'default'; autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters'; multiline?: boolean; invalid?: boolean }) {
  return <View style={styles.field}><Text style={[styles.fieldLabel, invalid && styles.fieldLabelError]}>{label}</Text><TextInput autoCapitalize={autoCapitalize} keyboardType={keyboardType} multiline={multiline} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#8B9DB2" secureTextEntry={secureTextEntry} style={[styles.input, multiline && styles.multilineInput, invalid && styles.inputError]} value={value} /></View>;
}

function PasswordField({ label, value, onChangeText, placeholder, secureTextEntry, onToggleVisibility, invalid = false, autoComplete }: { label: string; value: string; placeholder: string; secureTextEntry: boolean; onToggleVisibility: () => void; onChangeText: (value: string) => void; invalid?: boolean; autoComplete?: 'current-password' | 'new-password' }) {
  const visibilityLabel = `${secureTextEntry ? 'Show' : 'Hide'} ${label.toLowerCase()}`;
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, invalid && styles.fieldLabelError]}>{label}</Text>
      <View style={[styles.passwordFieldRow, invalid && styles.passwordFieldRowError]}>
        <TextInput
          autoCapitalize="none"
          autoComplete={autoComplete}
          autoCorrect={false}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#8B9DB2"
          secureTextEntry={secureTextEntry}
          style={[styles.input, styles.passwordFieldInput]}
          textContentType={autoComplete === 'new-password' ? 'newPassword' : 'password'}
          value={value}
        />
        <Pressable
          accessibilityLabel={visibilityLabel}
          accessibilityRole="button"
          onPress={onToggleVisibility}
          style={styles.passwordVisibilityButton}
        >
          <Ionicons color="#143A73" name={secureTextEntry ? 'eye-outline' : 'eye-off-outline'} size={21} />
        </Pressable>
      </View>
    </View>
  );
}

function Terms({ onOpen }: { onOpen: () => void }) {
  return (
    <Text style={styles.terms}>
      By continuing, you agree to our{' '}
      <Text accessibilityRole="link" onPress={onOpen} style={styles.termsLink}>Terms and Conditions</Text>.
    </Text>
  );
}

function BuyerTabBar({ active, cartCount, savedCount, orderCount, onNavigate }: { active: string; cartCount: number; savedCount: number; orderCount: number; onNavigate: (screen: Screen) => void }) {
  const tabs = [
    { key: 'home', label: 'Home', icon: 'home-outline', screen: 'dashboard' as Screen },
    { key: 'saved', label: `Saved${savedCount ? ` (${savedCount})` : ''}`, icon: 'heart-outline', screen: 'saved' as Screen },
    { key: 'cart', label: `Cart${cartCount ? ` (${cartCount})` : ''}`, icon: 'cart-outline', screen: 'cart' as Screen },
    { key: 'orders', label: `Orders${orderCount ? ` (${orderCount})` : ''}`, icon: 'receipt-outline', screen: 'orders' as Screen },
    { key: 'profile', label: 'Profile', icon: 'person-outline', screen: 'profile' as Screen },
  ] as const;

  return (
    <View style={styles.iosTabBar}>
      {tabs.map((tab) => (
        <Pressable
          key={tab.key}
          accessibilityRole="tab"
          accessibilityState={{ selected: active === tab.key }}
          onPress={() => onNavigate(tab.screen)}
          style={({ pressed }) => [styles.iosTab, pressed && styles.pressedButton]}
        >
          <Ionicons color={active === tab.key ? '#143A73' : '#7D91A8'} name={tab.icon} size={20} />
          <Text style={[styles.iosTabLabel, active === tab.key && styles.iosTabActive]}>{tab.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;
}

function TimelineStep({ title, detail, complete = false }: { title: string; detail: string; complete?: boolean }) {
  return <View style={styles.timelineStep}><View style={[styles.timelineDot, complete && styles.timelineDotComplete]}>{complete ? <Ionicons color="#FFF" name="checkmark" size={15} /> : null}</View><View><Text style={styles.productName}>{title}</Text><Text style={styles.productStore}>{detail}</Text></View></View>;
}

const lightStyleDefinitions = StyleSheet.create({
  safeArea: { backgroundColor: '#EAF3FF', flex: 1 },
  loadingState: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  loadingText: { color: '#536A86', fontSize: 14, marginTop: 16 },
  keyboardAvoidingView: { flex: 1 },
  screenTransition: { flex: 1 },
  container: { backgroundColor: '#EAF3FF', flexGrow: 1, paddingHorizontal: 22, paddingTop: 6, paddingBottom: 16 },
  webContainer: { alignSelf: 'center', maxWidth: 1180, width: '100%' },
  webContainerCompact: { paddingHorizontal: 16 },
  splash: { backgroundColor: '#143A73', flex: 1 },
  splashContent: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  splashTagline: { color: '#C9E5FF', fontSize: 16, marginTop: 16 },
  logoLockup: { height: 44, width: 184 },
  logoLockupCompact: { height: 33, width: 138 },
  brandMark: { height: 38, width: 160 },
  welcomeBrand: { marginBottom: 14, marginTop: 2 },
  welcomeHero: { borderRadius: 24, height: 220, width: '100%' },
  welcomePill: { alignSelf: 'flex-start', backgroundColor: '#D5F0FF', borderRadius: 24, marginTop: 16, paddingHorizontal: 14, paddingVertical: 7 },
  welcomePillText: { color: '#143A73', fontSize: 13, fontWeight: '800', letterSpacing: 0.4 },
  welcomeTitle: { color: '#143A73', fontSize: 32, fontWeight: '800', letterSpacing: -1, lineHeight: 36, marginTop: 14 },
  welcomeDescription: { color: '#6B7F99', fontSize: 15, lineHeight: 22, marginTop: 12 },
  welcomeSignIn: { alignItems: 'center', paddingVertical: 22 },
  welcomeSignInText: { color: '#143A73', fontSize: 17, fontWeight: '700' },
  welcomeAdminSignIn: { alignItems: 'center', paddingBottom: 8, paddingTop: 2 },
  welcomeAdminSignInText: { color: '#6B7F99', fontSize: 12, fontWeight: '600' },
  freshStartBadge: { alignSelf: 'flex-start', backgroundColor: '#D5E7FF', borderRadius: 999, color: '#1B4D8F', fontSize: 12, fontWeight: '800', letterSpacing: 1.2, marginTop: 18, overflow: 'hidden', paddingHorizontal: 14, paddingVertical: 8, textAlign: 'center' },
  roleChoiceTitle: { color: '#1D4E89', fontSize: 32, fontWeight: '800', letterSpacing: -1, lineHeight: 36, marginTop: 10 },
  roleChoiceQuestion: { color: '#1D4E89', fontSize: 15, fontWeight: '500', marginBottom: 10, marginTop: 12 },
  roleChoiceCard: { alignItems: 'center', backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 16, borderWidth: 1, flexDirection: 'row', marginBottom: 8, minHeight: 68, paddingHorizontal: 14, paddingVertical: 8 },
  roleChoiceCardSelected: { backgroundColor: '#D9EAFD', borderColor: '#1B4D8F', borderWidth: 2 },
  roleChoiceIconWrap: { alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  roleChoiceIcon: { fontSize: 28 },
  roleChoiceTextWrap: { flex: 1 },
  roleChoiceCardTitle: { color: '#173F71', fontSize: 18, fontWeight: '700', letterSpacing: -0.2 },
  roleChoiceCardDescription: { color: '#466A8B', fontSize: 14, lineHeight: 19, marginTop: 4 },
  roleChoiceRadio: { alignItems: 'center', borderColor: '#1B4D8F', borderRadius: 999, borderWidth: 2, height: 24, justifyContent: 'center', width: 24 },
  roleChoiceRadioSelected: { backgroundColor: '#1B4D8F' },
  roleChoiceCheck: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  roleChoicePrimaryButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, justifyContent: 'center', marginTop: 14, minHeight: 54, paddingHorizontal: 16, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  roleChoicePrimaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', textAlign: 'center' },
  roleChoiceSecondaryTextWrap: { alignItems: 'center', marginTop: 16 },
  roleChoiceSecondaryText: { color: '#1D4E89', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  roleChoiceNote: { color: '#466A8B', fontSize: 12, lineHeight: 18, marginTop: 12, textAlign: 'left' },
  header: { marginTop: 42 },
  eyebrow: { color: '#6A756E', fontSize: 12, fontWeight: '700', letterSpacing: 1.8 },
  title: { color: '#143A73', fontSize: 48, fontWeight: '800', letterSpacing: -1.5, marginTop: 6 },
  subtitle: { color: '#536A86', fontSize: 16, lineHeight: 24, marginTop: 12, maxWidth: 340 },
  roleSection: { marginTop: 34, flex: 1, justifyContent: 'center' },
  sectionTitle: { color: '#1B2B40', fontSize: 20, fontWeight: '700' },
  sectionHint: { color: '#6B7F99', fontSize: 14, marginTop: 6, marginBottom: 18 },
  roleCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, flexDirection: 'row', marginBottom: 12, minHeight: 92, paddingHorizontal: 16 },
  selectedCard: { backgroundColor: '#D5F0FF', borderColor: '#8FB8E8', borderWidth: 2 },
  pressedCard: { opacity: 0.8 },
  iconCircle: { alignItems: 'center', backgroundColor: '#D5F0FF', borderRadius: 14, height: 52, justifyContent: 'center', width: 52 },
  iconText: { color: '#143A73', fontSize: 27, fontWeight: '700' },
  roleCopy: { flex: 1, marginHorizontal: 14 },
  roleTitle: { color: '#1B2B40', fontSize: 16, fontWeight: '700' },
  roleDescription: { color: '#6B7F99', fontSize: 13, lineHeight: 18, marginTop: 4 },
  radio: { alignItems: 'center', borderColor: '#A8C4E2', borderRadius: 10, borderWidth: 1.5, height: 20, justifyContent: 'center', width: 20 },
  radioSelected: { borderColor: '#143A73' },
  radioDot: { backgroundColor: '#143A73', borderRadius: 5, height: 10, width: 10 },
  footer: { marginTop: 20 },
  ownershipFooter: { backgroundColor: '#FFFFFF', borderTopColor: '#D6E4F2', borderTopWidth: StyleSheet.hairlineWidth, color: '#71839A', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, paddingHorizontal: 12, paddingVertical: 8, textAlign: 'center' },
  primaryButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, flexDirection: 'row', height: 52, justifyContent: 'center', marginTop: 12, paddingHorizontal: 18, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  disabledButton: { backgroundColor: '#B7C7D9' },
  pressedButton: { opacity: 0.86 },
  pressablePressed: { transform: [{ scale: 0.985 }] },
  primaryButtonSpinner: { marginRight: 10 },
  primaryText: { color: '#FFF', fontSize: 16, fontWeight: '800', letterSpacing: 0.1 },
  arrow: { color: '#D5F0FF', fontSize: 22, marginLeft: 10 },
  secondaryButton: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#C9D8E8', borderRadius: 14, borderWidth: 1, height: 52, justifyContent: 'center', marginTop: 12, paddingHorizontal: 18 },
  secondaryText: { color: '#143A73', fontSize: 15, fontWeight: '700' },
  terms: { color: '#7D91A8', fontSize: 11, lineHeight: 16, marginTop: 12, textAlign: 'center' },
  termsLink: { color: '#143A73', fontWeight: '700', textDecorationLine: 'underline' },
  termsIntro: { color: '#536A86', fontSize: 15, lineHeight: 23, marginTop: 12 },
  termsSection: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, marginTop: 14, padding: 16 },
  termsSectionTitle: { color: '#143A73', fontSize: 17, fontWeight: '800' },
  termsSectionText: { color: '#536A86', fontSize: 14, lineHeight: 22, marginTop: 10 },
  termsReviewNote: { color: '#7D91A8', fontSize: 12, lineHeight: 18, marginTop: 18, textAlign: 'center' },
  backButton: { alignItems: 'center', flexDirection: 'row', minHeight: 40 },
  backArrow: { color: '#1D4E89', fontSize: 30, fontWeight: '700', marginRight: 8 },
  backText: { color: '#143A73', fontSize: 15, fontWeight: '600' },
  centerContent: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 520, paddingBottom: 30 },
  pageTitle: { color: '#143A73', fontSize: 30, fontWeight: '800', marginTop: 28, textAlign: 'center' },
  pageDescription: { color: '#536A86', fontSize: 16, lineHeight: 24, marginTop: 10, maxWidth: 340, textAlign: 'center' },
  pageTitleLeft: { color: '#143A73', fontSize: 30, fontWeight: '800', marginTop: 34 },
  pageDescriptionLeft: { color: '#536A86', fontSize: 16, lineHeight: 24, marginTop: 10 },
  formHeader: { marginTop: 42 },
  form: { marginTop: 32 },
  accountHeaderRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  backButtonWrap: { width: 36 },
  accountBrand: { alignItems: 'flex-end', flex: 1, justifyContent: 'center', marginBottom: 4 },
  accountEyebrow: { color: '#143A73', fontSize: 12, fontWeight: '700', letterSpacing: 0.3, marginTop: 4 },
  accountTitle: { color: '#1D4E89', fontSize: 30, fontWeight: '800', letterSpacing: -0.8, lineHeight: 36, marginTop: 10 },
  accountDescription: { color: '#466A8B', fontSize: 15, lineHeight: 22, marginTop: 6 },
  otpInputRow: { flexDirection: 'row', gap: 5, marginBottom: 16, marginTop: 12, position: 'relative', width: '100%' },
  otpDigitCell: { alignItems: 'center', backgroundColor: '#F6F9FE', borderColor: '#C6D8EC', borderRadius: 11, borderWidth: 1.5, flex: 1, height: 50, justifyContent: 'center', minWidth: 0 },
  otpDigitCellFilled: { backgroundColor: '#FFF', borderColor: '#9BB8D9' },
  otpDigitCellActive: { backgroundColor: '#EDF5FF', borderColor: '#0F3D6E', borderWidth: 2, elevation: 2, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.14, shadowRadius: 4 },
  otpDigitText: { color: '#143A73', fontSize: 21, fontWeight: '800' },
  otpCursor: { backgroundColor: '#0F3D6E', borderRadius: 2, height: 24, width: 2 },
  otpHiddenInput: { backgroundColor: 'transparent', borderWidth: 0, bottom: 0, color: 'transparent', fontSize: 24, left: 0, opacity: 0.01, padding: 0, position: 'absolute', right: 0, top: 0 },
  recoveryResendRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center', marginBottom: 16, marginTop: 2 },
  resendAction: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  recoveryResendText: { color: '#536A86', fontSize: 16 },
  recoveryResendLink: { color: '#143A73', fontSize: 16, fontWeight: '700', marginLeft: 5, textDecorationLine: 'underline' },
  recoveryPasswordInputWrap: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D9D4C7', borderRadius: 14, borderWidth: 1, flexDirection: 'row', height: 58, marginBottom: 20, paddingLeft: 16, paddingRight: 10 },
  recoveryPasswordInputError: { borderColor: '#CC3344' },
  recoveryPasswordInput: { color: '#1B2B40', flex: 1, fontSize: 18, height: '100%', paddingVertical: 0 },
  recoveryPasswordToggle: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 40 },
  recoveryPasswordHint: { color: '#7D91A8', fontSize: 13, marginBottom: 18, marginTop: -12 },
  recoverySuccessCard: { alignItems: 'center', backgroundColor: '#4CA653', borderRadius: 16, flexDirection: 'row', gap: 12, marginTop: 25, paddingHorizontal: 18, paddingVertical: 20 },
  recoverySuccessText: { color: '#FFF', flex: 1, fontSize: 16, fontWeight: '700', lineHeight: 22 },
  codeSentCard: { alignItems: 'center', backgroundColor: '#E8F5E9', borderColor: '#C6E4CA', borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 12, marginTop: 18, paddingHorizontal: 16, paddingVertical: 14 },
  codeSentText: { color: '#276533', flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 20 },
  changeRolePill: { alignSelf: 'flex-start', backgroundColor: '#D5F0FF', borderRadius: 24, marginBottom: 34, marginTop: 24, paddingHorizontal: 18, paddingVertical: 11 },
  changeRoleText: { color: '#143A73', fontSize: 13, fontWeight: '800', letterSpacing: 0.2 },
  accountTerms: { color: '#6B7F99', fontSize: 12, lineHeight: 17, marginTop: 10 },
  registeredLink: { alignItems: 'center', paddingVertical: 10 },
  registeredLinkText: { color: '#143A73', fontSize: 14, fontWeight: '700' },
  field: { marginBottom: 10 },
  fieldLabel: { color: '#1D4E89', fontSize: 13, fontWeight: '700', marginBottom: 6 },
  fieldLabelError: { color: '#B42318' },
  input: { backgroundColor: '#F3F2EC', borderColor: '#D9D4C7', borderRadius: 12, borderWidth: 1, color: '#1B2B40', fontSize: 16, height: 48, paddingHorizontal: 14 },
  inputError: { backgroundColor: '#FFF5F5', borderColor: '#D92D20', borderWidth: 2 },
  passwordFieldRow: { alignItems: 'center', backgroundColor: '#F3F2EC', borderColor: '#D9D4C7', borderRadius: 12, borderWidth: 1, flexDirection: 'row', height: 48, paddingRight: 8 },
  passwordFieldRowError: { backgroundColor: '#FFF5F5', borderColor: '#D92D20', borderWidth: 2 },
  passwordFieldInput: { backgroundColor: 'transparent', borderColor: 'transparent', borderRadius: 0, borderWidth: 0, flex: 1, height: '100%', minWidth: 0, paddingHorizontal: 16, paddingVertical: 0 },
  passwordVisibilityButton: { alignItems: 'center', backgroundColor: '#E8EEF6', borderRadius: 9, height: 38, justifyContent: 'center', minWidth: 40 },
  multilineInput: { height: 92, paddingTop: 14, textAlignVertical: 'top' },
  imagePicker: { alignItems: 'center', backgroundColor: '#F4F8FC', borderColor: '#8FB8E8', borderRadius: 16, borderStyle: 'dashed', borderWidth: 1.5, justifyContent: 'center', minHeight: 150, overflow: 'hidden' },
  imagePickerIcon: { color: '#143A73', fontSize: 32, fontWeight: '300' },
  imagePickerText: { color: '#143A73', fontSize: 15, fontWeight: '700', marginTop: 6 },
  imagePickerHint: { color: '#6B7F99', fontSize: 12, marginTop: 4 },
  imagePreview: { height: 190, width: '100%' },
  inventoryImage: { borderRadius: 10, height: 48, marginRight: 10, width: 48 },
  inventoryEmoji: { fontSize: 28, marginRight: 10 },
  inventoryAction: { paddingHorizontal: 5, paddingVertical: 8 },
  inventoryActionText: { color: '#143A73', fontSize: 12, fontWeight: '700' },
  deleteActionText: { color: '#B14C4C', fontSize: 12, fontWeight: '700' },
  formHint: { color: '#7D91A8', fontSize: 12, marginTop: 10, textAlign: 'center' },
  authError: { color: '#B14C4C', fontSize: 13, lineHeight: 18, marginTop: 12, textAlign: 'center' },
  authWelcomeTopBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 4, marginTop: 2 },
  authWelcomeHero: { backgroundColor: '#143A73', borderRadius: 24, marginTop: 4, overflow: 'hidden', padding: 18 },
  authWelcomeOrb: { backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 100, height: 190, position: 'absolute', right: -54, top: -64, width: 190 },
  authWelcomeOrbSmall: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 70, bottom: -52, height: 140, position: 'absolute', right: 34, width: 140 },
  authWelcomeEyebrow: { color: '#BFD9F6', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  authWelcomeIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 23, height: 48, justifyContent: 'center', marginTop: 12, width: 48 },
  authWelcomeIconText: { color: '#143A73', fontSize: 28, fontWeight: '800' },
  authWelcomeTitle: { color: '#FFF', fontSize: 27, fontWeight: '800', letterSpacing: -0.6, marginTop: 10 },
  authWelcomeRole: { alignSelf: 'flex-start', backgroundColor: '#28518A', borderRadius: 999, color: '#D9EAFD', fontSize: 10, fontWeight: '700', marginTop: 6, overflow: 'hidden', paddingHorizontal: 10, paddingVertical: 4, textTransform: 'uppercase' },
  authWelcomeDescription: { color: '#E1EDFC', fontSize: 13, lineHeight: 18, marginTop: 8 },
  authWelcomePerk: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.1)', borderColor: 'rgba(255,255,255,0.15)', borderRadius: 14, borderWidth: 1, flexDirection: 'row', marginTop: 16, paddingHorizontal: 12, paddingVertical: 9 },
  authWelcomePerkCheck: { color: '#BFE6D0', fontSize: 15, fontWeight: '800', marginRight: 8 },
  authWelcomePerkText: { color: '#F3F8FF', flexShrink: 1, fontSize: 12, fontWeight: '600' },
  authWelcomePrimaryButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, flexDirection: 'row', justifyContent: 'center', marginTop: 10, minHeight: 50, paddingHorizontal: 16, shadowColor: '#071D36', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.2, shadowRadius: 6 },
  authWelcomePrimaryText: { color: '#FFF', flexShrink: 1, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  authWelcomeArrow: { marginLeft: 10 },
  authWelcomeSecondaryButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#C4D8F0', borderRadius: 14, borderWidth: 1, justifyContent: 'center', marginTop: 8, minHeight: 46, paddingHorizontal: 16 },
  authWelcomeSecondaryText: { color: '#143A73', fontSize: 15, fontWeight: '700' },
  authWelcomeAdminNote: { color: '#536A86', fontSize: 13, lineHeight: 20, marginTop: 18, textAlign: 'center' },
  rememberLoginRow: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', marginBottom: 14, marginTop: -4, minHeight: 36, paddingRight: 8 },
  rememberLoginCheckbox: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#A8C4E2', borderRadius: 6, borderWidth: 1.5, height: 20, justifyContent: 'center', marginRight: 9, width: 20 },
  rememberLoginCheckboxSelected: { backgroundColor: '#143A73', borderColor: '#143A73' },
  termsAgreementRow: { alignItems: 'flex-start', flexDirection: 'row', marginTop: 16, paddingVertical: 6 },
  termsAgreementLabel: { color: '#334C69', flex: 1, fontSize: 14, lineHeight: 21 },
  rememberLoginCheck: { color: '#FFF', fontSize: 13, fontWeight: '800', lineHeight: 16 },
  rememberLoginLabel: { color: '#536A86', fontSize: 13, fontWeight: '600' },
  authDivider: { alignItems: 'center', flexDirection: 'row', gap: 12, marginTop: 20 },
  authDividerLine: { backgroundColor: '#D6E4F2', flex: 1, height: 1 },
  authDividerText: { color: '#6B7F99', fontSize: 13, fontWeight: '600' },
  socialButtons: { flexDirection: 'row', gap: 10, marginTop: 14 },
  socialButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 12, borderWidth: 1, elevation: 1, flex: 1, flexDirection: 'row', height: 50, justifyContent: 'center', paddingHorizontal: 8 },
  socialButtonText: { color: '#143A73', fontSize: 17, fontWeight: '800', marginRight: 7 },
  socialButtonLabel: { color: '#1B2B40', fontSize: 13, fontWeight: '700' },
  socialAuthHint: { color: '#7D91A8', fontSize: 11, lineHeight: 16, marginTop: 10, textAlign: 'center' },
  forgotPassword: { color: '#143A73', fontSize: 13, fontWeight: '600', marginBottom: 10, textAlign: 'right' },
  locationHint: { alignItems: 'center', flexDirection: 'row', marginBottom: 10, paddingVertical: 8 },
  currentLocationButton: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: '#EDF5FF', borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, flexDirection: 'row', marginBottom: 10, marginTop: 16, minHeight: 46, paddingHorizontal: 15 },
  currentLocationIcon: { marginRight: 9 },
  currentLocationButtonText: { color: '#143A73', fontSize: 14, fontWeight: '800' },
  locationCard: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 18, flexDirection: 'row', marginBottom: 12, padding: 18 },
  locationOr: { color: '#466A8B', fontSize: 16, marginBottom: 18, marginTop: 6 },
  locationIcon: { color: '#1D4E89', fontSize: 24, marginRight: 10 },
  infoCard: { backgroundColor: '#D9EAFD', borderRadius: 18, marginTop: 10, padding: 16 },
  infoCardTitle: { color: '#143A73', fontSize: 15, fontWeight: '800' },
  infoCardText: { color: '#536A86', fontSize: 13, lineHeight: 19, marginTop: 6 },
  accountInfoCard: { backgroundColor: '#D5F0FF', borderRadius: 16, marginTop: 6, paddingHorizontal: 16, paddingVertical: 2 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 },
  choicePill: { borderColor: '#A8C4E2', borderRadius: 20, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
  choicePillSelected: { backgroundColor: '#143A73', borderColor: '#143A73' },
  choicePillText: { color: '#143A73', fontSize: 14, fontWeight: '700' },
  choicePillTextSelected: { color: '#FFF' },
  locationHintText: { color: '#143A73', fontSize: 14, fontWeight: '600' },
  addressSuggestionHint: { color: '#667C96', fontSize: 12, marginTop: 6 },
  addressSuggestionList: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 12, borderWidth: 1, marginTop: 6, overflow: 'hidden' },
  addressSuggestionOption: { alignItems: 'center', borderBottomColor: '#E8EFF7', borderBottomWidth: 1, flexDirection: 'row', gap: 10, minHeight: 58, paddingHorizontal: 12, paddingVertical: 8 },
  addressSuggestionCopy: { flex: 1 },
  addressSuggestionTitle: { color: '#1B2B40', fontSize: 12, lineHeight: 17 },
  addressSuggestionArea: { color: '#667C96', fontSize: 11, marginTop: 2 },
  successMark: { alignItems: 'center', backgroundColor: '#D5F0FF', borderRadius: 40, height: 80, justifyContent: 'center', width: 80 },
  successText: { color: '#143A73', fontSize: 42, fontWeight: '700' },
  orderSuccessScreen: { alignItems: 'center', flexGrow: 1, justifyContent: 'center', minHeight: 620, paddingHorizontal: 8, paddingVertical: 40 },
  orderSuccessMark: { alignItems: 'center', height: 112, justifyContent: 'center', width: 112 },
  orderSuccessTitle: { color: '#143A73', fontSize: 28, fontWeight: '700', marginTop: 32, textAlign: 'center' },
  orderSuccessReference: { color: '#6B7F99', fontSize: 13, fontWeight: '700', letterSpacing: 0.6, marginTop: 12 },
  orderSuccessDescription: { color: '#1D4E89', fontSize: 18, lineHeight: 29, marginTop: 20, maxWidth: 430, textAlign: 'center' },
  orderSuccessActions: { marginTop: 150, width: '100%' },
  orderSuccessReturn: { alignSelf: 'center', marginTop: 24, padding: 8 },
  orderSuccessReturnText: { color: '#1D4E89', fontSize: 16, textDecorationLine: 'underline' },
  dashboardHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
  dashboardGreeting: { color: '#6B7F99', fontSize: 13, fontWeight: '600', letterSpacing: 0.2 },
  dashboardTitle: { color: '#143A73', fontSize: 25, fontWeight: '800', letterSpacing: -0.5, marginTop: 5 },
  searchBox: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 17, borderWidth: 1, flexDirection: 'row', height: 56, marginTop: 28, paddingHorizontal: 16, shadowColor: '#143A73', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  searchIcon: { color: '#143A73', fontSize: 25, marginRight: 10 },
  searchInput: { color: '#1B2B40', flex: 1, fontSize: 14, height: 50 },
  localvegRowHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center', marginTop: 12 },
  sectionEyebrow: { color: '#1D4E89', fontSize: 12, fontWeight: '800', letterSpacing: 1.2, marginTop: 18 },
  operationsTitle: { color: '#1D4E89', fontSize: 40, fontWeight: '800', letterSpacing: -1.5, lineHeight: 44, marginTop: 18 },
  operationsSubtitle: { color: '#466A8B', fontSize: 17, lineHeight: 27, marginTop: 14 },
  stageBadge: { alignSelf: 'flex-start', backgroundColor: '#F1C7A7', borderRadius: 12, marginTop: 20, paddingHorizontal: 14, paddingVertical: 8 },
  stageBadgeText: { color: '#1D4E89', fontSize: 12, fontWeight: '800', letterSpacing: 0.8 },
  inviteCard: { backgroundColor: '#D9EAFD', borderRadius: 14, marginTop: 18, paddingHorizontal: 16, paddingVertical: 18 },
  inviteCardTitle: { color: '#1D4E89', fontSize: 18, fontWeight: '800' },
  inviteCardText: { color: '#466A8B', fontSize: 15, marginTop: 8 },
  mutedCopy: { alignItems: 'flex-start', marginTop: 6 },
  mutedText: { color: '#466A8B', fontSize: 13, fontWeight: '600' },
  termsText: { color: '#466A8B', fontSize: 14, lineHeight: 21, marginTop: 10 },
  storeSetupTitle: { color: '#1D4E89', fontSize: 32, fontWeight: '800', letterSpacing: -1.1, lineHeight: 38, marginTop: 20 },
  storeSetupSubtitle: { color: '#536A86', fontSize: 15, lineHeight: 24, marginTop: 10 },
  helperText: { color: '#6B7F99', fontSize: 12, marginBottom: 12, marginTop: -10 },
  noticeText: { color: '#536A86', fontSize: 13, lineHeight: 20, marginTop: 8 },
  completeBadgeWrap: { alignItems: 'center', marginTop: 16 },
  completeBadge: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 80, height: 120, justifyContent: 'center', width: 120 },
  completeBadgeText: { color: '#1D4E89', fontSize: 44 },
  eyebrowPill: { alignSelf: 'center', backgroundColor: '#D9EAFD', borderRadius: 999, marginTop: 22, paddingHorizontal: 18, paddingVertical: 8 },
  eyebrowPillText: { color: '#1D4E89', fontSize: 12, fontWeight: '800', letterSpacing: 1.3 },
  completeHeadline: { color: '#1D4E89', fontSize: 46, fontWeight: '800', letterSpacing: -1.7, lineHeight: 48, marginTop: 24, textAlign: 'left' },
  completeSubtitle: { color: '#466A8B', fontSize: 19, lineHeight: 30, marginTop: 18 },
  locationSummary: { alignItems: 'center', backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, flexDirection: 'row', marginTop: 28, padding: 18 },
  locationSummaryIcon: { color: '#1D4E89', fontSize: 23, marginRight: 12 },
  locationSummaryTextWrap: { flex: 1 },
  locationSummaryValue: { color: '#1B2B40', fontSize: 20, fontWeight: '700' },
  locationSummarySub: { color: '#536A86', fontSize: 14, lineHeight: 22, marginTop: 4 },
  inlineGuide: { color: '#466A8B', fontSize: 15, lineHeight: 24, marginTop: 24, textAlign: 'center' },
  progressIndicator: { alignSelf: 'center', backgroundColor: '#1D4E89', borderRadius: 999, height: 5, marginTop: 22, width: 84 },
  marketBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, paddingHorizontal: 2 },
  headerActions: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  notificationButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, elevation: 1, height: 44, justifyContent: 'center', width: 44 },
  notificationBadge: { alignItems: 'center', backgroundColor: '#D94A4A', borderColor: '#FFF', borderRadius: 10, borderWidth: 1, height: 19, justifyContent: 'center', minWidth: 19, paddingHorizontal: 4, position: 'absolute', right: -3, top: -3 },
  notificationBadgeText: { color: '#FFF', fontSize: 9, fontWeight: '800' },
  marketBrandWrap: { alignItems: 'center', flexDirection: 'row' },
  marketLeaf: { color: '#1D4E89', fontSize: 24, marginRight: 10 },
  marketBrandText: { color: '#1D4E89', fontSize: 30, fontWeight: '800', letterSpacing: -1.2 },
  sellerPill: { backgroundColor: '#EDF4FE', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  sellerPillText: { color: '#1D4E89', fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  marketBasketWrap: { alignItems: 'center', justifyContent: 'center', position: 'relative' },
  marketBasketIcon: { fontSize: 24 },
  marketBasketBadge: { alignItems: 'center', backgroundColor: '#F7FAFF', borderRadius: 10, height: 20, justifyContent: 'center', position: 'absolute', right: -8, top: -4, width: 20 },
  marketBasketBadgeText: { color: '#1D4E89', fontSize: 10, fontWeight: '800' },
  locationPanel: { alignItems: 'center', backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, flexDirection: 'row', marginTop: 22, minHeight: 62, paddingHorizontal: 16 },
  locationPin: { marginRight: 12 },
  locationTextWrap: { flex: 1 },
  locationLabel: { color: '#1D4E89', fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  locationValue: { color: '#1B2B40', fontSize: 15, fontWeight: '700', marginTop: 3 },
  locationChevron: { color: '#1D4E89', fontSize: 20, marginLeft: 8 },
  searchPanel: { alignItems: 'center', backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 20, borderWidth: 1, flexDirection: 'row', marginTop: 18, minHeight: 60, paddingHorizontal: 16 },
  storeMeta: { color: '#466A8B', fontSize: 14, marginTop: 18 },
  storeHeroTitle: { color: '#1D4E89', fontSize: 30, fontWeight: '800', letterSpacing: -1.1, marginTop: 10 },
  storeHeroSubtitle: { color: '#466A8B', fontSize: 16, lineHeight: 24, marginTop: 8 },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 24 },
  statBox: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 14, flex: 1, marginRight: 8, paddingVertical: 18 },
  statValue: { color: '#1D4E89', fontSize: 28, fontWeight: '800' },
  statLabel: { color: '#466A8B', fontSize: 12, marginTop: 6 },
  primaryDarkButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, justifyContent: 'center', marginTop: 24, minHeight: 52, paddingHorizontal: 18, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  primaryDarkButtonLarge: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, justifyContent: 'center', marginTop: 24, minHeight: 56, paddingHorizontal: 20, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  primaryDarkButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  sectionTitleSale: { color: '#1D4E89', fontSize: 24, fontWeight: '800', marginTop: 26, marginBottom: 10 },
  orderCard: { backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, padding: 14 },
  orderHeadRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  orderId: { color: '#1B2B40', fontSize: 18, fontWeight: '800' },
  orderIdSecondary: { color: '#1B2B40', fontSize: 18, fontWeight: '800' },
  readyTag: { backgroundColor: '#D9EAFD', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  readyTagText: { color: '#1D4E89', fontSize: 12, fontWeight: '700' },
  orderSub: { color: '#466A8B', fontSize: 14, marginTop: 6 },
  orderTotal: { color: '#1B2B40', fontSize: 15, fontWeight: '700', marginTop: 10 },
  orderMeta: { color: '#466A8B', fontSize: 13, lineHeight: 19, marginTop: 10 },
  lightPanelButton: { alignItems: 'center', backgroundColor: '#EDF5FF', borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, justifyContent: 'center', marginTop: 14, minHeight: 48, paddingHorizontal: 14 },
  lightPanelButtonText: { color: '#1D4E89', fontSize: 15, fontWeight: '800' },
  orderCardSecondary: { backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, marginTop: 14, padding: 14 },
  warningTag: { alignSelf: 'flex-start', backgroundColor: '#F3E1D4', borderRadius: 999, marginTop: 10, paddingHorizontal: 10, paddingVertical: 6 },
  warningTagText: { color: '#8C5B2A', fontSize: 12, fontWeight: '700' },
  primaryDarkButtonSecondary: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 12, elevation: 1, justifyContent: 'center', marginTop: 14, minHeight: 48, paddingHorizontal: 14 },
  inventorySectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 24 },
  inventorySectionTitle: { color: '#1B2B40', fontSize: 24, fontWeight: '800' },
  inventoryMeta: { color: '#466A8B', fontSize: 12, fontWeight: '700' },
  groceryItemCard: { alignItems: 'center', backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, flexDirection: 'row', marginTop: 12, padding: 10 },
  groceryThumb: { borderRadius: 10, height: 74, width: 74 },
  sellerHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 24, marginTop: 12 },
  sellerHeaderProfile: { alignItems: 'center', borderColor: '#A8C4E2', borderRadius: 22, borderWidth: 1.5, height: 44, justifyContent: 'center', width: 44 },
  sellerStoreMeta: { color: '#536A86', fontSize: 14, marginTop: 2 },
  sellerListingTopBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 26 },
  sellerListingEyebrow: { color: '#286446', fontSize: 13, fontWeight: '800', letterSpacing: 0.6, marginBottom: 20 },
  sellerListingTitle: { color: '#143A73', fontSize: 34, fontWeight: '800', letterSpacing: -1, lineHeight: 40 },
  sellerListingDescription: { color: '#6A7D72', fontSize: 16, lineHeight: 24, marginBottom: 28, marginTop: 12 },
  bulkModeButton: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: '#FFFFFF', borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 9, marginBottom: 22, minHeight: 42, paddingHorizontal: 13 },
  bulkModeButtonText: { color: '#143A73', fontSize: 14, fontWeight: '700' },
  bulkPhotoActions: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  bulkPhotoAction: { alignItems: 'center', backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 14, borderWidth: 1, flex: 1, minHeight: 110, justifyContent: 'center', padding: 12 },
  bulkPhotoActionText: { color: '#143A73', fontSize: 14, fontWeight: '800', marginTop: 6 },
  bulkPhotoActionHint: { color: '#6B7F99', fontSize: 11, marginTop: 4, textAlign: 'center' },
  bulkProductCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, marginTop: 12, padding: 14 },
  bulkProductHeading: { alignItems: 'center', flexDirection: 'row', marginBottom: 16 },
  bulkProductImage: { backgroundColor: '#F2F7FF', borderRadius: 10, height: 68, width: 76 },
  bulkProductHeadingCopy: { flex: 1, marginLeft: 12 },
  bulkProductTitle: { color: '#143A73', fontSize: 16, fontWeight: '800' },
  bulkProductHint: { color: '#6B7F99', fontSize: 12, lineHeight: 17, marginTop: 3 },
  bulkRemoveButton: { alignItems: 'center', height: 42, justifyContent: 'center', width: 42 },
  bulkEmptyState: { alignItems: 'center', backgroundColor: '#F2F7FF', borderRadius: 16, marginTop: 14, padding: 24 },
  bulkEmptyTitle: { color: '#143A73', fontSize: 16, fontWeight: '800', marginTop: 8 },
  bulkEmptyText: { color: '#6B7F99', fontSize: 13, lineHeight: 19, marginTop: 6, textAlign: 'center' },
  sellerProductPhotoPicker: { backgroundColor: '#F3F7FA', borderColor: '#BDD5EC', borderRadius: 16, borderWidth: 1, marginBottom: 7, minHeight: 160, overflow: 'hidden' },
  sellerProductPhoto: { height: 190, width: '100%' },
  sellerProductPhotoPlaceholder: { alignItems: 'center', justifyContent: 'center', minHeight: 160 },
  sellerReplacePhoto: { alignSelf: 'flex-start', marginBottom: 22, paddingVertical: 5 },
  sellerReplacePhotoText: { color: '#143A73', fontSize: 14, fontWeight: '700' },
  sellerProductFormRow: { flexDirection: 'row', gap: 12 },
  sellerProductFormColumn: { flex: 1, minWidth: 0 },
  categoryDropdown: { marginBottom: 14 },
  categoryDropdownTrigger: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 50, paddingHorizontal: 14 },
  categoryDropdownValue: { color: '#143A73', fontSize: 15, fontWeight: '600' },
  categoryDropdownOptions: { backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, marginTop: 6, maxHeight: 220 },
  categoryDropdownOption: { alignItems: 'center', borderBottomColor: '#E8EEF5', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: 14 },
  categoryDropdownOptionSelected: { backgroundColor: '#E8F2FA' },
  categoryDropdownOptionText: { color: '#334B66', fontSize: 14 },
  categoryDropdownOptionTextSelected: { color: '#143A73', fontWeight: '700' },
  sellerUnitChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 18 },
  sellerUnitChoice: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D9E1D8', borderRadius: 14, borderWidth: 1, flexDirection: 'row', flexGrow: 1, gap: 9, minHeight: 54, paddingHorizontal: 13 },
  sellerUnitChoiceSelected: { backgroundColor: '#E8F2FA', borderColor: '#E8F2FA' },
  sellerUnitChoiceText: { color: '#143A73', fontSize: 15, fontWeight: '700', textTransform: 'capitalize' },
  sellerAvailabilityRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12, marginTop: 8, minHeight: 58 },
  sellerAvailabilityCopy: { flex: 1, paddingRight: 12 },
  sellerAvailabilityTitle: { color: '#143A73', fontSize: 16, fontWeight: '800' },
  sellerAvailabilityHint: { color: '#6A7D72', fontSize: 13, lineHeight: 19, marginTop: 4 },
  sellerAvailabilityPill: { backgroundColor: '#EDF1EE', borderRadius: 999, minWidth: 72, paddingHorizontal: 13, paddingVertical: 9 },
  sellerAvailabilityPillOn: { backgroundColor: '#E8F0E3' },
  sellerAvailabilityPillText: { color: '#66766D', fontSize: 13, fontWeight: '800', textAlign: 'center' },
  sellerAvailabilityPillTextOn: { color: '#286446' },
  sellerCurrencyNote: { color: '#7A897F', fontSize: 13, lineHeight: 19, marginBottom: 8, marginTop: 4 },
  sellerVerificationPanel: { alignItems: 'flex-start', backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 14, borderWidth: 1, marginTop: 14, padding: 12 },
  sellerVerificationCopy: { color: '#536A86', fontSize: 13, lineHeight: 19, marginBottom: 8 },
  verificationPhotoPicker: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 10, marginTop: 8, minHeight: 66, padding: 9, width: '100%' },
  verificationPhotoPreview: { backgroundColor: '#EAF3FF', borderRadius: 8, height: 48, width: 58 },
  verificationPhotoPlaceholder: { alignItems: 'center', backgroundColor: '#EAF3FF', borderRadius: 8, height: 48, justifyContent: 'center', width: 58 },
  verificationPhotoCopy: { flex: 1 },
  verificationPhotoLabel: { color: '#1B2B40', fontSize: 12, fontWeight: '700' },
  verificationPhotoAction: { color: '#6B7F99', fontSize: 11, marginTop: 4 },
  storeVerifiedMark: { alignItems: 'center', backgroundColor: '#E4F4EC', borderRadius: 999, flexDirection: 'row', gap: 4, paddingHorizontal: 7, paddingVertical: 3 },
  storeVerifiedText: { color: '#0F6B46', fontSize: 10, fontWeight: '800' },
  sellerHeroTitle: { color: '#143A73', fontSize: 34, fontWeight: '800', letterSpacing: -1, lineHeight: 40, marginTop: 12 },
  sellerHeroSubtitle: { color: '#536A86', fontSize: 15, lineHeight: 22, marginTop: 6 },
  sellerMetrics: { flexDirection: 'row', gap: 10, marginTop: 22 },
  sellerMetric: { backgroundColor: '#D9EAFD', borderRadius: 18, flex: 1, justifyContent: 'center', minHeight: 82, paddingHorizontal: 13, paddingVertical: 12 },
  sellerBalanceCard: { backgroundColor: '#143A73', borderRadius: 18, marginTop: 16, padding: 16 },
  sellerBalanceHeader: { alignItems: 'flex-start', flexDirection: 'row', justifyContent: 'space-between' },
  sellerBalanceEyebrow: { color: '#C9DFFF', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  sellerBalanceValue: { color: '#FFF', fontSize: 27, fontWeight: '800', marginTop: 7 },
  sellerBalanceCaption: { color: '#D9ECFF', fontSize: 12, marginTop: 2 },
  sellerBalanceDetails: { borderTopColor: '#41618B', borderTopWidth: 1, flexDirection: 'row', gap: 12, marginTop: 14, paddingTop: 12 },
  sellerBalanceDetail: { flex: 1 },
  sellerBalanceDetailValue: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  sellerBalanceDetailLabel: { color: '#D9ECFF', fontSize: 10, lineHeight: 14, marginTop: 4 },
  sellerBalanceNote: { color: '#C9DFFF', fontSize: 10, lineHeight: 15, marginTop: 12 },
  sellerReviewsCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, marginTop: 16, padding: 14 },
  sellerReviewRow: { borderTopColor: '#E7EEF7', borderTopWidth: 1, marginTop: 10, paddingTop: 10 },
  sellerSettlementAmount: { color: '#143A73', fontSize: 12, fontWeight: '700', lineHeight: 18, marginTop: 4 },
  sellerReviewRating: { color: '#A15C00', fontSize: 13, fontWeight: '800' },
  sellerReviewDate: { color: '#7D91A8', fontSize: 10, marginTop: 4 },
  sellerMetricValue: { color: '#143A73', fontSize: 29, fontWeight: '800' },
  sellerMetricLabel: { color: '#536A86', fontSize: 12, lineHeight: 16, marginTop: 6 },
  sellerAddButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, justifyContent: 'center', marginTop: 20, minHeight: 54, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  sellerAddButtonContent: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  sellerAddButtonText: { color: '#FFF', fontSize: 17, fontWeight: '800' },
  sellerSectionTitle: { color: '#1B2B40', fontSize: 23, fontWeight: '800', letterSpacing: -0.5 },
  sellerEmptyText: { color: '#6B7F99', fontSize: 14, lineHeight: 21, marginTop: 14 },
  sellerOrderCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, marginTop: 12, padding: 16 },
  sellerOrderHeader: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  sellerOrderId: { color: '#1B2B40', fontSize: 17, fontWeight: '800' },
  sellerStatusPill: { alignSelf: 'flex-start', borderRadius: 999, overflow: 'hidden', paddingHorizontal: 11, paddingVertical: 7 },
  sellerStatusReady: { backgroundColor: '#D9EAFD' },
  sellerStatusPending: { backgroundColor: '#FCE8D9' },
  sellerStatusText: { color: '#143A73', fontSize: 11, fontWeight: '800' },
  sellerStatusPendingText: { color: '#A44A13' },
  sellerOrderMeta: { color: '#536A86', fontSize: 13, lineHeight: 19, marginTop: 12 },
  sellerOrderItem: { color: '#536A86', fontSize: 13, lineHeight: 19, marginTop: 6 },
  sellerSubstitutionItem: { borderTopColor: '#E7EEF7', borderTopWidth: 1, marginTop: 8, paddingTop: 6 },
  sellerSubstitutionStatus: { color: '#1D4E89', fontSize: 11, fontWeight: '700', marginTop: 4 },
  substitutionChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 7 },
  substitutionChoice: { backgroundColor: '#EEF5FF', borderColor: '#C9DBF3', borderRadius: 10, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 7 },
  substitutionChoiceText: { color: '#143A73', fontSize: 11, fontWeight: '700' },
  sellerOrderTotal: { color: '#143A73', fontSize: 15, fontWeight: '800', marginTop: 12 },
  sellerOrderAssignment: { color: '#6B7F99', fontSize: 13, lineHeight: 19, marginTop: 10 },
  sellerOrderAction: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, justifyContent: 'center', marginTop: 14, minHeight: 54, paddingHorizontal: 12 },
  sellerOrderActionText: { color: '#FFF', fontSize: 15, fontWeight: '800', textAlign: 'center' },
  sellerOrderActionDone: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 14, justifyContent: 'center', marginTop: 14, minHeight: 50 },
  sellerOrderActionDoneText: { color: '#143A73', fontSize: 14, fontWeight: '800' },
  sellerInventoryHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4, marginTop: 28 },
  sellerProductCard: { alignItems: 'center', backgroundColor: '#FFF', borderRadius: 18, flexDirection: 'row', flexWrap: 'wrap', marginTop: 14, padding: 14 },
  sellerProductDetails: { flex: 1, marginLeft: 12, minWidth: 120 },
  sellerProductActions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', marginTop: 14, width: '100%' },
  sellerListingStatus: { fontSize: 11, fontWeight: '700' },
  sellerActionTap: { paddingVertical: 6 },
  sellerFootnote: { color: '#6B7F99', fontSize: 12, lineHeight: 18, marginTop: 18 },
  groceryTextWrap: { flex: 1, marginLeft: 12 },
  groceryName: { color: '#1B2B40', fontSize: 18, fontWeight: '700' },
  groceryStock: { color: '#466A8B', fontSize: 12, marginTop: 6 },
  groceryPrice: { color: '#0F3D6E', fontSize: 16, fontWeight: '800', marginTop: 8 },
  listingActionRow: { alignItems: 'flex-end', marginLeft: 12 },
  statusTextInline: { color: '#1B2B40', fontSize: 12, fontWeight: '700' },
  availableText: { color: '#0F3D6E' },
  unavailableText: { color: '#8C5B2A' },
  linkText: { color: '#0F3D6E', fontSize: 12, fontWeight: '700', marginTop: 8 },
  subtleFooterText: { color: '#466A8B', fontSize: 12, lineHeight: 20, marginTop: 18 },
  marketHero: { backgroundColor: '#D9EAFD', borderRadius: 16, marginTop: 20, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 24 },
  marketHeroEyebrow: { color: '#1D4E89', fontSize: 12, fontWeight: '800', letterSpacing: 1.4 },
  marketHeroTitle: { color: '#1B2B40', fontSize: 32, fontWeight: '800', letterSpacing: -1.3, lineHeight: 36, marginTop: 12 },
  marketHeroText: { color: '#3F5D7D', fontSize: 15, lineHeight: 22, marginTop: 8, maxWidth: 260 },
  marketFilterHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 22 },
  marketFilterHeadingCopy: { flex: 1, paddingRight: 10 },
  marketFilterHint: { color: '#536A86', fontSize: 12, lineHeight: 17, marginTop: 4 },
  marketFilterClear: { paddingHorizontal: 10, paddingVertical: 8 },
  marketFilterClearText: { color: '#143A73', fontSize: 13, fontWeight: '800', textDecorationLine: 'underline' },
  verifiedOnlyFilter: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 999, borderWidth: 1, flexDirection: 'row', gap: 8, marginTop: 12, paddingHorizontal: 12, paddingVertical: 9 },
  verifiedOnlyFilterActive: { backgroundColor: '#E4F4EC', borderColor: '#9CCFB3' },
  verifiedOnlyFilterText: { color: '#1B2B40', fontSize: 13, fontWeight: '700' },
  marketCategoryHeading: { color: '#143A73', fontSize: 15, fontWeight: '800' },
  marketCategoryDropdown: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, minHeight: 48, paddingHorizontal: 14 },
  marketCategoryDropdownValue: { color: '#143A73', fontSize: 14, fontWeight: '700' },
  marketCategoryDropdownOptions: { backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, marginTop: 6, maxHeight: 230 },
  marketCategoryDropdownGroupLabel: { backgroundColor: '#F2F7FF', color: '#536A86', fontSize: 11, fontWeight: '800', letterSpacing: 0.4, paddingHorizontal: 14, paddingVertical: 9, textTransform: 'uppercase' },
  marketCategoryDropdownOption: { alignItems: 'center', borderBottomColor: '#E8EEF5', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: 14 },
  marketCategoryDropdownOptionSelected: { backgroundColor: '#E8F2FA' },
  marketCategoryDropdownOptionText: { color: '#334B66', fontSize: 14 },
  marketCategoryDropdownOptionTextSelected: { color: '#143A73', fontWeight: '700' },
  marketCategoryDropdownNested: { borderLeftColor: '#C9DBF3', borderLeftWidth: 2, marginLeft: 18 },
  marketCategoryDropdownNestedOption: { paddingLeft: 16 },
  marketSectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 24, marginBottom: 12 },
  marketSectionTitle: { color: '#1B2B40', fontSize: 24, fontWeight: '800', letterSpacing: -0.6 },
  marketSectionMeta: { color: '#536A86', fontSize: 12, fontWeight: '700' },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 8 },
  marketProductCard: { backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, marginBottom: 14, overflow: 'hidden', width: '48%' },
  marketProductImage: { height: 138, width: '100%' },
  marketProductInfo: { paddingHorizontal: 12, paddingTop: 12 },
  marketProductName: { color: '#1B2B40', fontSize: 17, fontWeight: '700' },
  marketProductPrice: { color: '#0F3D6E', fontSize: 18, fontWeight: '800', marginTop: 8 },
  marketProductStoreRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  marketProductStore: { color: '#6B7F99', fontSize: 11 },
  marketProductRating: { color: '#9B6500', fontSize: 11, fontWeight: '700', marginTop: 5 },
  marketProductPreparation: { color: '#0F6B46', fontSize: 11, fontWeight: '700', marginTop: 5 },
  blendingOptionRow: { alignItems: 'center', backgroundColor: '#F2F8F4', borderColor: '#B9DBC5', borderRadius: 13, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 16, padding: 13 },
  cartBlendingOption: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, maxWidth: 300 },
  cartBlendingLabel: { color: '#0F6B46', flex: 1, fontSize: 11, fontWeight: '700', marginRight: 8 },
  cartPreparationNote: { backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 9, borderWidth: 1, color: '#1B2B40', fontSize: 12, lineHeight: 18, marginTop: 8, minHeight: 64, padding: 9 },
  storefrontLink: { color: '#0F3D6E', fontWeight: '700', textDecorationLine: 'underline' },
  storefrontHeader: { alignItems: 'flex-start', backgroundColor: '#F2F7FF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 18 },
  storefrontIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  storefrontHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  storefrontRating: { color: '#A15C00', fontSize: 15, fontWeight: '800', marginTop: 10 },
  storefrontSection: { marginTop: 24 },
  storeReviewCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, marginTop: 10, padding: 14 },
  storeReviewHeader: { alignItems: 'center', flexDirection: 'row' },
  storeBuyerBadge: { alignItems: 'center', backgroundColor: '#EAF3FF', borderRadius: 18, height: 34, justifyContent: 'center', width: 34 },
  storeReviewMeta: { flex: 1, marginLeft: 9 },
  storeReviewBuyer: { color: '#1B2B40', fontSize: 12, fontWeight: '800' },
  storeReviewDate: { color: '#7D91A8', fontSize: 10, marginTop: 2 },
  storeReviewStars: { color: '#A15C00', fontSize: 13, fontWeight: '800' },
  storeReviewComment: { color: '#334B66', fontSize: 13, lineHeight: 20, marginTop: 12 },
  storeVerifiedPurchase: { alignSelf: 'flex-start', backgroundColor: '#E4F4EC', borderRadius: 999, color: '#0F6B46', fontSize: 10, fontWeight: '800', marginTop: 10, overflow: 'hidden', paddingHorizontal: 9, paddingVertical: 5 },
  storefrontProductCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flexDirection: 'row', marginTop: 10, padding: 10 },
  storefrontProductDetails: { alignItems: 'center', flex: 1, flexDirection: 'row' },
  storefrontProductImage: { borderRadius: 10, height: 68, width: 68 },
  storefrontProductImageFallback: { alignItems: 'center', backgroundColor: '#EEF5FF', borderRadius: 10, height: 68, justifyContent: 'center', width: 68 },
  marketProductMeta: { color: '#6B7F99', fontSize: 12, marginTop: 4 },
  marketProductFooter: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingBottom: 12, paddingTop: 6 },
  marketProductLink: { color: '#0F3D6E', fontSize: 12, fontWeight: '700' },
  marketProductAdd: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 12, elevation: 1, height: 36, justifyContent: 'center', width: 36 },
  marketProductAddText: { color: '#FFFFFF', fontSize: 20, lineHeight: 20 },
  marketLoadMoreButton: { alignItems: 'center', alignSelf: 'center', backgroundColor: '#FFFFFF', borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, elevation: 1, marginBottom: 8, marginTop: 4, minHeight: 46, justifyContent: 'center', paddingHorizontal: 22 },
  marketLoadMoreText: { color: '#143A73', fontSize: 14, fontWeight: '800' },
  recentOrderCard: { backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, marginTop: 18, paddingHorizontal: 16, paddingVertical: 14 },
  recentOrderHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  recentOrderTitle: { color: '#1B2B40', fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  orderStatusPill: { backgroundColor: '#D9EAFD', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  orderStatusText: { color: '#0F3D6E', fontSize: 11, fontWeight: '700' },
  recentOrderId: { color: '#536A86', fontSize: 13, fontWeight: '700', marginTop: 10 },
  recentOrderAddress: { color: '#1B2B40', fontSize: 14, marginTop: 4 },
  recentOrderItems: { color: '#1B2B40', fontSize: 14, marginTop: 8 },
  orderProgressTrack: { flexDirection: 'row', gap: 8, marginTop: 14 },
  orderProgressSegmentFilled: { backgroundColor: '#0F3D6E', borderRadius: 999, flex: 1, height: 6 },
  orderProgressSegmentEmpty: { backgroundColor: '#C9DBF3', borderRadius: 999, flex: 1, height: 6 },
  orderProgressLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  progressLabel: { color: '#536A86', fontSize: 11, fontWeight: '700' },
  orderSummaryText: { color: '#536A86', fontSize: 12, lineHeight: 18, marginTop: 12 },
  orderLinkButton: { marginTop: 12 },
  orderLinkContent: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  orderLinkText: { color: '#0F3D6E', fontSize: 14, fontWeight: '700' },
  marketFooterBar: { alignItems: 'center', backgroundColor: '#0F3D6E', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  marketFooterItem: { alignItems: 'center', flex: 1 },
  marketFooterItemActive: { alignItems: 'center', flex: 1 },
  marketFooterIcon: { color: '#C9DFFF', fontSize: 18 },
  marketFooterIconActive: { color: '#FFFFFF', fontSize: 18 },
  marketFooterLabel: { color: '#C9DFFF', fontSize: 11, marginTop: 4 },
  marketFooterLabelActive: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginTop: 4 },
  bottomNavigation: { alignItems: 'stretch', backgroundColor: '#FFFFFF', borderTopColor: '#D6E4F2', borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 8, paddingTop: 7, paddingBottom: 5 },
  bottomNavigationItem: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 48, paddingVertical: 2 },
  bottomNavigationIconWrap: { alignItems: 'center', height: 23, justifyContent: 'center', minWidth: 24 },
  bottomNavigationBadge: { alignItems: 'center', backgroundColor: '#D34735', borderColor: '#FFFFFF', borderRadius: 8, borderWidth: 1, height: 16, justifyContent: 'center', minWidth: 16, paddingHorizontal: 3, position: 'absolute', right: -9, top: -5 },
  bottomNavigationBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
  bottomNavigationLabel: { color: '#71839A', fontSize: 10, fontWeight: '600', marginTop: 3 },
  bottomNavigationLabelActive: { color: '#0F3D6E', fontWeight: '800' },
  heroCard: { backgroundColor: '#143A73', borderRadius: 22, flexDirection: 'row', marginTop: 20, minHeight: 176, overflow: 'hidden', padding: 20 },
  heroCopy: { flex: 1, zIndex: 1 },
  heroEyebrow: { color: '#D5F0FF', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  heroTitle: { color: '#FFF', fontSize: 22, fontWeight: '800', lineHeight: 27, marginTop: 8, maxWidth: 210 },
  heroSubtitle: { color: '#C9DFFF', fontSize: 12, lineHeight: 18, marginTop: 7, maxWidth: 205 },
  heroButton: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: '#D5F0FF', borderColor: 'rgba(255,255,255,0.2)', borderRadius: 10, borderWidth: 1, flexDirection: 'row', marginTop: 14, minHeight: 36, paddingHorizontal: 11 },
  heroButtonText: { color: '#143A73', fontSize: 11, fontWeight: '800' },
  heroButtonArrow: { color: '#143A73', fontSize: 16, marginLeft: 5 },
  heroEmoji: { alignSelf: 'flex-end', fontSize: 84, marginBottom: -16, marginLeft: -18, transform: [{ rotate: '-12deg' }] },
  dashboardSectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 30 },
  dashboardSectionTitle: { color: '#1B2B40', fontSize: 17, fontWeight: '700' },
  seeAll: { color: '#143A73', fontSize: 13, fontWeight: '600' },
  categoryRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  categoryChip: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, flex: 1, minHeight: 82, justifyContent: 'center', paddingHorizontal: 5 },
  selectedCategory: { backgroundColor: '#D5F0FF' },
  categoryIcon: { color: '#143A73', fontSize: 20 },
  categoryText: { color: '#143A73', fontSize: 11, fontWeight: '600', marginTop: 7, textAlign: 'center' },
  productCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, flexDirection: 'row', marginTop: 12, minHeight: 98, padding: 10, shadowColor: '#143A73', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 1 },
  productImage: { alignItems: 'center', backgroundColor: '#D8E9FC', borderRadius: 15, height: 78, justifyContent: 'center', width: 78 },
  productImageAsset: { borderRadius: 15, height: '100%', width: '100%' },
  secondProductImage: { backgroundColor: '#F8E7D7' },
  productEmoji: { fontSize: 36 },
  productCopy: { flex: 1, marginHorizontal: 12 },
  productName: { color: '#1B2B40', fontSize: 14, fontWeight: '700' },
  productStore: { color: '#6B7F99', fontSize: 12, marginTop: 4 },
  productPrice: { color: '#143A73', fontSize: 13, fontWeight: '700', marginTop: 6 },
  addButton: { alignItems: 'center', backgroundColor: '#143A73', borderRadius: 12, elevation: 1, height: 38, justifyContent: 'center', width: 38 },
  addButtonDisabled: { backgroundColor: '#EEF2F6' },
  addButtonText: { color: '#D5F0FF', fontSize: 22, lineHeight: 24 },
  saveButton: { alignItems: 'center', height: 32, justifyContent: 'center', marginRight: 7, width: 28 },
  saveText: { color: '#143A73', fontSize: 22 },
  emptyText: { color: '#6B7F99', fontSize: 14, marginTop: 24, textAlign: 'center' },
  detailPanel: { backgroundColor: '#FFF', borderColor: '#A8C4E2', borderRadius: 18, borderWidth: 1, marginTop: 20, padding: 18 },
  detailTopBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  detailCartButton: { alignItems: 'center', backgroundColor: '#F3F7FC', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, justifyContent: 'center', minHeight: 42, position: 'relative', width: 42 },
  detailGallery: { position: 'relative' },
  detailGalleryCount: { backgroundColor: 'rgba(20, 58, 115, 0.82)', borderRadius: 12, bottom: 10, paddingHorizontal: 10, paddingVertical: 6, position: 'absolute', right: 10 },
  detailGalleryCountText: { color: '#FFF', fontSize: 11, fontWeight: '700' },
  detailImage: { borderRadius: 15, height: 190, width: '100%' },
  detailImageFallback: { alignItems: 'center', backgroundColor: '#E8F1FC', borderRadius: 15, height: 190, justifyContent: 'center', width: '100%' },
  detailEmoji: { fontSize: 50, textAlign: 'center' },
  detailTitleRow: { alignItems: 'center', flexDirection: 'row', marginTop: 12 },
  detailTitle: { color: '#143A73', flex: 1, fontSize: 20, fontWeight: '800', textAlign: 'left' },
  detailSaveButton: { alignItems: 'center', backgroundColor: '#F3F7FC', borderRadius: 22, height: 42, justifyContent: 'center', marginLeft: 8, width: 42 },
  detailRatingRow: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 10 },
  detailRatingStars: { color: '#9B6500', fontSize: 14, fontWeight: '800' },
  detailRatingCaption: { color: '#6B7F99', fontSize: 12 },
  detailSection: { marginTop: 22 },
  detailSectionHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  detailSectionTitle: { color: '#143A73', fontSize: 17, fontWeight: '800' },
  sizeChoice: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 12, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 9, padding: 12 },
  sizeChoiceSelected: { backgroundColor: '#F0F7F1', borderColor: '#4C9A6A' },
  sizeChoiceName: { color: '#1B2B40', fontSize: 14, fontWeight: '700' },
  sizeChoiceMeta: { color: '#6B7F99', fontSize: 12, marginTop: 4 },
  customQuantityInput: { backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, color: '#1B2B40', fontSize: 16, marginTop: 9, paddingHorizontal: 14, paddingVertical: 12 },
  detailPriceEstimate: { color: '#1D6A46', fontSize: 14, fontWeight: '800', marginTop: 8 },
  relatedProductCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 13, borderWidth: 1, flexDirection: 'row', marginTop: 10, padding: 10 },
  variantEditorHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 18 },
  variantEditorCard: { backgroundColor: '#F7FAFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, marginTop: 10, padding: 12 },
  variantAddButton: { alignItems: 'center', backgroundColor: '#EDF5FF', borderRadius: 10, flexDirection: 'row', gap: 5, marginLeft: 8, minHeight: 36, paddingHorizontal: 10 },
  variantAddButtonText: { color: '#143A73', fontSize: 12, fontWeight: '800' },
  detailMetaRow: { flexDirection: 'row', gap: 12, marginTop: 16 },
  detailMetaItem: { backgroundColor: '#F3F7FC', borderRadius: 12, flex: 1, padding: 12 },
  detailMetaLabel: { color: '#6B7F99', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  detailMetaValue: { color: '#143A73', fontSize: 14, fontWeight: '700', marginTop: 5 },
  orderStatus: { color: '#143A73', fontSize: 13, fontWeight: '600', marginTop: 14, textAlign: 'center' },
  emptyState: { alignItems: 'center', justifyContent: 'center', minHeight: 430, paddingHorizontal: 20 },
  emptyIconWrap: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 34, height: 88, justifyContent: 'center', width: 88 },
  emptyEmoji: { color: '#143A73', fontSize: 48 },
  emptyTitle: { color: '#143A73', fontSize: 22, fontWeight: '800', marginTop: 16 },
  cartHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  cartHeaderCopy: { flex: 1, paddingRight: 10 },
  cartCountBadge: { alignItems: 'center', alignSelf: 'flex-end', backgroundColor: '#D9EAFD', borderRadius: 16, flexDirection: 'row', gap: 7, marginBottom: 4, paddingHorizontal: 12, paddingVertical: 9 },
  cartCountText: { color: '#143A73', fontSize: 14, fontWeight: '800' },
  cartEmptyIconWrap: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 34, height: 88, justifyContent: 'center', width: 88 },
  cartRow: { alignItems: 'flex-start', backgroundColor: '#FFF', borderColor: '#CDE8FA', borderRadius: 18, borderWidth: 1.5, flexDirection: 'row', marginTop: 14, minHeight: 116, padding: 12 },
  cartRowUnselected: { opacity: 0.62 },
  cartSelectAllRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 18 },
  cartCategoryGroup: { marginTop: 18 },
  cartCategoryTitle: { color: '#143A73', fontSize: 16, fontWeight: '800' },
  cartCheckButton: { alignItems: 'center', borderColor: '#9DAFC3', borderRadius: 10, borderWidth: 1, height: 22, justifyContent: 'center', marginRight: 9, marginTop: 20, width: 22 },
  cartCheckButtonSelected: { backgroundColor: '#1D6A46', borderColor: '#1D6A46' },
  cartPromoButton: { alignItems: 'center', backgroundColor: '#F4F8FE', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flexDirection: 'row', marginTop: 18, minHeight: 68, padding: 12 },
  cartItemDetails: { flex: 1, marginLeft: 12 },
  cartProductImageFrame: { alignItems: 'center', backgroundColor: '#E8F1FC', borderRadius: 12, height: 62, justifyContent: 'center', overflow: 'hidden', width: 62 },
  cartProductImage: { height: '100%', width: '100%' },
  cartProductPrice: { color: '#143A73', fontSize: 13, fontWeight: '800', marginTop: 5 },
  cartProductMeta: { color: '#536A86', fontSize: 12, fontWeight: '600', marginTop: 5 },
  cartLineTotal: { color: '#143A73', fontSize: 16, fontWeight: '800', marginTop: 8 },
  cartAvailability: { color: '#6B7F99', fontSize: 11, marginTop: 5 },
  cartProductDescription: { color: '#536A86', fontSize: 12, lineHeight: 17, marginTop: 7 },
  cartQuantityControls: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: '#F3F7FC', borderColor: '#D6E4F2', borderRadius: 9, borderWidth: 1, flexDirection: 'row', marginTop: 10, overflow: 'hidden' },
  cartQuantityButton: { alignItems: 'center', height: 38, justifyContent: 'center', width: 38 },
  cartQuantityButtonDisabled: { opacity: 0.4 },
  cartQuantityText: { color: '#1B2B40', fontSize: 14, fontWeight: '700', minWidth: 30, textAlign: 'center' },
  cartRemoveButton: { alignItems: 'center', backgroundColor: '#FFF7F6', borderColor: '#F0D8D5', borderRadius: 12, borderWidth: 1, height: 38, justifyContent: 'center', marginLeft: 8, width: 38 },
  cartItemActions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 4 },
  cartActionLink: { paddingHorizontal: 2, paddingVertical: 8 },
  cartSaveText: { color: '#6B7F70', fontSize: 12, fontWeight: '600' },
  cartRemoveText: { color: '#CF7067', fontSize: 12, fontWeight: '600' },
  cartSummaryCard: { backgroundColor: '#E8F2FA', borderColor: '#E8F2FA', borderRadius: 20, borderWidth: 1, marginTop: 22, padding: 20 },
  cartSummaryLine: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  cartSummaryLabel: { color: '#536A86', fontSize: 14, fontWeight: '500' },
  cartSummaryAmount: { color: '#1B2B40', fontSize: 15, fontWeight: '500' },
  cartSummaryTotal: { borderTopColor: '#CFDDE8', borderTopWidth: 1, marginTop: 12, paddingTop: 12 },
  cartSummaryTotalLabel: { color: '#1B2B40', fontSize: 15, fontWeight: '700' },
  cartSummaryTotalAmount: { color: '#1B2B40', fontSize: 17, fontWeight: '700' },
  cartSummaryHint: { color: '#7D91A8', fontSize: 12, marginTop: 8 },
  promoModalOverlay: { flex: 1, justifyContent: 'flex-end' },
  promoModalBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(13, 30, 50, 0.45)' },
  promoModalCard: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, paddingBottom: 34 },
  promoModalHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  promoCodeInput: { backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 12, borderWidth: 1, color: '#1B2B40', fontSize: 16, marginBottom: 14, paddingHorizontal: 14, paddingVertical: 13 },
  cartCheckoutButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 14, elevation: 2, flexDirection: 'row', justifyContent: 'center', marginTop: 14, minHeight: 54, paddingHorizontal: 18, shadowColor: '#0F3D6E', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  cartCheckoutText: { color: '#FFF', fontSize: 16, fontWeight: '800', marginRight: 10 },
  shoppingSafeArea: { backgroundColor: '#FFF' },
  shoppingContainer: { backgroundColor: '#FFF' },
  shoppingStickyFooter: { alignItems: 'center', backgroundColor: '#F4F8FC', borderTopColor: '#D9E5F0', borderTopWidth: 1, flexDirection: 'row', gap: 14, justifyContent: 'space-between', marginHorizontal: -22, paddingHorizontal: 22, paddingVertical: 14 },
  shoppingFooterTotal: { flex: 1 },
  shoppingFooterLabel: { color: '#5D7189', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  shoppingFooterAmount: { color: '#143A73', fontSize: 24, fontWeight: '900', marginTop: 3 },
  shoppingFooterHint: { color: '#73849A', fontSize: 11, fontWeight: '600', marginTop: 2 },
  shoppingFooterButton: { alignItems: 'center', backgroundColor: '#0F6B46', borderRadius: 14, elevation: 2, flexDirection: 'row', gap: 9, justifyContent: 'center', minHeight: 54, minWidth: 170, paddingHorizontal: 17, shadowColor: '#0F6B46', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  shoppingFooterButtonDisabled: { backgroundColor: '#B7C7D9' },
  shoppingFooterButtonText: { color: '#FFF', fontSize: 15, fontWeight: '800', textAlign: 'center' },
  guestCheckoutCard: { alignItems: 'center', backgroundColor: '#F7FAFF', borderColor: '#C9DBF3', borderRadius: 18, borderWidth: 1, marginTop: 24, padding: 18 },
  guestCheckoutIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 28, height: 56, justifyContent: 'center', width: 56 },
  guestCheckoutTitle: { color: '#143A73', fontSize: 20, fontWeight: '800', marginTop: 14 },
  guestCheckoutDescription: { color: '#536A86', fontSize: 14, lineHeight: 21, marginTop: 8, textAlign: 'center' },
  removeText: { color: '#B14C4C', fontSize: 12, fontWeight: '600' },
  orderBanner: { backgroundColor: '#D9EAFD', borderRadius: 14, marginTop: 24, padding: 16 },
  orderBannerTitle: { color: '#143A73', fontSize: 16, fontWeight: '800' },
  orderBannerText: { color: '#536A86', fontSize: 13, marginTop: 5 },
  statusText: { color: '#143A73', fontSize: 11, fontWeight: '700' },
  trackingCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, flexDirection: 'row', marginTop: 24, minHeight: 92, padding: 14 },
  substitutionOfferCard: { marginBottom: 8 },
  substitutionBuyerOffer: { backgroundColor: '#F2F7FF', borderRadius: 12, marginTop: 8, padding: 11 },
  substitutionOfferText: { color: '#536A86', fontSize: 12, lineHeight: 18, marginTop: 4 },
  substitutionResponseRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  substitutionAcceptButton: { alignItems: 'center', backgroundColor: '#0F6B46', borderRadius: 10, justifyContent: 'center', minHeight: 38, paddingHorizontal: 14 },
  substitutionAcceptText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  substitutionDeclineButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 10, borderWidth: 1, justifyContent: 'center', minHeight: 38, paddingHorizontal: 14 },
  substitutionDeclineText: { color: '#536A86', fontSize: 12, fontWeight: '700' },
  orderFeatureSection: { marginTop: 24 },
  featureCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, marginTop: 10, padding: 13 },
  ratingChoices: { flexDirection: 'row', gap: 7, marginTop: 10 },
  ratingChoice: { alignItems: 'center', backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 10, borderWidth: 1, height: 38, justifyContent: 'center', width: 40 },
  ratingChoiceSelected: { backgroundColor: '#FFF1D6', borderColor: '#E5B85C' },
  ratingChoiceText: { color: '#9AA9BA', fontSize: 21 },
  ratingChoiceTextSelected: { color: '#A15C00' },
  issueTypeChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 },
  issueTypeChoice: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  issueTypeChoiceSelected: { backgroundColor: '#143A73', borderColor: '#143A73' },
  issueTypeChoiceDisabled: { backgroundColor: '#EEF2F6', borderColor: '#D4DEE8', opacity: 0.72 },
  issueTypeChoiceText: { color: '#536A86', fontSize: 11, fontWeight: '700', textTransform: 'capitalize' },
  issueTypeChoiceTextSelected: { color: '#FFF' },
  issueTypeChoiceTextDisabled: { color: '#8A99AA' },
  riderMapCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, marginTop: 18, overflow: 'hidden', padding: 14 },
  riderMap: { borderRadius: 12, height: 260, marginTop: 12, overflow: 'hidden', width: '100%' },
  riderMapError: { alignItems: 'center', backgroundColor: '#F3F7FC', justifyContent: 'center', padding: 20 },
  riderMapUpdated: { color: '#536A86', fontSize: 12, marginTop: 8 },
  riderMapPrivacy: { color: '#6B7F99', fontSize: 11, lineHeight: 16, marginTop: 10 },
  timeline: { marginTop: 26, paddingLeft: 8 },
  timelineStep: { alignItems: 'center', flexDirection: 'row', gap: 14, minHeight: 64 },
  timelineDot: { alignItems: 'center', borderColor: '#A8C4E2', borderRadius: 12, borderWidth: 2, height: 24, justifyContent: 'center', width: 24 },
  timelineDotComplete: { backgroundColor: '#143A73', borderColor: '#143A73' },
  timelineCheck: { color: '#D5F0FF', fontSize: 14, fontWeight: '800' },
  deliveryAddress: { backgroundColor: '#D9EAFD', borderRadius: 14, marginTop: 18, padding: 16 },
  supportOptions: { marginBottom: 28, marginTop: 24 },
  supportOption: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flexDirection: 'row', marginBottom: 10, minHeight: 76, paddingHorizontal: 14 },
  supportIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 18, color: '#143A73', fontSize: 20, height: 36, lineHeight: 36, textAlign: 'center', width: 36 },
  supportArrow: { color: '#143A73', fontSize: 25 },
  questionRow: { alignItems: 'center', borderBottomColor: '#D6E4F2', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 52 },
  questionText: { color: '#1B2B40', fontSize: 14 },
  toast: { backgroundColor: '#143A73', borderRadius: 12, marginHorizontal: 24, marginBottom: 8, marginTop: 8, paddingHorizontal: 16, paddingVertical: 11 },
  toastText: { color: '#FFF', fontSize: 13, fontWeight: '600', textAlign: 'center' },
  notificationCard: { alignItems: 'flex-start', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, flexDirection: 'row', marginTop: 12, padding: 14 },
  notificationCardUnread: { backgroundColor: '#F3F8FF', borderColor: '#8FB8E8' },
  notificationNewOrderCard: { borderColor: '#8BC9A5', borderLeftWidth: 4 },
  notificationNewOrderCardUnread: { backgroundColor: '#EFFAF3', borderColor: '#42A66B' },
  notificationDeliveryCard: { borderColor: '#8BC9A5', borderLeftWidth: 4 },
  notificationDeliveryCardUnread: { backgroundColor: '#EFFAF3', borderColor: '#42A66B' },
  notificationIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 18, height: 38, justifyContent: 'center', marginRight: 12, width: 38 },
  notificationNewOrderIcon: { backgroundColor: '#D8F2E2' },
  notificationDeliveryIcon: { backgroundColor: '#D8F2E2' },
  notificationCopy: { flex: 1 },
  notificationTitle: { color: '#143A73', fontSize: 15, fontWeight: '800' },
  notificationNewOrderTitle: { color: '#0F6B46' },
  notificationNewOrderLabel: { color: '#0F6B46', fontSize: 10, fontWeight: '900', letterSpacing: 0.8, marginBottom: 3 },
  notificationBody: { color: '#536A86', fontSize: 13, lineHeight: 19, marginTop: 5 },
  notificationTime: { color: '#7D91A8', fontSize: 11, marginTop: 8 },
  notificationUnreadDot: { backgroundColor: '#1B67BA', borderRadius: 5, height: 9, marginLeft: 8, marginTop: 4, width: 9 },
  notificationDeliveryUnreadDot: { backgroundColor: '#0F6B46' },
  notificationCountPill: { backgroundColor: '#D9EAFD', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7 },
  notificationCountText: { color: '#143A73', fontSize: 12, fontWeight: '800' },
  notificationSetup: { backgroundColor: '#FFF8E8', borderRadius: 12, marginTop: 14, padding: 12 },
  notificationSetupHint: { color: '#76520E', fontSize: 13, lineHeight: 19 },
  enableBrowserPushButton: { alignSelf: 'flex-start', backgroundColor: '#143A73', borderRadius: 10, elevation: 1, justifyContent: 'center', marginTop: 10, minHeight: 38, paddingHorizontal: 13 },
  enableBrowserPushButtonText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  paymentOption: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flexDirection: 'row', marginTop: 10, minHeight: 68, paddingHorizontal: 14 },
  paymentRadioEmpty: { borderColor: '#A8C4E2', borderRadius: 11, borderWidth: 2, height: 22, width: 22 },
  selectedPayment: { backgroundColor: '#D5F0FF', borderColor: '#8FB8E8' },
  paymentIcon: { color: '#143A73', fontSize: 22, width: 30 },
  paymentSetupNotice: { alignItems: 'flex-start', backgroundColor: '#FFF8E8', borderColor: '#F0D8A5', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 10, marginTop: 16, padding: 14 },
  paymentSetupNoticeText: { color: '#76520E', flex: 1, fontSize: 13, lineHeight: 19 },
  checkoutAddressCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, marginTop: 12, padding: 15 },
  checkoutAddressHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  checkoutSectionTitle: { color: '#143A73', fontSize: 18, fontWeight: '700', marginTop: 16 },
  checkoutChangeText: { color: '#5476FF', fontSize: 14, fontWeight: '600' },
  checkoutAddressText: { color: '#1B2B40', fontSize: 15, lineHeight: 23, marginTop: 8 },
  checkoutAddressInput: { borderColor: '#D8E2D6', borderRadius: 12, borderWidth: 1, color: '#1B2B40', fontSize: 15, lineHeight: 23, marginTop: 10, minHeight: 54, paddingHorizontal: 12, paddingVertical: 10, textAlignVertical: 'top' },
  checkoutAddressHint: { color: '#6B7F70', fontSize: 12, lineHeight: 18, marginTop: 8 },
  checkoutDivider: { backgroundColor: '#E1E5E8', height: 1, marginTop: 24 },
  radioLabel: { color: '#143A73', fontSize: 20, fontWeight: '800' },
  totalCard: { alignItems: 'center', borderTopColor: '#D6E4F2', borderTopWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 24, paddingTop: 18 },
  totalValue: { color: '#143A73', fontSize: 20, fontWeight: '800' },
  checkoutCostCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, marginTop: 22, padding: 16 },
  checkoutCostCardBlue: { backgroundColor: '#E8F2FA', borderColor: '#CDE8FA', borderRadius: 18, marginTop: 28, padding: 18 },
  checkoutCostTitle: { color: '#143A73', fontSize: 18, fontWeight: '800', marginBottom: 8 },
  checkoutCostRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 42 },
  checkoutCostLabel: { color: '#536A86', flex: 1, fontSize: 14 },
  checkoutCostValue: { color: '#1B2B40', fontSize: 14, fontWeight: '700' },
  checkoutFeeCopy: { flex: 1 },
  checkoutFeeHint: { color: '#7D91A8', fontSize: 11, lineHeight: 16, marginTop: 2 },
  checkoutGrandTotal: { borderTopColor: '#D6E4F2', borderTopWidth: 1, marginTop: 7, paddingTop: 8 },
  checkoutGrandTotalLabel: { color: '#143A73', flex: 1, fontSize: 16, fontWeight: '800' },
  checkoutGrandTotalValue: { color: '#143A73', fontSize: 19, fontWeight: '800' },
  metricsRow: { flexDirection: 'row', gap: 12, marginTop: 28 },
  metric: { backgroundColor: '#D9EAFD', borderRadius: 16, flex: 1, minHeight: 88, justifyContent: 'center', paddingHorizontal: 15 },
  metricValue: { color: '#143A73', fontSize: 24, fontWeight: '800' },
  metricLabel: { color: '#536A86', fontSize: 12, marginTop: 5 },
  quickActions: { flexDirection: 'row', gap: 12, marginTop: 14 },
  quickAction: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flex: 1, minHeight: 82, justifyContent: 'center' },
  quickActionIcon: { color: '#143A73', fontSize: 24, fontWeight: '700' },
  quickActionText: { color: '#143A73', fontSize: 12, fontWeight: '700', marginTop: 6 },
  sellerOrder: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, minHeight: 68, paddingHorizontal: 14 },
  statusPill: { backgroundColor: '#D9EAFD', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  statusPillText: { color: '#143A73', fontSize: 11, fontWeight: '700' },
  signOutButton: { alignItems: 'center', marginTop: 26, paddingVertical: 12 },
  signOutText: { color: '#B14C4C', fontSize: 14, fontWeight: '600' },
  deliveryStatusCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 28, padding: 16 },
  deliveryStatus: { color: '#143A73', fontSize: 20, fontWeight: '800', marginTop: 4 },
  adminCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 12, minHeight: 76, paddingHorizontal: 14 },
  adminPanel: { alignSelf: 'center', maxWidth: 1040, width: '100%' },
  adminHeader: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 16 },
  adminHeaderCopy: { flex: 1, minWidth: 220, paddingRight: 12 },
  adminEyebrow: { color: '#0F6B46', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  adminTitle: { color: '#143A73', fontSize: 28, fontWeight: '800', letterSpacing: -0.8, marginTop: 4 },
  adminSubtitle: { color: '#536A86', fontSize: 13, lineHeight: 19, marginTop: 4 },
  adminHeaderActions: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 8 },
  adminIconButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 12, borderWidth: 1, elevation: 1, height: 42, justifyContent: 'center', width: 42 },
  adminSignOutButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#E7D2D2', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 5, minHeight: 42, paddingHorizontal: 11 },
  adminSignOutText: { color: '#9C3D3D', fontSize: 12, fontWeight: '700' },
  adminTabBar: { marginHorizontal: -8, marginTop: 20 },
  adminTabScroll: { gap: 8, paddingHorizontal: 8, paddingBottom: 4 },
  adminTab: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 11, borderWidth: 1, flexDirection: 'row', gap: 7, minHeight: 42, paddingHorizontal: 12 },
  adminTabActive: { backgroundColor: '#0F3D6E', borderColor: '#0F3D6E' },
  adminTabText: { color: '#536A86', fontSize: 12, fontWeight: '700' },
  adminTabTextActive: { color: '#FFF' },
  adminSearchBox: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 8, marginTop: 18, minHeight: 46, paddingHorizontal: 12 },
  adminSearchInput: { color: '#1B2B40', flex: 1, fontSize: 14, height: 44 },
  adminMetricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 },
  adminMetricCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 15, borderWidth: 1, flexGrow: 1, flexBasis: 140, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', minHeight: 82, padding: 14 },
  adminMetricLabel: { color: '#536A86', flexBasis: '75%', fontSize: 12, fontWeight: '700' },
  adminMetricValue: { color: '#143A73', flexBasis: '75%', fontSize: 25, fontWeight: '800', marginTop: 6 },
  adminAttentionCard: { alignItems: 'center', backgroundColor: '#FFF9F1', borderColor: '#F1D9B6', borderRadius: 14, borderWidth: 1, flexDirection: 'row', gap: 11, marginTop: 14, padding: 14 },
  adminAttentionIcon: { alignItems: 'center', backgroundColor: '#FCE8D9', borderRadius: 12, height: 40, justifyContent: 'center', width: 40 },
  adminAttentionCopy: { flex: 1 },
  adminAttentionTitle: { color: '#1B2B40', fontSize: 14, fontWeight: '800' },
  adminAttentionSubtitle: { color: '#7A5A36', fontSize: 12, marginTop: 3 },
  adminSectionHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 22, marginBottom: 8 },
  adminSectionTitle: { color: '#1B2B40', fontSize: 17, fontWeight: '800' },
  adminSeeAll: { color: '#0F3D6E', fontSize: 12, fontWeight: '800' },
  adminCount: { color: '#6B7F99', fontSize: 11, fontWeight: '600' },
  adminListCard: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 13, borderWidth: 1, flexDirection: 'row', gap: 10, justifyContent: 'space-between', marginTop: 8, minHeight: 68, paddingHorizontal: 13, paddingVertical: 11 },
  adminIssueContent: { flex: 1, minWidth: 0 },
  adminIssueActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 },
  adminListMain: { flex: 1, minWidth: 0 },
  adminListEnd: { alignItems: 'flex-end', gap: 6, maxWidth: 140 },
  adminListTitle: { color: '#1B2B40', fontSize: 13, fontWeight: '800' },
  adminListSub: { color: '#6B7F99', fontSize: 11, lineHeight: 16, marginTop: 3 },
  adminListDate: { color: '#7D91A8', fontSize: 10, marginTop: 4 },
  adminListAmount: { color: '#143A73', fontSize: 12, fontWeight: '800' },
  adminStatusPill: { alignSelf: 'flex-start', borderRadius: 999, maxWidth: 130, paddingHorizontal: 8, paddingVertical: 5 },
  adminStatusPositive: { backgroundColor: '#E4F4EC' },
  adminStatusPending: { backgroundColor: '#FFF1D6' },
  adminStatusNeutral: { backgroundColor: '#EAF0F8' },
  adminStatusText: { fontSize: 10, fontWeight: '800', textTransform: 'capitalize' },
  adminStatusPositiveText: { color: '#0F6B46' },
  adminStatusPendingText: { color: '#98651A' },
  adminStatusNeutralText: { color: '#536A86' },
  adminVerificationHeader: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  adminHelper: { color: '#536A86', fontSize: 12, lineHeight: 18, marginBottom: 6 },
  adminSubheading: { color: '#536A86', fontSize: 13, fontWeight: '800', marginTop: 22 },
  adminProductAction: { alignItems: 'center', borderColor: '#C9DBF3', borderRadius: 9, borderWidth: 1, marginTop: 4, paddingHorizontal: 11, paddingVertical: 7 },
  adminProductActionText: { color: '#0F3D6E', fontSize: 11, fontWeight: '800' },
  adminLoading: { color: '#536A86', fontSize: 13, marginTop: 18, textAlign: 'center' },
  adminEmpty: { color: '#6B7F99', fontSize: 13, marginTop: 16, textAlign: 'center' },
  verificationRequestCard: { backgroundColor: '#FFF', borderColor: '#C9DBF3', borderRadius: 16, borderWidth: 1, marginTop: 12, padding: 14 },
  verificationDocumentRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  verificationDocumentImage: { backgroundColor: '#EAF3FF', borderRadius: 10, height: 100, width: '48%' },
  verificationDocumentGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  verificationDocumentCard: { backgroundColor: '#F7FAFF', borderRadius: 10, flexBasis: '48%', flexGrow: 1, overflow: 'hidden' },
  verificationDocumentImageLarge: { backgroundColor: '#EAF3FF', height: 140, width: '100%' },
  verificationDocumentLabel: { color: '#536A86', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 6 },
  adminMissingDocuments: { color: '#9C3D3D', fontSize: 12, fontWeight: '700', lineHeight: 18, marginTop: 10 },
  verificationStoreName: { color: '#143A73', fontSize: 17, fontWeight: '800' },
  verificationRequestText: { color: '#536A86', fontSize: 13, lineHeight: 19, marginTop: 6 },
  verificationRequestOwner: { color: '#1B2B40', fontSize: 13, fontWeight: '700', marginTop: 12 },
  verificationContact: { alignSelf: 'flex-start', marginTop: 4, paddingVertical: 3 },
  verificationContactText: { color: '#0F3D6E', fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },
  verificationActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  verificationApproveButton: { alignItems: 'center', backgroundColor: '#0F6B46', borderRadius: 11, elevation: 1, flex: 1, justifyContent: 'center', minHeight: 44, paddingHorizontal: 10 },
  verificationApproveText: { color: '#FFF', fontSize: 14, fontWeight: '800' },
  verificationRejectButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#E2C2C2', borderRadius: 11, borderWidth: 1, flex: 1, justifyContent: 'center', minHeight: 44, paddingHorizontal: 10 },
  verificationRejectText: { color: '#9C3D3D', fontSize: 14, fontWeight: '800' },
  dashboardNotice: { color: '#143A73', fontSize: 13, fontWeight: '600', marginTop: 12, textAlign: 'center' },
  profileHeader: { alignItems: 'center', flexDirection: 'row', marginTop: 28 },
  avatar: { alignItems: 'center', backgroundColor: '#143A73', borderRadius: 32, height: 64, justifyContent: 'center', marginRight: 14, width: 64 },
  avatarText: { color: '#D5F0FF', fontSize: 28, fontWeight: '800' },
  profileTopBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  profileHero: { alignItems: 'center', backgroundColor: '#143A73', borderRadius: 24, flexDirection: 'row', marginTop: 16, padding: 20 },
  profileAvatarLarge: { alignItems: 'center', backgroundColor: '#D5F0FF', borderColor: '#FFF', borderRadius: 34, borderWidth: 3, height: 68, justifyContent: 'center', marginRight: 16, width: 68 },
  profileAvatarLargeText: { color: '#143A73', fontSize: 30, fontWeight: '800' },
  profileAvatarImage: { borderRadius: 31, height: 62, width: 62 },
  profileAvatarEdit: { alignItems: 'center', backgroundColor: '#0F6B46', borderColor: '#FFF', borderRadius: 12, borderWidth: 1, bottom: -3, height: 24, justifyContent: 'center', position: 'absolute', right: -3, width: 24 },
  profilePhotoAction: { alignSelf: 'flex-start', marginLeft: 12, marginTop: 8, paddingVertical: 6 },
  profilePhotoActionText: { color: '#143A73', fontSize: 13, fontWeight: '700' },
  profileHeroCopy: { flex: 1 },
  profileRoleBadge: { alignSelf: 'flex-start', backgroundColor: '#D9EAFD', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  profileRoleBadgeText: { color: '#143A73', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  profileHeroName: { color: '#FFF', fontSize: 21, fontWeight: '800', marginTop: 8 },
  profileHeroEmail: { color: '#D5F0FF', fontSize: 12, marginTop: 4 },
  profileStatsRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  profileStatCard: { backgroundColor: '#D9EAFD', borderRadius: 16, flex: 1, minHeight: 76, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  profileStatValue: { color: '#143A73', fontSize: 20, fontWeight: '800' },
  profileStatLabel: { color: '#536A86', fontSize: 11, marginTop: 5 },
  profileAppearanceCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, marginTop: 20, padding: 16 },
  profileAppearanceTitle: { color: '#1B2B40', fontSize: 16, fontWeight: '800' },
  profileAppearanceDescription: { color: '#667C96', fontSize: 12, lineHeight: 18, marginTop: 4 },
  profileAppearanceOptions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  profileAppearanceOption: { alignItems: 'center', backgroundColor: '#F2F7FF', borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, flex: 1, justifyContent: 'center', minHeight: 42, paddingHorizontal: 8 },
  profileAppearanceOptionSelected: { backgroundColor: '#D9EAFD', borderColor: '#1B4D8F' },
  profileAppearanceOptionText: { color: '#536A86', fontSize: 13, fontWeight: '700' },
  profileAppearanceOptionTextSelected: { color: '#143A73', fontWeight: '800' },
  profileSectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10, marginTop: 26 },
  profileSectionTitle: { color: '#1B2B40', fontSize: 20, fontWeight: '800', marginBottom: 10, marginTop: 24 },
  profileInlineAction: { paddingHorizontal: 10, paddingVertical: 8 },
  profileInlineActionText: { color: '#0F3D6E', fontSize: 14, fontWeight: '800' },
  profileDetailsCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 20, borderWidth: 1, padding: 16 },
  payoutAccountCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 16, borderWidth: 1, marginTop: 16, padding: 16 },
  payoutAccountHint: { color: '#667C96', fontSize: 12, lineHeight: 18, marginBottom: 8, marginTop: 4 },
  payoutBankPicker: { borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, marginBottom: 12, minHeight: 50, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  payoutBankPickerText: { color: '#1B2B40', fontSize: 14, fontWeight: '700' },
  payoutBankPickerCode: { color: '#667C96', fontSize: 11, marginTop: 3 },
  payoutBankModalBackdrop: { backgroundColor: 'rgba(10, 25, 45, 0.55)', flex: 1, justifyContent: 'center', padding: 20 },
  payoutBankModalCard: { backgroundColor: '#FFF', borderRadius: 16, maxHeight: '80%', padding: 16 },
  payoutBankModalTitle: { color: '#143A73', fontSize: 18, fontWeight: '800', marginBottom: 12 },
  payoutBankSearch: { borderColor: '#C9D8E8', borderRadius: 10, borderWidth: 1, color: '#1B2B40', marginBottom: 8, minHeight: 44, paddingHorizontal: 12 },
  payoutBankOption: { alignItems: 'center', borderBottomColor: '#E8EFF7', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 44, paddingVertical: 8 },
  payoutBankOptionName: { color: '#1B2B40', flex: 1, fontSize: 13, fontWeight: '600' },
  payoutBankOptionCode: { color: '#667C96', fontSize: 12, marginLeft: 8 },
  payoutBankModalClose: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 10, marginTop: 12, minHeight: 42, justifyContent: 'center' },
  payoutHistory: { borderTopColor: '#D6E4F2', borderTopWidth: 1, marginTop: 14, paddingTop: 12 },
  payoutHistoryTitle: { color: '#143A73', fontSize: 14, fontWeight: '800', marginBottom: 6 },
  payoutHistoryRow: { alignItems: 'center', borderBottomColor: '#E8EFF7', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9 },
  payoutHistoryCopy: { flex: 1, paddingRight: 8 },
  payoutHistoryAmount: { color: '#1B2B40', fontSize: 13, fontWeight: '800' },
  payoutHistoryMeta: { color: '#667C96', fontSize: 11, marginTop: 3 },
  profileDetailRow: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 56 },
  profileDetailIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 18, height: 36, justifyContent: 'center', width: 36 },
  profileDetailGlyph: { color: '#143A73', fontSize: 19, fontWeight: '700' },
  profileDetailCopy: { flex: 1 },
  profileDetailDivider: { backgroundColor: '#E7EEF7', height: 1, marginVertical: 10 },
  profileDetailHint: { color: '#6B7F99', fontSize: 12, lineHeight: 17, marginTop: 4 },
  profileEditActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 12 },
  profileCancelButton: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#C9D8E8', borderRadius: 12, borderWidth: 1, justifyContent: 'center', minHeight: 44, paddingHorizontal: 16 },
  profileCancelText: { color: '#143A73', fontSize: 13, fontWeight: '700' },
  profileSaveButton: { alignItems: 'center', backgroundColor: '#0F3D6E', borderRadius: 12, elevation: 1, justifyContent: 'center', minHeight: 44, paddingHorizontal: 18 },
  profileSaveText: { color: '#FFF', fontSize: 13, fontWeight: '800' },
  profileEditProfileButton: { alignItems: 'center', backgroundColor: '#EDF5FF', borderColor: '#D2E0EF', borderRadius: 12, borderWidth: 1, justifyContent: 'center', marginTop: 16, minHeight: 46, paddingHorizontal: 12 },
  profileEditProfileText: { color: '#143A73', fontSize: 14, fontWeight: '800' },
  profileShortcuts: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 20, borderWidth: 1, marginTop: 2, paddingHorizontal: 14 },
  profileShortcut: { alignItems: 'center', borderBottomColor: '#E7EEF7', borderBottomWidth: 1, flexDirection: 'row', minHeight: 56, paddingHorizontal: 4 },
  profileShortcutIcon: { alignItems: 'center', color: '#143A73', fontSize: 20, fontWeight: '700', textAlign: 'center', width: 32 },
  profileShortcutLabel: { color: '#1B2B40', flex: 1, fontSize: 14, fontWeight: '600', marginLeft: 10 },
  profileShortcutArrow: { color: '#536A86', fontSize: 14, fontWeight: '700' },
  profileSignOutButton: { alignItems: 'center', backgroundColor: '#FFF', borderColor: '#F0D8D8', borderRadius: 13, borderWidth: 1, justifyContent: 'center', marginBottom: 8, marginTop: 20, minHeight: 50 },
  profileSignOutText: { color: '#B14C4C', fontSize: 15, fontWeight: '800' },
  profileDeleteAccountButton: { alignItems: 'center', backgroundColor: '#FFF7F6', borderColor: '#E8C7C4', borderRadius: 13, borderWidth: 1, justifyContent: 'center', marginBottom: 18, minHeight: 50 },
  profileDeleteAccountText: { color: '#9F3030', fontSize: 15, fontWeight: '800' },
  accountDeleteModalOverlay: { alignItems: 'center', backgroundColor: 'rgba(12, 28, 48, 0.6)', flex: 1, justifyContent: 'center', padding: 22 },
  accountDeleteModalCard: { backgroundColor: '#FFF', borderRadius: 20, maxWidth: 480, padding: 22, width: '100%' },
  accountDeleteModalTitle: { color: '#143A73', fontSize: 21, fontWeight: '800' },
  accountDeleteModalCopy: { color: '#536A86', fontSize: 14, lineHeight: 21, marginTop: 10 },
  accountDeleteConfirmButton: { alignItems: 'center', backgroundColor: '#A63131', borderRadius: 12, elevation: 1, justifyContent: 'center', marginTop: 18, minHeight: 48, paddingHorizontal: 14 },
  accountDeleteConfirmText: { color: '#FFF', fontSize: 14, fontWeight: '800' },
  accountDeleteCancelButton: { alignItems: 'center', justifyContent: 'center', marginTop: 12, minHeight: 44 },
  accountDeleteCancelText: { color: '#143A73', fontSize: 14, fontWeight: '700' },
  profileName: { color: '#143A73', fontSize: 18, fontWeight: '800' },
  profileEmail: { color: '#6B7F99', fontSize: 13, marginTop: 4 },
  profileCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 14, borderWidth: 1, marginTop: 16, padding: 16 },
  profileLabel: { color: '#6B7F99', fontSize: 12, fontWeight: '600' },
  profileValue: { color: '#1B2B40', fontSize: 16, fontWeight: '700', marginTop: 6 },
  profileAction: { marginTop: 12 },
  profileActionText: { color: '#143A73', fontSize: 13, fontWeight: '700' },
  deliveryHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 32, marginTop: 16 },
  deliveryProfileButton: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#D6E4F2', borderRadius: 13, borderWidth: 1, elevation: 1, height: 44, justifyContent: 'center', width: 44 },
  deliveryProfileIcon: { color: '#143A73', fontSize: 23, lineHeight: 28 },
  deliveryEyebrow: { color: '#6B7F99', fontSize: 13, fontWeight: '600', letterSpacing: 0.3 },
  deliveryHeroTitle: { color: '#143A73', fontSize: 38, fontWeight: '800', letterSpacing: -1.2, marginTop: 14 },
  deliverySubtitle: { color: '#536A86', fontSize: 16, lineHeight: 24, marginTop: 10 },
  riderVerificationPanel: { backgroundColor: '#F2F7FF', borderColor: '#C9DBF3', borderRadius: 15, borderWidth: 1, marginTop: 16, padding: 13 },
  riderVerificationHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  riderVerificationTitle: { color: '#143A73', fontSize: 16, fontWeight: '800' },
  riderVerificationCopy: { color: '#536A86', fontSize: 12, lineHeight: 18, marginTop: 8 },
  deliveryMetrics: { flexDirection: 'row', gap: 12, marginTop: 24 },
  deliveryMetric: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 18, flex: 1, flexDirection: 'row', gap: 12, minHeight: 76, paddingHorizontal: 16 },
  riderEarningsCard: { backgroundColor: '#143A73', borderRadius: 18, marginTop: 14, padding: 16 },
  riderEarningsEyebrow: { color: '#C9DFFF', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  riderEarningsToday: { color: '#FFF', fontSize: 28, fontWeight: '800', marginTop: 6 },
  riderEarningsDetails: { borderTopColor: '#41618B', borderTopWidth: 1, flexDirection: 'row', gap: 8, marginTop: 13, paddingTop: 11 },
  riderEarningsDetail: { flex: 1 },
  riderEarningsAmount: { color: '#FFF', fontSize: 13, fontWeight: '800' },
  riderEarningsLabel: { color: '#D9ECFF', fontSize: 9, lineHeight: 13, marginTop: 4 },
  riderEarningsNote: { color: '#C9DFFF', fontSize: 10, lineHeight: 15, marginTop: 12 },
  deliveryMetricValue: { color: '#143A73', fontSize: 30, fontWeight: '800' },
  deliveryMetricLabel: { color: '#536A86', flex: 1, fontSize: 13, lineHeight: 18 },
  deliverySectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14, marginTop: 32 },
  deliverySectionTitle: { color: '#1B2B40', fontSize: 24, fontWeight: '800', letterSpacing: -0.5, marginTop: 28 },
  deliveryAvailability: { alignItems: 'center', flexDirection: 'row', gap: 6, paddingVertical: 8 },
  deliveryAvailabilityDot: { backgroundColor: '#A8C4E2', borderRadius: 5, height: 9, width: 9 },
  deliveryAvailabilityDotOn: { backgroundColor: '#2D8A59' },
  deliveryAvailabilityText: { color: '#536A86', fontSize: 12, fontWeight: '700' },
  deliveryOrderCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 22, borderWidth: 1, marginTop: 2, padding: 18 },
  deliveryFeeSummaryRow: { alignItems: 'center', borderBottomColor: '#E8EFF7', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10 },
  deliveryOrderTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  deliveryOrderId: { color: '#1B2B40', fontSize: 18, fontWeight: '800' },
  deliveryStatusPill: { backgroundColor: '#D9EAFD', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  deliveryStatusPillText: { color: '#143A73', fontSize: 12, fontWeight: '800' },
  deliveryAssignmentMeta: { color: '#6B7F99', fontSize: 13, marginTop: 16 },
  deliveryProgress: { flexDirection: 'row', gap: 8, marginTop: 18 },
  deliveryProgressLine: { backgroundColor: '#D6E4F2', borderRadius: 999, flex: 1, height: 5 },
  deliveryProgressActive: { backgroundColor: '#143A73' },
  deliveryProgressLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  deliveryProgressLabel: { color: '#536A86', flex: 1, fontSize: 12 },
  deliveryInfoRow: { alignItems: 'flex-start', flexDirection: 'row', gap: 12, marginTop: 22 },
  deliveryInfoIcon: { alignItems: 'center', backgroundColor: '#D9EAFD', borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  deliveryInfoGlyph: { color: '#143A73', fontSize: 24, fontWeight: '700' },
  deliveryInfoCopy: { flex: 1 },
  deliveryInfoEyebrow: { color: '#143A73', fontSize: 12, fontWeight: '800', letterSpacing: 0.2 },
  deliveryInfoTitle: { color: '#1B2B40', fontSize: 16, fontWeight: '700', marginTop: 5 },
  deliveryInfoBody: { color: '#6B7F99', fontSize: 14, lineHeight: 21, marginTop: 6 },
  deliveryRoute: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  deliveryCheckCard: { backgroundColor: '#EAF3FF', borderRadius: 16, marginTop: 20, padding: 16 },
  deliveryCheckTitle: { color: '#1B2B40', fontSize: 15, fontWeight: '800' },
  deliveryProofImage: { backgroundColor: '#D6E4F2', borderRadius: 14, height: 220, marginTop: 12, width: '100%' },
  deliveryPrimaryButton: { alignItems: 'center', backgroundColor: '#143A73', borderRadius: 14, elevation: 2, justifyContent: 'center', marginTop: 16, minHeight: 54, paddingHorizontal: 12, shadowColor: '#143A73', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 6 },
  deliveryPrimaryButtonContent: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  deliveryPrimaryButtonText: { color: '#FFF', fontSize: 16, fontWeight: '800', textAlign: 'center' },
  deliveryHint: { color: '#6B7F99', fontSize: 13, lineHeight: 20, marginTop: 14 },
  deliveryEmptyCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, marginTop: 2, padding: 20 },
  deliveryEmptyTitle: { color: '#1B2B40', fontSize: 17, fontWeight: '800' },
  deliveryEmptyText: { color: '#6B7F99', fontSize: 14, lineHeight: 21, marginTop: 6 },
  deliveryCompletedHeading: { marginBottom: 14, marginTop: 34 },
  deliveryCompletedCard: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, marginTop: 12, padding: 16 },
  remittancePanel: { backgroundColor: '#F4F8FD', borderColor: '#D6E4F2', borderRadius: 12, borderWidth: 1, marginTop: 12, padding: 12 },
  remittanceTitle: { color: '#143A73', fontSize: 13, fontWeight: '800' },
  remittanceHint: { color: '#536A86', fontSize: 12, lineHeight: 18, marginTop: 6 },
  remittanceStatus: { color: '#536A86', fontSize: 12, lineHeight: 18, marginTop: 6 },
  deliveryRemitButton: { alignItems: 'center', backgroundColor: '#0F6B46', borderRadius: 11, elevation: 1, justifyContent: 'center', marginTop: 8, minHeight: 44, paddingHorizontal: 10 },
  deliveryTabBar: { alignItems: 'center', backgroundColor: '#143A73', flexDirection: 'row', justifyContent: 'space-around', paddingBottom: Platform.OS === 'ios' ? 8 : 10, paddingHorizontal: 12, paddingTop: 12 },
  deliveryTab: { alignItems: 'center', flex: 1, minHeight: 48, justifyContent: 'center' },
  deliveryTabIcon: { color: '#FFF', fontSize: 22, height: 25 },
  deliveryTabLabel: { color: '#FFF', fontSize: 12, fontWeight: '600', marginTop: 3 },
  deliveryTabSelected: { color: '#D5F0FF', fontWeight: '800' },
  iosTabBar: { backgroundColor: '#FFF', borderColor: '#D6E4F2', borderRadius: 18, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-around', marginTop: 28, paddingBottom: Platform.OS === 'ios' ? 8 : 4, paddingTop: 8 },
  iosTab: { alignItems: 'center', flex: 1, minHeight: 45, paddingHorizontal: 2 },
  iosTabIcon: { color: '#7D91A8', fontSize: 19, height: 23 },
  iosTabLabel: { color: '#7D91A8', fontSize: 9, marginTop: 2, textAlign: 'center' },
  iosTabActive: { color: '#143A73', fontWeight: '700' },
});
