const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const dotenv = require('dotenv');
const cors = require('cors');
const connectDB = require('./config/db');

// Load env vars
dotenv.config();

// Connect to MongoDB
connectDB();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// ─── REST API Routes ────────────────────────────────────────────────────────
app.use('/api/auth', require('./routes/auth'));
app.use('/api/routes', require('./routes/busRoutes'));
app.use('/api/buses', require('./routes/buses'));

// Health check
app.get('/', (req, res) => {
  res.send('✅ Asaan Sawari Backend API is running...');
});

// ─── Socket.IO — Real-time Bus Tracking ─────────────────────────────────────
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

io.on('connection', (socket) => {
  console.log(`🔗 Client connected: ${socket.id}`);

  // Flutter client joins a room for a specific bus ID
  socket.on('joinBusTrack', (busId) => {
    socket.join(busId);
    console.log(`📍 Client ${socket.id} tracking Bus: ${busId}`);
  });

  // Driver/simulator emits location → server broadcasts to all trackers of that bus
  socket.on('updateLocation', (data) => {
    // data = { busId, lat, lng, speed, eta }
    io.to(data.busId).emit('busLocationUpdate', data);
    console.log(`🚌 Bus ${data.busId} → lat:${data.lat}, lng:${data.lng}`);
  });

  socket.on('disconnect', () => {
    console.log(`❌ Client disconnected: ${socket.id}`);
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});
