const mongoose = require('mongoose');

// ─── Stop sub-document ────────────────────────────────────────────────────────
const stopSchema = new mongoose.Schema({
  stopName: { type: String, required: true },
  lat: { type: Number, required: true },
  lng: { type: Number, required: true },
}, { _id: false });

// ─── Path coordinate sub-document ────────────────────────────────────────────
// The 'path' array provides a denser polyline for map rendering,
// independent of the stop list (which may be sparse).
const pathPointSchema = new mongoose.Schema({
  lat: { type: Number, required: true },
  lng: { type: Number, required: true },
}, { _id: false });

// ─── Route schema ─────────────────────────────────────────────────────────────
const routeSchema = new mongoose.Schema({
  routeId: {
    type: String,
    required: true,
    unique: true,
  },
  name: {
    type: String,
    required: true,
  },
  // Sparse stops list — rendered as markers on the map
  stops: [stopSchema],
  // Dense polyline path — rendered as a coloured line on the map.
  // If omitted, the frontend will fall back to connecting the stops.
  path: [pathPointSchema],
}, { timestamps: true });

module.exports = mongoose.model('Route', routeSchema);