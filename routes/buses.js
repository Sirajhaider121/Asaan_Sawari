const express = require('express');
const router = express.Router();
const Bus = require('../models/Bus');

// @route   GET /api/buses
// @desc    Get all active buses
// @access  Public
router.get('/', async (req, res) => {
  try {
    const buses = await Bus.find({ isActive: true });
    res.json(buses);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// @route   POST /api/buses/seed
// @desc    Seed some demo buses for testing (development only)
// @access  Public
router.post('/seed', async (req, res) => {
  try {
    await Bus.deleteMany({});
    const demoBuses = [
      {
        busId: 'BUS-42',
        routeId: new (require('mongoose').Types.ObjectId)(),
        currentLocation: { lat: 24.8647, lng: 67.0051 },
        speed: '32 km/h',
        isActive: true,
      },
      {
        busId: 'BUS-11',
        routeId: new (require('mongoose').Types.ObjectId)(),
        currentLocation: { lat: 24.8587, lng: 66.9951 },
        speed: '28 km/h',
        isActive: true,
      },
      {
        busId: 'BUS-08',
        routeId: new (require('mongoose').Types.ObjectId)(),
        currentLocation: { lat: 24.8697, lng: 67.0121 },
        speed: '15 km/h',
        isActive: true,
      },
    ];
    await Bus.insertMany(demoBuses);
    res.status(201).json({ message: 'Demo buses seeded successfully', count: demoBuses.length });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// @route   PUT /api/buses/:busId/location
// @desc    Update a bus location (called by driver-side app or simulator)
// @access  Public
router.put('/:busId/location', async (req, res) => {
  try {
    const { lat, lng, speed } = req.body;
    const bus = await Bus.findOneAndUpdate(
      { busId: req.params.busId },
      { currentLocation: { lat, lng }, speed, isActive: true },
      { new: true }
    );
    if (!bus) return res.status(404).json({ message: 'Bus not found' });
    res.json(bus);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

module.exports = router;
