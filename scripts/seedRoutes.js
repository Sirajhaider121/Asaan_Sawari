/**
 * seedRoutes.js — Asaan Sawari Karachi Red Bus Seed Data
 *
 * Usage (from the /backend directory):
 *   node scripts/seedRoutes.js
 *
 * What this script does:
 *  1. Upserts 2 real Karachi Red Bus routes into the 'routes' collection
 *     via the Mongoose Route model (so busRoutes.js can find them).
 *  2. Rebuilds the flat 'Stops' collection (with GeoJSON Point) from those routes.
 *  3. Creates a 2dsphere index on Stops.location for MongoDB $near queries.
 *
 * Safe to re-run — uses upsert everywhere.
 */

require('dotenv').config({ path: '../.env' });
const mongoose = require('mongoose');

// Use the same Mongoose model as the API — targets the 'routes' collection
const Route = require('../models/Route');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/asaan_sawari';

// Stops collection still uses native driver (no Mongoose model for Stops)
const getStopsCollection = () => mongoose.connection.db.collection('Stops');

// ─────────────────────────────────────────────────────────────────────────────
// Route definitions  (real Karachi corridor approximations)
// Each stop has:
//   stopName  — human-readable label
//   lat / lng — flat numbers (used by haversine in the API)
// ─────────────────────────────────────────────────────────────────────────────

function makeStop(stopName, lat, lng) {
  return { stopName, lat, lng };
}

const routeData = [
  {
    routeId: 'RT-1',
    name: 'RT-1  Surjani Town → Tower (M9 Corridor)',
    stops: [
      makeStop('Surjani Town Terminal',   24.9982, 67.0627),
      makeStop('Gulshan-e-Maymar',        24.9831, 67.0711),
      makeStop('Superhighway Underpass',  24.9642, 67.0794),
      makeStop('North Karachi Sector 11', 24.9536, 67.0706),
      makeStop('Sohrab Goth',             24.9431, 67.0609),
      makeStop('Nagan Chowrangi',         24.9308, 67.0512),
      makeStop('Five Star Chowrangi',     24.9183, 67.0427),
      makeStop('Rashid Minhas Road',      24.9048, 67.0354),
      makeStop('Liaquatabad',             24.8921, 67.0289),
      makeStop('Pakistan Chowk',          24.8763, 67.0179),
      makeStop('Tower (Merewether)',      24.8614, 67.0116),
    ],
    // Dense polyline for map rendering
    path: [
      { lat: 24.9982, lng: 67.0627 }, { lat: 24.9942, lng: 67.0641 },
      { lat: 24.9903, lng: 67.0660 }, { lat: 24.9864, lng: 67.0679 },
      { lat: 24.9831, lng: 67.0711 }, { lat: 24.9801, lng: 67.0739 },
      { lat: 24.9768, lng: 67.0763 }, { lat: 24.9727, lng: 67.0782 },
      { lat: 24.9642, lng: 67.0794 }, { lat: 24.9601, lng: 67.0772 },
      { lat: 24.9565, lng: 67.0745 }, { lat: 24.9536, lng: 67.0706 },
      { lat: 24.9506, lng: 67.0673 }, { lat: 24.9475, lng: 67.0645 },
      { lat: 24.9431, lng: 67.0609 }, { lat: 24.9391, lng: 67.0580 },
      { lat: 24.9350, lng: 67.0551 }, { lat: 24.9308, lng: 67.0512 },
      { lat: 24.9265, lng: 67.0482 }, { lat: 24.9225, lng: 67.0459 },
      { lat: 24.9183, lng: 67.0427 }, { lat: 24.9142, lng: 67.0403 },
      { lat: 24.9096, lng: 67.0378 }, { lat: 24.9048, lng: 67.0354 },
      { lat: 24.9001, lng: 67.0327 }, { lat: 24.8960, lng: 67.0310 },
      { lat: 24.8921, lng: 67.0289 }, { lat: 24.8875, lng: 67.0260 },
      { lat: 24.8831, lng: 67.0234 }, { lat: 24.8763, lng: 67.0179 },
      { lat: 24.8718, lng: 67.0158 }, { lat: 24.8671, lng: 67.0140 },
      { lat: 24.8637, lng: 67.0128 }, { lat: 24.8614, lng: 67.0116 },
    ],
  },

  {
    routeId: 'RT-2',
    name: 'RT-2  Malir Halt → Saddar (National Highway)',
    stops: [
      makeStop('Malir Halt',              24.8841, 67.1812),
      makeStop('Malir Colony',            24.8867, 67.1672),
      makeStop('Landhi No.6',             24.8782, 67.1519),
      makeStop('Korangi Road Turn',       24.8703, 67.1322),
      makeStop('Shah Faisal Colony',      24.8636, 67.1142),
      makeStop('Drigh Road',              24.8609, 67.0939),
      makeStop('Karsaz',                  24.8577, 67.0742),
      makeStop('Baloch Colony',           24.8562, 67.0558),
      makeStop('Nursery',                 24.8591, 67.0413),
      makeStop('Tariq Road',              24.8623, 67.0292),
      makeStop('Saddar (Empress Market)', 24.8613, 67.0099),
    ],
    path: [
      { lat: 24.8841, lng: 67.1812 }, { lat: 24.8851, lng: 67.1760 },
      { lat: 24.8860, lng: 67.1720 }, { lat: 24.8867, lng: 67.1672 },
      { lat: 24.8845, lng: 67.1620 }, { lat: 24.8820, lng: 67.1577 },
      { lat: 24.8782, lng: 67.1519 }, { lat: 24.8758, lng: 67.1461 },
      { lat: 24.8735, lng: 67.1399 }, { lat: 24.8703, lng: 67.1322 },
      { lat: 24.8678, lng: 67.1250 }, { lat: 24.8656, lng: 67.1190 },
      { lat: 24.8636, lng: 67.1142 }, { lat: 24.8625, lng: 67.1063 },
      { lat: 24.8614, lng: 67.0993 }, { lat: 24.8609, lng: 67.0939 },
      { lat: 24.8598, lng: 67.0870 }, { lat: 24.8588, lng: 67.0808 },
      { lat: 24.8577, lng: 67.0742 }, { lat: 24.8568, lng: 67.0672 },
      { lat: 24.8562, lng: 67.0558 }, { lat: 24.8571, lng: 67.0491 },
      { lat: 24.8581, lng: 67.0451 }, { lat: 24.8591, lng: 67.0413 },
      { lat: 24.8604, lng: 67.0362 }, { lat: 24.8613, lng: 67.0326 },
      { lat: 24.8621, lng: 67.0292 }, { lat: 24.8617, lng: 67.0220 },
      { lat: 24.8614, lng: 67.0162 }, { lat: 24.8613, lng: 67.0099 },
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────────────
async function seed() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('✅  Connected:', MONGO_URI);

    const stopsCol = getStopsCollection();

    // ── 1. Upsert routes via Mongoose Route model → 'routes' collection ────────
    console.log('\n📦  Seeding routes collection (via Mongoose Route model)...');
    for (const data of routeData) {
      const result = await Route.findOneAndUpdate(
        { routeId: data.routeId },
        { $set: data },
        { upsert: true, new: true, runValidators: true },
      );
      console.log(`   Upserted: ${data.name} (${data.stops.length} stops, ${data.path.length} path points)`);
    }

    // ── 2. Rebuild flat Stops collection ────────────────────────────────────────
    // Drop + rebuild so there are no stale stops from old routes.
    console.log('\n📍  Rebuilding Stops collection...');
    await stopsCol.deleteMany({});

    const stopDocs = [];
    for (const route of routeData) {
      for (let idx = 0; idx < route.stops.length; idx++) {
        const stop = route.stops[idx];
        stopDocs.push({
          stopName:  stop.stopName,
          lat:       stop.lat,
          lng:       stop.lng,
          // GeoJSON Point — required for 2dsphere $near queries
          location:  { type: 'Point', coordinates: [stop.lng, stop.lat] },
          routeId:   route.routeId,
          routeName: route.name,
          stopIndex: idx,
        });
      }
    }

    await stopsCol.insertMany(stopDocs);
    console.log(`   Inserted ${stopDocs.length} stops.`);

    // ── 3. Create 2dsphere index for geospatial $near queries ──────────────────
    console.log('\n🗺️   Creating 2dsphere index on Stops.location...');
    await stopsCol.createIndex({ location: '2dsphere' });
    console.log('   Index created (or already exists).');

    // ── 4. Verify ───────────────────────────────────────────────────────────────
    const count = await Route.countDocuments();
    console.log(`\n✅  Verification: ${count} route(s) in the 'routes' collection.`);
    console.log('\n🎉  Done! Restart your backend server.\n');
  } catch (err) {
    console.error('❌  Seed error:', err.message);
    console.error(err.stack);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
}

seed();
