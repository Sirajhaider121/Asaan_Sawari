const express = require('express');
const router = express.Router();
const User = require('../models/User');
const jwt = require('jsonwebtoken');

// Generate JWT token
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

// @route   POST /api/auth/register
// @desc    Register a new user
// @access  Public
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, role } = req.body;

    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const user = await User.create({
      name,
      email,
      password,
      role: role || 'commuter',
    });

    if (user) {
      res.status(201).json({
        _id:            user._id,
        name:           user.name,
        email:          user.email,
        role:           user.role,
        home_address:   user.home_address,
        office_address: user.office_address,
        token:          generateToken(user._id),
      });
    } else {
      res.status(400).json({ message: 'Invalid user data' });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// @route   POST /api/auth/login
// @desc    Auth user & get token
// @access  Public
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email });

    if (user && (await user.matchPassword(password))) {
      res.json({
        _id:            user._id,
        name:           user.name,
        email:          user.email,
        role:           user.role,
        home_address:   user.home_address,
        office_address: user.office_address,
        token:          generateToken(user._id),
      });
    } else {
      res.status(401).json({ message: 'Invalid email or password' });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// @route   PUT /api/auth/profile/:id
// @desc    Update user profile (name, email, home & office addresses)
//          All fields are optional — only sent fields are updated.
// @access  Public
router.put('/profile/:id', async (req, res) => {
  try {
    const { name, email, home_address, office_address } = req.body;

    // Build update payload with only the fields that were provided
    const updateFields = {};
    if (name           !== undefined) updateFields.name           = name;
    if (home_address   !== undefined) updateFields.home_address   = home_address;
    if (office_address !== undefined) updateFields.office_address = office_address;

    if (email !== undefined && email !== '') {
      // Ensure no OTHER account already uses this email
      const conflict = await User.findOne({ email, _id: { $ne: req.params.id } });
      if (conflict) {
        return res.status(400).json({ message: 'Email is already used by another account.' });
      }
      updateFields.email = email;
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.params.id,
      updateFields,
      { new: true, runValidators: true }
    );

    if (updatedUser) {
      res.json({
        _id:            updatedUser._id,
        name:           updatedUser.name,
        email:          updatedUser.email,
        role:           updatedUser.role,
        home_address:   updatedUser.home_address,
        office_address: updatedUser.office_address,
        token:          generateToken(updatedUser._id),
      });
    } else {
      res.status(404).json({ message: 'User not found' });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

module.exports = router;
