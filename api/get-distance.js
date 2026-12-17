// Every caller in this codebase hits this via a same-origin relative fetch
// (App.jsx, AvailableEventsSection.jsx, and several modals) — same-origin
// requests never need CORS headers at all. The previous `Access-Control-
// Allow-Origin: *` had no legitimate purpose here and let any third-party
// site's visitors' browsers silently ride on this app's billed Google Maps
// key. Rate limiting (below) caps abuse from direct/scripted callers, which
// CORS can't do anyway since it's a browser-only mechanism.
import { createRateLimiter, getClientIp } from './_lib/rateLimit.js';
import { geocodeAddress } from './_lib/geocode.js';
import { verifyAdminRequest } from './_lib/verifyAdmin.js';
import { parseBatchRequest, matrixUrl, milesFromMatrix, minutesFromMatrix } from './_lib/distanceMatrix.js';

const isRateLimited = createRateLimiter(30, 60 * 1000);
const isBatchRateLimited = createRateLimiter(40, 60 * 1000);

// POST { origins: [...], destination }: driving miles from each worker's home
// address to an event, for "Sort by proximity" (Assign / Invite Workers),
// plus driving minutes for Logistics "Plan this day for me".
// Admins only, since one call is up to 25 billed lookups.
async function handleBatch(req, res) {
  const ip = getClientIp(req);
  if (isBatchRateLimited(ip)) {
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }
  const adminCheck = await verifyAdminRequest(req);
  if (!adminCheck.ok) return res.status(adminCheck.status).json({ error: adminCheck.error });
  const parsed = parseBatchRequest(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'Google Maps API key not configured' });
  try {
    const response = await fetch(matrixUrl(parsed.origins, parsed.destination, apiKey));
    const data = await response.json();
    if (data.status !== 'OK') {
      console.error('get-distance batch: Maps API error:', data.status);
      return res.status(400).json({ error: 'Could not calculate distances' });
    }
    return res.status(200).json({
      miles: milesFromMatrix(data, parsed.origins.length),
      minutes: minutesFromMatrix(data, parsed.origins.length)
    });
  } catch (err) {
    console.error('get-distance batch error:', err);
    return res.status(500).json({ error: 'Could not calculate distances' });
  }
}

export default async function handler(req, res) {
  if (req.method === 'POST') return handleBatch(req, res);

  const ip = getClientIp(req);
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }

  const { origin, destination } = req.query;

  // ?geocode=1&address=...: county / city / state for quote sales tax
  // (docs/QUOTES.md). Lives here because the Vercel plan is at its function
  // limit. Same rate limit as distance lookups.
  if (req.query.geocode) {
    const address = String(req.query.address || '').trim();
    if (!address || address.length > 300) return res.status(400).json({ error: 'Missing address' });
    const key = process.env.GOOGLE_MAPS_API_KEY;
    if (!key) return res.status(500).json({ error: 'Google Maps API key not configured' });
    try {
      return res.status(200).json(await geocodeAddress(address, { apiKey: key }));
    } catch (err) {
      console.error('get-distance geocode:', err.message);
      return res.status(400).json({ error: 'Could not look up that address' });
    }
  }

  if (!origin || !destination) {
    return res.status(400).json({ error: 'Missing origin or destination' });
  }

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Google Maps API key not configured' });
  }

  try {
    const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${encodeURIComponent(origin)}&destinations=${encodeURIComponent(destination)}&units=imperial&key=${apiKey}`;
    const response = await fetch(url);
    const data = await response.json();

    if (data.status !== 'OK') {
      console.error('get-distance: Maps API error:', data.status);
      return res.status(400).json({ error: 'Could not calculate distance' });
    }

    const element = data.rows?.[0]?.elements?.[0];
    if (!element || element.status !== 'OK') {
      console.error('get-distance: route not found:', element?.status);
      return res.status(400).json({ error: 'Route not found' });
    }

    // Distance in meters → miles
    const meters = element.distance.value;
    const miles = Math.round(meters / 1609.34);

    return res.status(200).json({ miles, text: element.distance.text });
  } catch (err) {
    console.error('get-distance error:', err);
    return res.status(500).json({ error: 'Could not calculate distance' });
  }
}
