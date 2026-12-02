import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDeliveryFees } from './delivery-routing.ts';

test('charges two hundred naira per kilometre', () => {
  assert.deepEqual(calculateDeliveryFees([
    { market_area: 'Kubwa', distance_meters: 5000 },
  ]), [
    { market_area: 'kubwa', distance_meters: 5000, amount: 1000 },
  ]);
});

test('sums each store-to-buyer route for the same pickup area', () => {
  assert.deepEqual(calculateDeliveryFees([
    { market_area: 'Kubwa', distance_meters: 5000 },
    { market_area: ' kubwa ', distance_meters: 2500 },
    { market_area: 'Wuse', distance_meters: 1000 },
  ]), [
    { market_area: 'kubwa', distance_meters: 7500, amount: 1500 },
    { market_area: 'wuse', distance_meters: 1000, amount: 200 },
  ]);
});

test('rejects zero or invalid route distance', () => {
  assert.throws(() => calculateDeliveryFees([
    { market_area: 'Kubwa', distance_meters: 0 },
  ]), /routes are invalid/);
});
