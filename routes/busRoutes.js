const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');

// ─── Mongoose model (targets the correct 'routes' collection) ─────────────────
const Route = require('../models/Route');

// Stops collection still uses native driver (no Mongoose model for Stops)
const getStopsCollection = () => mongoose.connection.db.collection('Stops');

// ─── Distance helpers ─────────────────────────────────────────────────────────
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const walkMinutes = (m) => Math.ceil(m / (5000 / 60));
const rickshawMinutes = (m) => Math.ceil(m / (20000 / 60));

function getStopCoords(stop) {
  if (!stop) return null;
  const lat =
    stop.lat ?? stop.latitude ??
    (stop.location?.type === 'Point' ? stop.location.coordinates?.[1] : undefined) ??
    stop.location?.lat;
  const lng =
    stop.lng ?? stop.lon ?? stop.longitude ??
    (stop.location?.type === 'Point' ? stop.location.coordinates?.[0] : undefined) ??
    stop.location?.lng ?? stop.location?.lon;
  if (lat == null || lng == null) return null;
  return { lat: parseFloat(lat), lng: parseFloat(lng) };
}

const WALK_THRESHOLD = 1500;  // 1.5 km — max walking/hailing distance to the route line
const RICKSHAW_CUTOFF = 1000;  // 1 km — legs longer than this → suggest rickshaw

const legMode = (m) => m > RICKSHAW_CUTOFF ? 'rickshaw' : 'walk';
const legMins = (m, mode) => mode === 'rickshaw' ? rickshawMinutes(m) : walkMinutes(m);
const legLabel = (m, dest) =>
  m > RICKSHAW_CUTOFF ? `Take Rickshaw to ${dest}` : `Walk to ${dest}`;

// ─── Speed constants for time estimates ───────────────────────────────────────
const WALK_SPEED_MPS = 5000 / 3600; // 5 km/h
const RICKSHAW_SPEED_MPS = 20000 / 3600; // 20 km/h
const BUS_SPEED_MPS = 25000 / 3600; // 25 km/h

function travelMins(metres, mode) {
  const speed = mode === 'rickshaw' ? RICKSHAW_SPEED_MPS : WALK_SPEED_MPS;
  return Math.max(1, Math.ceil(metres / speed / 60));
}

// ─── Turf ─────────────────────────────────────────────────────────────────────
const turf = require('@turf/turf');

const TURF_THRESHOLD_KM = 3; // max km from user to route line for a match

// ─── Extract a GeoJSON LineString from any route document shape ───────────────
function routeToLineString(route) {
  if (!route) return null;

  // ── (1) Root-level FeatureCollection ─────────────────────────────────────
  if (route.type === 'FeatureCollection' && Array.isArray(route.features)) {
    for (const f of route.features) {
      if (f?.geometry?.type === 'LineString' && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length >= 2) {
        return turf.feature(f.geometry);
      }
    }
    const allCoords = [];
    for (const f of route.features) {
      const geo = f?.geometry;
      if (!geo) continue;
      if (geo.type === 'LineString') {
        allCoords.push(...geo.coordinates);
      } else if (geo.type === 'Point') {
        allCoords.push(geo.coordinates);
      } else if (geo.type === 'MultiLineString') {
        for (const seg of geo.coordinates) allCoords.push(...seg);
      }
    }
    if (allCoords.length >= 2) return turf.lineString(allCoords);
  }

  // ── (2) Flat { lat, lng }[] in route.path ────────────────────────────────
  if (Array.isArray(route.path) && route.path.length >= 2 && route.path[0]?.lat != null) {
    const coords = route.path.map(p => [parseFloat(p.lng), parseFloat(p.lat)]);
    return turf.lineString(coords);
  }

  // ── (3) GeoJSON nested inside named fields ───────────────────────────────
  const geoFields = ['path', 'routePath', 'geometry', 'coordinates', 'geoJson', 'geojson'];
  for (const field of geoFields) {
    const v = route[field];
    if (!v) continue;

    if (v.type === 'FeatureCollection' && Array.isArray(v.features)) {
      for (const f of v.features) {
        if (f?.geometry?.type === 'LineString' && f.geometry.coordinates.length >= 2) {
          return turf.feature(f.geometry);
        }
      }
      const pts = v.features
        .filter(f => f?.geometry?.type === 'Point')
        .map(f => f.geometry.coordinates);
      if (pts.length >= 2) return turf.lineString(pts);
    }

    if (v.type === 'LineString' && Array.isArray(v.coordinates) && v.coordinates.length >= 2) {
      return turf.feature(v);
    }

    if (Array.isArray(v) && v.length >= 2 && Array.isArray(v[0])) {
      return turf.lineString(v);
    }
  }

  // ── (4) Build from stops array as last resort ────────────────────────────
  const stops = route.stops ?? route.Stops ?? [];
  const stopCoords = stops
    .map(s => {
      const lat = s.lat ?? s.latitude ?? s.location?.coordinates?.[1];
      const lng = s.lng ?? s.lon ?? s.longitude ?? s.location?.coordinates?.[0];
      return (lat != null && lng != null) ? [parseFloat(lng), parseFloat(lat)] : null;
    })
    .filter(Boolean);
  if (stopCoords.length >= 2) return turf.lineString(stopCoords);

  return null;
}

// ─── Geospatial: nearest stop to a point ─────────────────────────────────────
async function findNearestStop(lat, lng) {
  try {
    const stopsCol = getStopsCollection();
    const results = await stopsCol.find({
      location: {
        $near: {
          $geometry: { type: 'Point', coordinates: [lng, lat] },
          $maxDistance: 100_000,
        },
      },
    }).limit(1).toArray();

    if (results.length > 0) {
      const s = results[0];
      const c = getStopCoords(s) ?? { lat: s.location.coordinates[1], lng: s.location.coordinates[0] };
      return {
        name: s.stopName ?? s.name ?? 'Nearest Stop',
        routeName: s.routeName ?? 'Red Bus',
        distanceMetres: Math.round(haversineDistance(lat, lng, c.lat, c.lng)),
        coords: c,
      };
    }
  } catch (geoErr) {
    console.warn('$near unavailable, using haversine fallback:', geoErr.code);
  }

  const allRoutes = await Route.find({}).lean();
  let nearestStop = null;
  let nearestDist = Infinity;

  for (const route of allRoutes) {
    const routeStops = route.stops ?? route.Stops ?? [];
    for (const stop of routeStops) {
      const coords = getStopCoords(stop);
      if (!coords) continue;
      const dist = haversineDistance(lat, lng, coords.lat, coords.lng);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestStop = {
          name: stop.stopName ?? stop.name ?? 'Nearest Stop',
          routeName: route.name ?? 'Red Bus',
          distanceMetres: Math.round(dist),
          coords,
        };
      }
    }
  }

  return nearestStop;
}

// ─── GET /api/routes/nearest-stop?lat=&lng=&limitKm= ─────────────────────────
router.get('/nearest-stop', async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const limitKm = parseFloat(req.query.limitKm ?? '10');

    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ message: 'lat and lng query params are required.' });
    }

    const stopsCol = getStopsCollection();
    let results = [];

    try {
      results = await stopsCol.find({
        location: {
          $near: {
            $geometry: { type: 'Point', coordinates: [lng, lat] },
            $maxDistance: limitKm * 1000,
          },
        },
      }).limit(5).toArray();
    } catch (_) {
      const allStops = await stopsCol.find({}).toArray();
      results = allStops
        .map((s) => {
          const c = getStopCoords(s);
          if (!c) return null;
          return { ...s, distanceMetres: Math.round(haversineDistance(lat, lng, c.lat, c.lng)) };
        })
        .filter(Boolean)
        .sort((a, b) => a.distanceMetres - b.distanceMetres)
        .slice(0, 5);
    }

    res.json(results);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─── POST /api/routes/plan ────────────────────────────────────────────────────
router.post('/plan', async (req, res) => {
  try {
    const { originLat, originLng, destLat, destLng } = req.body;

    if (originLat == null || originLng == null || destLat == null || destLng == null) {
      return res.status(400).json({ message: 'originLat, originLng, destLat, destLng are required.' });
    }

    const oLat = parseFloat(originLat);
    const oLng = parseFloat(originLng);
    const dLat = parseFloat(destLat);
    const dLng = parseFloat(destLng);

    if ([oLat, oLng, dLat, dLng].some(isNaN)) {
      return res.status(400).json({ message: 'Coordinates must be valid numbers.' });
    }

    const allRoutes = await Route.find({}).lean();
    console.log(`[plan] ${allRoutes.length} routes loaded. Origin(${oLat},${oLng}) → Dest(${dLat},${dLng})`);

    const originPt = turf.point([oLng, oLat]);
    const destPt = turf.point([dLng, dLat]);

    let bestPlan = null;
    let bestScore = Infinity;

    for (const route of allRoutes) {
      const line = routeToLineString(route);
      if (!line) {
        console.log(`  [skip] ${route.name ?? route._id} — no usable path`);
        continue;
      }

      let oDist_km, dDist_km;
      try {
        oDist_km = turf.pointToLineDistance(originPt, line, { units: 'kilometers' });
        dDist_km = turf.pointToLineDistance(destPt, line, { units: 'kilometers' });
      } catch (turfErr) {
        console.warn(`  [turf-err] ${route.name ?? route._id}:`, turfErr.message);
        continue;
      }

      console.log(`  [route] ${route.name}: origin→line=${oDist_km.toFixed(3)}km  dest→line=${dDist_km.toFixed(3)}km`);

      if (oDist_km > TURF_THRESHOLD_KM || dDist_km > TURF_THRESHOLD_KM) continue;

      const boardSnap = turf.nearestPointOnLine(line, originPt, { units: 'kilometers' });
      const alightSnap = turf.nearestPointOnLine(line, destPt, { units: 'kilometers' });

      const boardingCoords = {
        lat: boardSnap.geometry.coordinates[1],
        lng: boardSnap.geometry.coordinates[0],
      };
      const alightingCoords = {
        lat: alightSnap.geometry.coordinates[1],
        lng: alightSnap.geometry.coordinates[0],
      };

      const oDist_m = oDist_km * 1000;
      const dDist_m = dDist_km * 1000;

      const busDist_km = turf.distance(boardSnap, alightSnap, { units: 'kilometers' });
      const busDist_m = busDist_km * 1000;
      const busMins = Math.max(1, Math.ceil(busDist_m / BUS_SPEED_MPS / 60));

      const oMode = legMode(oDist_m);
      const dMode = legMode(dDist_m);
      const score = travelMins(oDist_m, oMode) + busMins + travelMins(dDist_m, dMode);

      if (score >= bestScore) continue;
      bestScore = score;

      const stops = route.stops ?? route.Stops ?? [];
      let boardName = 'Hail Point';
      let alightName = 'Drop Point';
      let bBest = Infinity, aBest = Infinity;

      for (const stop of stops) {
        const sc = stop.lat != null
          ? { lat: stop.lat, lng: stop.lng }
          : stop.location?.coordinates
            ? { lat: stop.location.coordinates[1], lng: stop.location.coordinates[0] }
            : null;
        if (!sc) continue;
        const stopPt = turf.point([sc.lng, sc.lat]);
        const db = turf.distance(turf.point([boardingCoords.lng, boardingCoords.lat]), stopPt, { units: 'meters' });
        const da = turf.distance(turf.point([alightingCoords.lng, alightingCoords.lat]), stopPt, { units: 'meters' });
        if (db < bBest) { bBest = db; boardName = stop.stopName ?? stop.name ?? boardName; }
        if (da < aBest) { aBest = da; alightName = stop.stopName ?? stop.name ?? alightName; }
      }

      const routeName = route.name ?? route.routeName ?? 'Red Bus Route';
      const fareEstimate = Math.round(30 + busDist_km * 8);

      const boardIdx = boardSnap.properties.index ?? 0;
      const alightIdx = alightSnap.properties.index ?? (line.geometry.coordinates.length - 1);
      const pathSlice = line.geometry.coordinates
        .slice(Math.min(boardIdx, alightIdx), Math.max(boardIdx, alightIdx) + 1)
        .map(([lng, lat]) => ({ name: null, coords: { lat, lng } }));

      const walk1Dist = Math.max(0, oDist_m);
      const walk2Dist = Math.max(0, dDist_m);
      const walk1Mins = travelMins(walk1Dist, oMode);
      const walk2Mins = travelMins(walk2Dist, dMode);

      // ── EXTRACT ALL STOPS FIRST ──
      let routeStopsForUI = [];
      if (route.type === 'FeatureCollection' && Array.isArray(route.features)) {
        routeStopsForUI = route.features
          .filter(f => f.geometry?.type === 'Point')
          .map(f => ({
            name: f.properties?.Name || f.properties?.name || 'Bus Stop',
            coords: {
              lat: f.geometry.coordinates[1],
              lng: f.geometry.coordinates[0],
            },
          }));
      } else if (Array.isArray(route.stops)) {
        routeStopsForUI = route.stops;
      }

      // ── 🔥 MAIN FIX: SLICE STOPS BETWEEN BOARDING AND ALIGHTING POINTS 🔥 ──
      if (routeStopsForUI.length > 0) {
        let startSIdx = 0;
        let endSIdx = routeStopsForUI.length - 1;
        let minB = Infinity;
        let minA = Infinity;

        const bPoint = turf.point([boardingCoords.lng, boardingCoords.lat]);
        const aPoint = turf.point([alightingCoords.lng, alightingCoords.lat]);

        routeStopsForUI.forEach((stop, idx) => {
          const sLat = stop.coords ? stop.coords.lat : stop.lat;
          const sLng = stop.coords ? stop.coords.lng : stop.lng;

          if (sLat != null && sLng != null) {
            const sPoint = turf.point([parseFloat(sLng), parseFloat(sLat)]);

            const distB = turf.distance(bPoint, sPoint);
            if (distB < minB) {
              minB = distB;
              startSIdx = idx;
            }

            const distA = turf.distance(aPoint, sPoint);
            if (distA < minA) {
              minA = distA;
              endSIdx = idx;
            }
          }
        });

        // Ab sirf unhi stops ki array banegi jo raste ke beech mein aate hain
        const firstStop = Math.min(startSIdx, endSIdx);
        const lastStop = Math.max(startSIdx, endSIdx);
        routeStopsForUI = routeStopsForUI.slice(firstStop, lastStop + 1);
      }

      bestPlan = {
        planType: 'multimodal',
        routeName,
        routeId: route._id,
        fareEstimatePKR: fareEstimate,

        walk1: {
          type: oMode,
          mode: oMode,
          label: legLabel(walk1Dist, boardName),
          from: 'Your Location',
          to: boardName,
          distanceMetres: Math.round(walk1Dist),
          durationMinutes: walk1Mins,
          coords: boardingCoords,
        },
        bus: {
          type: 'bus',
          label: 'Take Red Bus',
          routeName,
          from: boardName,
          to: alightName,
          stopsCount: routeStopsForUI.length,
          estimatedMinutes: busMins,
          busStops: routeStopsForUI, // Yahan sirf filtered stops jayenge
          pathCoords: pathSlice.map(p => p.coords ?? p),
          boardingCoords,
          alightingCoords,
        },
        walk2: {
          type: dMode,
          mode: dMode,
          label: legLabel(walk2Dist, 'Your Destination'),
          from: alightName,
          to: 'Your Destination',
          distanceMetres: Math.round(walk2Dist),
          durationMinutes: walk2Mins,
          coords: alightingCoords,
        },
        totalDuration: walk1Mins + busMins + walk2Mins,
        totalWalkingMetres: Math.round(walk1Dist + walk2Dist),
      };
    }

    if (bestPlan) {
      console.log(`[plan] ✅ Found: ${bestPlan.planType} on "${bestPlan.routeName}", score=${bestScore}`);
      return res.json(bestPlan);
    }

    // ─── CHECK FOR TRANSFER ROUTES (Bus A -> Bus B) ───────────────────────────
    console.log('[plan] No direct match — checking for transfer routes...');
    let bestTransferPlan = null;
    let bestTransferScore = Infinity;

    for (let i = 0; i < allRoutes.length; i++) {
      for (let j = 0; j < allRoutes.length; j++) {
        if (i === j) continue;
        const routeA = allRoutes[i];
        const routeB = allRoutes[j];

        const lineA = routeToLineString(routeA);
        const lineB = routeToLineString(routeB);
        if (!lineA || !lineB) continue;

        let oDistA_km, dDistB_km;
        try {
          oDistA_km = turf.pointToLineDistance(originPt, lineA, { units: 'kilometers' });
          dDistB_km = turf.pointToLineDistance(destPt, lineB, { units: 'kilometers' });
        } catch(e) { continue; }

        if (oDistA_km > TURF_THRESHOLD_KM || dDistB_km > TURF_THRESHOLD_KM) continue;

        let intersects;
        try {
          intersects = turf.lineIntersect(lineA, lineB);
        } catch(e) { continue; }

        if (intersects.features.length > 0) {
          const transferPt = intersects.features[0];
          
          const oDistA_m = oDistA_km * 1000;
          const dDistB_m = dDistB_km * 1000;
          
          const boardSnapA = turf.nearestPointOnLine(lineA, originPt, { units: 'kilometers' });
          const transferSnapA = turf.nearestPointOnLine(lineA, transferPt, { units: 'kilometers' });
          const transferSnapB = turf.nearestPointOnLine(lineB, transferPt, { units: 'kilometers' });
          const alightSnapB = turf.nearestPointOnLine(lineB, destPt, { units: 'kilometers' });

          const bus1Dist_km = turf.distance(boardSnapA, transferSnapA, { units: 'kilometers' });
          const bus2Dist_km = turf.distance(transferSnapB, alightSnapB, { units: 'kilometers' });

          const bus1Mins = Math.max(1, Math.ceil((bus1Dist_km * 1000) / BUS_SPEED_MPS / 60));
          const bus2Mins = Math.max(1, Math.ceil((bus2Dist_km * 1000) / BUS_SPEED_MPS / 60));

          const oMode = legMode(oDistA_m);
          const dMode = legMode(dDistB_m);
          const walk1Mins = travelMins(oDistA_m, oMode);
          const walk2Mins = travelMins(dDistB_m, dMode);
          
          const score = walk1Mins + bus1Mins + bus2Mins + walk2Mins;

          if (score < bestTransferScore) {
            bestTransferScore = score;
            const routeNameA = routeA.name ?? routeA.routeName ?? 'Bus 1';
            const routeNameB = routeB.name ?? routeB.routeName ?? 'Bus 2';

            const boardCoords = { lat: boardSnapA.geometry.coordinates[1], lng: boardSnapA.geometry.coordinates[0] };
            const transferCoords = { lat: transferPt.geometry.coordinates[1], lng: transferPt.geometry.coordinates[0] };
            const alightCoords = { lat: alightSnapB.geometry.coordinates[1], lng: alightSnapB.geometry.coordinates[0] };

            const extractAndSliceStops = (route, startCoords, endCoords) => {
              let routeStopsForUI = [];
              if (route.type === 'FeatureCollection' && Array.isArray(route.features)) {
                routeStopsForUI = route.features
                  .filter(f => f.geometry?.type === 'Point')
                  .map(f => ({
                    name: f.properties?.Name || f.properties?.name || 'Bus Stop',
                    coords: {
                      lat: f.geometry.coordinates[1],
                      lng: f.geometry.coordinates[0],
                    },
                  }));
              } else if (Array.isArray(route.stops)) {
                routeStopsForUI = route.stops;
              }
              
              if (routeStopsForUI.length === 0) return [];

              let startSIdx = 0;
              let endSIdx = routeStopsForUI.length - 1;
              let minB = Infinity;
              let minA = Infinity;

              const bPoint = turf.point([startCoords.lng, startCoords.lat]);
              const aPoint = turf.point([endCoords.lng, endCoords.lat]);

              routeStopsForUI.forEach((stop, idx) => {
                const sLat = stop.coords ? stop.coords.lat : stop.lat;
                const sLng = stop.coords ? stop.coords.lng : stop.lng;

                if (sLat != null && sLng != null) {
                  const sPoint = turf.point([parseFloat(sLng), parseFloat(sLat)]);
                  const distB = turf.distance(bPoint, sPoint);
                  if (distB < minB) { minB = distB; startSIdx = idx; }
                  const distA = turf.distance(aPoint, sPoint);
                  if (distA < minA) { minA = distA; endSIdx = idx; }
                }
              });

              const firstStop = Math.min(startSIdx, endSIdx);
              const lastStop = Math.max(startSIdx, endSIdx);
              return routeStopsForUI.slice(firstStop, lastStop + 1);
            };

            const bus1Stops = extractAndSliceStops(routeA, boardCoords, transferCoords);
            const bus2Stops = extractAndSliceStops(routeB, transferCoords, alightCoords);
            
            const boardNameA = bus1Stops.length > 0 ? (bus1Stops[0].name || bus1Stops[0].stopName || 'Boarding Point') : 'Boarding Point';
            const transferNameA = bus1Stops.length > 0 ? (bus1Stops[bus1Stops.length - 1].name || bus1Stops[bus1Stops.length - 1].stopName || 'Transfer Point') : 'Transfer Point';
            const transferNameB = bus2Stops.length > 0 ? (bus2Stops[0].name || bus2Stops[0].stopName || 'Transfer Point') : 'Transfer Point';
            const alightNameB = bus2Stops.length > 0 ? (bus2Stops[bus2Stops.length - 1].name || bus2Stops[bus2Stops.length - 1].stopName || 'Destination') : 'Destination';

            const getPathSlice = (line, snap1, snap2) => {
               const idx1 = snap1.properties.index ?? 0;
               const idx2 = snap2.properties.index ?? (line.geometry.coordinates.length - 1);
               return line.geometry.coordinates
                 .slice(Math.min(idx1, idx2), Math.max(idx1, idx2) + 1)
                 .map(([lng, lat]) => ({ lat, lng }));
            };

            bestTransferPlan = {
              planType: 'transfer',
              totalDuration: score,
              totalWalkingMetres: Math.round(oDistA_m + dDistB_m),
              fareEstimatePKR: Math.round(30 + bus1Dist_km * 8) + Math.round(30 + bus2Dist_km * 8),
              
              walk1: {
                mode: oMode,
                label: legLabel(oDistA_m, boardNameA),
                from: 'Your Location',
                to: boardNameA,
                distanceMetres: Math.round(oDistA_m),
                durationMinutes: walk1Mins,
                coords: boardCoords
              },
              bus1: {
                type: 'bus',
                routeName: routeNameA,
                label: `Take ${routeNameA}`,
                from: boardNameA,
                to: transferNameA,
                stopsCount: bus1Stops.length,
                busStops: bus1Stops,
                boardingCoords: boardCoords,
                alightingCoords: transferCoords,
                pathCoords: getPathSlice(lineA, boardSnapA, transferSnapA),
                estimatedMinutes: bus1Mins
              },
              transfer: {
                mode: 'walk',
                label: 'Change bus here',
                from: transferNameA,
                to: transferNameB,
                coords: transferCoords
              },
              bus2: {
                type: 'bus',
                routeName: routeNameB,
                label: `Take ${routeNameB}`,
                from: transferNameB,
                to: alightNameB,
                stopsCount: bus2Stops.length,
                busStops: bus2Stops,
                boardingCoords: transferCoords,
                alightingCoords: alightCoords,
                pathCoords: getPathSlice(lineB, transferSnapB, alightSnapB),
                estimatedMinutes: bus2Mins
              },
              walk2: {
                mode: dMode,
                label: legLabel(dDistB_m, 'Your Destination'),
                from: alightNameB,
                to: 'Your Destination',
                distanceMetres: Math.round(dDistB_m),
                durationMinutes: walk2Mins,
                coords: alightCoords
              }
            };
          }
        }
      }
    }

    if (bestTransferPlan) {
      console.log(`[plan] 🔄 Found Transfer: ${bestTransferPlan.bus1.routeName} -> ${bestTransferPlan.bus2.routeName}, score=${bestTransferScore}`);
      return res.json(bestTransferPlan);
    }

    console.log('[plan] ❌ out_of_coverage — DB appears empty');
    return res.json({
      planType: 'out_of_coverage',
      message: allRoutes.length === 0
        ? 'No bus routes found in the database. Please run: node scripts/seedRoutes.js'
        : 'Red Bus does not serve this area. Try a destination closer to a Red Bus corridor.',
      nearestStop: null,
    });

  } catch (error) {
    console.error('[plan] Server error:', error);
    res.status(500).json({ message: `Server error: ${error.message}` });
  }
});

// ─── GET /api/routes ──────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const routes = await Route.find({}).lean();
    res.json(routes);
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching routes' });
  }
});

// ─── GET /api/routes/:id ──────────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const route = await Route.findById(req.params.id).lean();
    if (!route) return res.status(404).json({ message: 'Route not found' });
    res.json(route);
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching route' });
  }
});

module.exports = router;