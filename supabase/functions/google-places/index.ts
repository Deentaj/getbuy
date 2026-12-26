import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
    },
  });
}

function requiredSetting(key: string) {
  const value = Deno.env.get(key);
  if (!value) throw new Error(`Google Places is not configured. Missing server setting: ${key}.`);
  return value;
}

function getArea(components: Array<{ longText?: string; types?: string[] }> = []) {
  const preferredTypes = [
    'neighborhood',
    'sublocality',
    'sublocality_level_1',
    'administrative_area_level_3',
    'locality',
    'administrative_area_level_2',
  ];
  for (const type of preferredTypes) {
    const component = components.find((item) => item.types?.includes(type));
    if (component?.longText) return component.longText;
  }
  return '';
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);

  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in is required.' }, 401);

    const supabaseUrl = requiredSetting('SUPABASE_URL');
    const anonKey = requiredSetting('SUPABASE_ANON_KEY');
    const token = authorization.slice('Bearer '.length);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) return respond({ error: 'Your session is invalid. Sign in again.' }, 401);

    const apiKey = requiredSetting('GOOGLE_MAPS_API_KEY');
    const payload = await request.json() as {
      action?: string;
      query?: string;
      placeId?: string;
      latitude?: number;
      longitude?: number;
    };

    if (payload.action === 'reverseGeocode') {
      const { latitude, longitude } = payload;
      if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return respond({ error: 'Choose a valid current location.' }, 400);
      }

      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('latlng', `${latitude},${longitude}`);
      url.searchParams.set('key', apiKey);
      url.searchParams.set('language', 'en');
      url.searchParams.set('region', 'ng');
      const googleResponse = await fetch(url);
      if (!googleResponse.ok) {
        console.error('Google reverse geocoding failed.', googleResponse.status, await googleResponse.text());
        return respond({ error: 'We could not identify an area from your current location.' }, 502);
      }

      const result = await googleResponse.json() as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          address_components?: Array<{ long_name?: string; types?: string[] }>;
        }>;
      };
      if (result.status === 'ZERO_RESULTS') return respond({ displayName: '', area: '' });
      if (result.status !== 'OK') {
        console.error('Google reverse geocoding was not successful.', result.status, result.error_message);
        return respond({ error: 'We could not identify an area from your current location.' }, 502);
      }

      const places = result.results || [];
      const place = places.find((item) => item.formatted_address) || places[0];
      return respond({
        displayName: place?.formatted_address || '',
        area: getArea(places.flatMap((item) => item.address_components || []).map((component) => ({
          longText: component.long_name,
          types: component.types,
        }))),
      });
    }

    if (payload.action === 'autocomplete') {
      const query = payload.query?.trim().replace(/\s+/g, ' ');
      if (!query || query.length < 3 || query.length > 200) {
        return respond({ error: 'Enter at least 3 characters to search for an address.' }, 400);
      }

      const googleResponse = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat',
        },
        body: JSON.stringify({
          input: query,
          includedRegionCodes: ['ng'],
          languageCode: 'en',
          regionCode: 'ng',
        }),
      });
      if (!googleResponse.ok) {
        console.error('Google Places autocomplete failed.', googleResponse.status, await googleResponse.text());
        return respond({ error: 'Address search is temporarily unavailable. Please try again.' }, 502);
      }

      const result = await googleResponse.json() as {
        suggestions?: Array<{
          placePrediction?: {
            placeId?: string;
            text?: { text?: string };
            structuredFormat?: {
              mainText?: { text?: string };
              secondaryText?: { text?: string };
            };
          };
        }>;
      };
      const suggestions = (result.suggestions || []).flatMap((suggestion) => {
        const prediction = suggestion.placePrediction;
        const placeId = prediction?.placeId;
        const displayName = prediction?.text?.text;
        if (!placeId || !displayName) return [];
        return [{
          placeId,
          displayName,
          area: prediction.structuredFormat?.secondaryText?.text || '',
          primaryText: prediction.structuredFormat?.mainText?.text || displayName,
        }];
      });
      return respond({ suggestions });
    }

    if (payload.action === 'details') {
      const placeId = payload.placeId?.trim();
      if (!placeId || placeId.length > 500) return respond({ error: 'Choose a valid address suggestion.' }, 400);

      const googleResponse = await fetch(
        `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
        {
          headers: {
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'id,formattedAddress,location,addressComponents',
          },
        },
      );
      if (!googleResponse.ok) {
        console.error('Google Place details lookup failed.', googleResponse.status, await googleResponse.text());
        return respond({ error: 'We could not confirm that address. Choose another suggestion and try again.' }, 502);
      }

      const place = await googleResponse.json() as {
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
        addressComponents?: Array<{ longText?: string; types?: string[] }>;
      };
      const latitude = place.location?.latitude;
      const longitude = place.location?.longitude;
      if (!place.formattedAddress || typeof latitude !== 'number' || typeof longitude !== 'number') {
        return respond({ error: 'Google Maps did not return a mappable location for that address.' }, 422);
      }
      return respond({
        displayName: place.formattedAddress,
        area: getArea(place.addressComponents),
        latitude,
        longitude,
      });
    }

    return respond({ error: 'Choose an address search action.' }, 400);
  } catch (error) {
    console.error('Google Places request failed.', error);
    const message = error instanceof Error ? error.message : 'Address search is temporarily unavailable.';
    return respond({ error: message }, 500);
  }
});
