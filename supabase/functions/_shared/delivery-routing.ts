import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

type StorePickup = {
  id: string;
  name: string;
  market_area: string | null;
  pickup_details: string | null;
};

type DeliveryFee = {
  market_area: string;
  distance_meters: number;
  amount: number;
};

export function calculateDeliveryFees(
  routes: Array<{ market_area: string; distance_meters: number }>,
): DeliveryFee[] {
  const groupedRoutes = new Map<string, { distanceMeters: number; totalAmount: number }>();
  for (const route of routes) {
    if (!route.market_area.trim() || !Number.isSafeInteger(route.distance_meters) || route.distance_meters <= 0) {
      throw new Error('One or more calculated delivery routes are invalid.');
    }
    const marketArea = route.market_area.trim().toLowerCase();
    const group = groupedRoutes.get(marketArea) || { distanceMeters: 0, totalAmount: 0 };
    group.distanceMeters += route.distance_meters;
    group.totalAmount += route.distance_meters * 0.2;
    groupedRoutes.set(marketArea, group);
  }
  return [...groupedRoutes.entries()].map(([market_area, route]) => ({
    market_area,
    distance_meters: route.distanceMeters,
    amount: Math.round(route.totalAmount * 100) / 100,
  }));
}

function normalizedArea(value: string | null) {
  return (value?.trim() || 'Unspecified market').toLowerCase();
}

async function getRoadDistanceMeters(
  origin: string,
  destination: string,
  apiKey: string,
) {
  const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'routes.distanceMeters',
    },
    body: JSON.stringify({
      origin: { address: origin },
      destination: { address: destination },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      computeAlternativeRoutes: false,
      units: 'METRIC',
      regionCode: 'NG',
    }),
  });
  if (!response.ok) throw new Error(`Google Routes could not calculate a delivery route (${response.status}).`);

  const payload = await response.json();
  const distanceMeters = payload?.routes?.[0]?.distanceMeters;
  if (!Number.isSafeInteger(distanceMeters) || distanceMeters <= 0) {
    throw new Error('A valid road route could not be found for one of the pickup locations.');
  }
  return distanceMeters as number;
}

export async function calculateAndSaveOrderDeliveryFees(
  admin: SupabaseClient,
  orderId: string,
  deliveryAddress: string,
  apiKey: string,
) {
  const { data: items, error: itemsError } = await admin.from('order_items')
    .select('product_id')
    .eq('order_id', orderId);
  if (itemsError) throw itemsError;
  if (!items?.length) throw new Error('The order has no pickup locations.');

  const productIds = [...new Set(items.map((item) => item.product_id as string))];
  const { data: products, error: productsError } = await admin.from('products')
    .select('id, store_id')
    .in('id', productIds);
  if (productsError) throw productsError;
  if ((products || []).length !== productIds.length) {
    throw new Error('One or more order items are missing a store pickup location.');
  }
  const storeIds = [...new Set((products || []).map((product) => product.store_id as string))];
  if (!storeIds.length) throw new Error('The order has no pickup locations.');

  const { data: stores, error: storesError } = await admin.from('stores')
    .select('id, name, market_area, pickup_details')
    .in('id', storeIds);
  if (storesError) throw storesError;
  const storesById = new Map((stores || []).map((store) => [store.id as string, store as StorePickup]));
  if (storesById.size !== storeIds.length) {
    throw new Error('One or more order items are missing a store pickup location.');
  }

  const pickupStores = storeIds.map((storeId) => {
    const store = storesById.get(storeId);
    if (!store?.pickup_details?.trim()) {
      throw new Error(`Add a complete pickup address for ${store?.name || 'each store'} before checkout.`);
    }
    return store;
  });

  const calculatedRoutes: Array<{ market_area: string; distance_meters: number }> = [];
  for (let index = 0; index < pickupStores.length; index += 5) {
    const batch = pickupStores.slice(index, index + 5);
    const distances = await Promise.all(batch.map((store) => getRoadDistanceMeters(
      `${store.pickup_details}, ${store.market_area || ''}, Nigeria`,
      `${deliveryAddress}, Nigeria`,
      apiKey,
    )));
    batch.forEach((store, batchIndex) => {
      calculatedRoutes.push({
        market_area: normalizedArea(store.market_area),
        distance_meters: distances[batchIndex],
      });
    });
  }

  const fees = calculateDeliveryFees(calculatedRoutes);
  const { error: saveError } = await admin.rpc('admin_set_order_delivery_route_fees', {
    p_order_id: orderId,
    p_delivery_fees: fees,
  });
  if (saveError) throw saveError;
  return fees;
}
