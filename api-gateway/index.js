// ============================================================================
// QuantumEdge API Gateway — index.js
// Central backend server handling:
//   - Course curriculum API
//   - Code simulation job queue (via RabbitMQ)
//   - AI-powered code review (via Gemini)
//   - User progress tracking
//   - Rate limiting (Redis-backed)
//   - Paginated endpoints
// ============================================================================

const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const amqp = require('amqplib');
const { execSync } = require('child_process');
const fs = require('fs');
const mongoose = require('mongoose');
const { createClient } = require('redis');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// Models
const Course = require('./models/Course');
const User = require('./models/User');
const Job = require('./models/Job');
const Project = require('./models/Project');
const ChallengeScore = require('./models/ChallengeScore');
const DiscussionPost = require('./models/DiscussionPost');

// Middleware
const { requireAuth, verifyIdToken, getBearerToken } = require('./middleware/auth');
const rateLimit = require('express-rate-limit');
const { createRateLimiter } = require('./middleware/rateLimiter');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { Resend } = require('resend');

const razorpay = process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
}) : null;

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const { parsePagination, buildPaginationMeta } = require('./middleware/paginate');

// Initialize Express & Socket.io
const app = express();
const httpServer = createServer(app);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean);
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    credentials: true,
  }
});
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json());

io.use(async (socket, next) => {
  try {
    socket.data.user = await verifyIdToken(socket.handshake.auth?.token);
    next();
  } catch (_) {
    next(new Error('Unauthorized'));
  }
});

// Meeting Rooms State
const meetingRooms = {};

// Socket.io connections for Multiplayer, Chat, and WebRTC
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);
  
  // Track user's active meeting room to clean up on disconnect
  let activeMeetingRoom = null;
  let activeUsername = null;
  const canEditRoom = (roomId) => {
    const room = meetingRooms[roomId];
    if (!room) return true;
    return room.owner === socket.data.user.uid || Boolean(room.participants[socket.data.user.uid]?.canEdit);
  };

  socket.on('subscribe_job', async (jobId, acknowledge) => {
    const job = await Job.findOne({ jobId }).select('ownerUid').lean().catch(() => null);
    if (!job || job.ownerUid !== socket.data.user.uid) {
      if (typeof acknowledge === 'function') acknowledge({ error: 'Forbidden' });
      return;
    }
    socket.join(jobId);
    if (typeof acknowledge === 'function') acknowledge({ success: true });
  });

  // Multiplayer Rooms
  socket.on('join_room', ({ roomId }) => {
    if (!roomId || typeof roomId !== 'string' || roomId.length > 128) return;
    socket.join(roomId);
    socket.to(roomId).emit('user_joined', { username: socket.data.user.name || socket.data.user.email, socketId: socket.id });
  });

  socket.on('leave_room', ({ roomId }) => {
    socket.leave(roomId);
    socket.to(roomId).emit('user_left', { username: socket.data.user.email, socketId: socket.id });
  });

  // Chat
  socket.on('chat_message', ({ roomId, message }) => {
    if (!socket.rooms.has(roomId) || typeof message !== 'string' || message.length > 10000) return;
    io.to(roomId).emit('chat_message', { username: socket.data.user.name || socket.data.user.email, message, timestamp: new Date() });
  });

  // Circuit Sync
  socket.on('circuit_update', ({ roomId, moments }) => {
    if (socket.rooms.has(roomId) && canEditRoom(roomId)) socket.to(roomId).emit('circuit_update', { username: socket.data.user.email, moments });
  });

  // Shared Code Editor Sync
  socket.on('code_update', ({ roomId, code }) => {
    if (socket.rooms.has(roomId) && canEditRoom(roomId) && typeof code === 'string' && code.length <= 200000) socket.to(roomId).emit('code_update', { code });
  });

  // Shared Cursor Sync
  socket.on('cursor_move', ({ roomId, username, line, col }) => {
    if (socket.rooms.has(roomId)) socket.to(roomId).emit('cursor_move', { username: socket.data.user.email, line, col });
  });

  // Shared Whiteboard Sync
  socket.on('whiteboard_update', ({ roomId, username, elements }) => {
    if (socket.rooms.has(roomId) && canEditRoom(roomId)) socket.to(roomId).emit('whiteboard_update', { remoteUsername: socket.data.user.email, elements });
  });

  socket.on('whiteboard_pointer', ({ roomId, pointer, button }) => {
    if (!socket.rooms.has(roomId)) return;
    if (!pointer || !['pointer', 'laser'].includes(pointer.tool) || !['up', 'down'].includes(button)) return;
    if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return;
    socket.to(roomId).emit('whiteboard_pointer', {
      socketId: socket.id,
      username: socket.data.user.email || socket.data.user.uid,
      pointer: { x: pointer.x, y: pointer.y, tool: pointer.tool },
      button,
    });
  });

  // Shared Terminal Sync
  socket.on('terminal_output', ({ roomId, output }) => {
    if (socket.rooms.has(roomId) && canEditRoom(roomId)) socket.to(roomId).emit('terminal_output', { output });
  });

  // Dedicated Meeting Rooms (Chat & Video) Role-Based Access Control
  socket.on('join_meeting', ({ roomId }) => {
    if (!roomId || typeof roomId !== 'string' || roomId.length > 128) return;
    const username = socket.data.user.uid;
    socket.join(roomId);
    activeMeetingRoom = roomId;
    activeUsername = username;

    if (!meetingRooms[roomId]) {
      // First person to join is the owner
      meetingRooms[roomId] = {
        owner: username,
        participants: {}
      };
    } else {
      // Add as participant with default false permissions
      if (meetingRooms[roomId].owner !== username) {
        meetingRooms[roomId].participants[username] = {
          canEdit: false,
          canMic: false,
          canCam: false
        };
      }
    }

    io.to(roomId).emit('room_state', meetingRooms[roomId]);
  });

  socket.on('update_permissions', ({ roomId, targetUsername, permissions }) => {
    const room = meetingRooms[roomId];
    const username = socket.data.user.uid;
    if (room && room.owner === username && room.participants[targetUsername] && permissions && typeof permissions === 'object') {
      room.participants[targetUsername] = {
        canEdit: Boolean(permissions.canEdit), canMic: Boolean(permissions.canMic), canCam: Boolean(permissions.canCam)
      };
      io.to(roomId).emit('room_state', room);
    }
  });

  // WebRTC Mesh Signaling
  socket.on('join_video_room', ({ roomId }) => {
    if (!socket.rooms.has(roomId)) return;
    socket.to(roomId).emit('user_joined_video', { username: socket.data.user.email, socketId: socket.id });
  });

  socket.on('leave_video_room', ({ roomId }) => {
    if (socket.rooms.has(roomId)) socket.to(roomId).emit('user_left_video', { username: socket.data.user.email, socketId: socket.id });
  });

  socket.on('video_offer', ({ roomId, offer, targetId }) => {
    if (!socket.rooms.has(roomId) || !io.sockets.sockets.get(targetId)?.rooms.has(roomId)) return;
    io.to(targetId).emit('video_offer', { offer, senderId: socket.id, socketId: socket.id });
  });

  socket.on('video_answer', ({ roomId, answer, targetId }) => {
    if (!socket.rooms.has(roomId) || !io.sockets.sockets.get(targetId)?.rooms.has(roomId)) return;
    io.to(targetId).emit('video_answer', { answer, senderId: socket.id, socketId: socket.id });
  });

  socket.on('new_ice_candidate', ({ roomId, candidate, targetId }) => {
    if (!socket.rooms.has(roomId) || !io.sockets.sockets.get(targetId)?.rooms.has(roomId)) return;
    io.to(targetId).emit('new_ice_candidate', { candidate, senderId: socket.id, socketId: socket.id });
  });

  const { streamQuantumAutocomplete } = require('./services/aiService');
  socket.on('ai_autocomplete_request', async ({ code, language, roomId }) => {
    try {
      if (!redisClient?.isOpen || typeof code !== 'string' || code.length > 50000 || !['python', 'cpp'].includes(language)) {
        socket.emit('ai_autocomplete_chunk', { chunk: '\n// AI request unavailable' });
        return;
      }
      const rateKey = `socket-ai:${socket.data.user.uid}`;
      const rateCount = await redisClient.incr(rateKey);
      if (rateCount === 1) await redisClient.expire(rateKey, 60);
      if (rateCount > 20) {
        socket.emit('ai_autocomplete_chunk', { chunk: '\n// AI rate limit exceeded' });
        return;
      }
      await streamQuantumAutocomplete(code, language, (chunk) => {
        socket.emit('ai_autocomplete_chunk', { chunk });
        // Also emit to room if we want true pair programming for others to see the AI typing
        if (roomId && socket.rooms.has(roomId)) {
          socket.to(roomId).emit('ai_autocomplete_chunk_remote', { chunk, username: socket.data.user.email });
        }
      });
    } catch (e) {
      console.error(e);
      socket.emit('ai_autocomplete_chunk', { chunk: '\n// AI Error' });
    }
  });

  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
    if (activeMeetingRoom && activeUsername) {
      const room = meetingRooms[activeMeetingRoom];
      if (room) {
        if (room.owner === activeUsername) {
          // If owner leaves, maybe assign a new owner or delete room?
          // For simplicity, we just delete the room state if owner leaves.
          delete meetingRooms[activeMeetingRoom];
          io.to(activeMeetingRoom).emit('room_ended');
        } else {
          delete room.participants[activeUsername];
          io.to(activeMeetingRoom).emit('room_state', room);
        }
      }
    }
  });
});

// Configuration
const PORT = process.env.PORT || 4000;
const RABBITMQ_URL = process.env.RABBITMQ_URL;
const MONGO_URI = process.env.MONGO_URI;
const REDIS_URL = process.env.REDIS_URL;

// AI client
const genAI = process.env.GEMINI_API_KEY ? new GoogleGenerativeAI(process.env.GEMINI_API_KEY) : null;

// Global connections
let channel = null;
let redisClient = null;

const { createAdapter } = require('@socket.io/redis-adapter');

// ============================================================================
// REDIS CONNECTION
// ============================================================================
async function connectRedis() {
  try {
    redisClient = createClient({ url: REDIS_URL });
    redisClient.on('error', (err) => console.error('Redis error:', err.message));
    await redisClient.connect();
    console.log('Connected to Redis');

    const pubClient = redisClient.duplicate();
    const subClient = redisClient.duplicate();
    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));
    console.log('Socket.io Redis Adapter configured');
  } catch (error) {
    console.error('Redis connection failed:', error.message);
    redisClient = null;
    setTimeout(connectRedis, 5000);
  }
}

// ============================================================================
// RABBITMQ CONNECTION
// ============================================================================
async function connectQueue() {
  try {
    const connection = await amqp.connect(RABBITMQ_URL);
    channel = await connection.createConfirmChannel();
    await channel.assertQueue('job_results_dead', { durable: true });
    await channel.assertQueue('job_statuses_dead', { durable: true });
    await channel.assertQueue('quantum_jobs_dead', { durable: true });
    await channel.assertQueue('cpp_jobs_dead', { durable: true });
    const queueArgs = (deadLetterQueue) => ({
      'x-queue-type': 'quorum', 'x-delivery-limit': 5,
      'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': deadLetterQueue,
    });
    await channel.assertQueue('quantum_jobs', { durable: true, arguments: queueArgs('quantum_jobs_dead') });
    await channel.assertQueue('cpp_jobs', { durable: true, arguments: queueArgs('cpp_jobs_dead') });
    await channel.assertQueue('job_results', { durable: true, arguments: queueArgs('job_results_dead') });
    await channel.assertQueue('job_statuses', { durable: true, arguments: queueArgs('job_statuses_dead') });
    channel.prefetch(10);

    channel.consume('job_statuses', async (msg) => {
      if (!msg) return;
      try {
        const data = JSON.parse(msg.content.toString());
        if (typeof data.jobId !== 'string' || typeof data.status !== 'string') {
          channel.nack(msg, false, false);
          return;
        }
        await Job.findOneAndUpdate({ jobId: data.jobId }, { status: 'processing', progress: data.status });
        io.to(data.jobId).emit('job_status', { status: data.status });
        channel.ack(msg);
      } catch (err) {
        console.error('Error processing job status:', err.message);
        channel.nack(msg, false, false);
      }
    });

    // Listen for results from workers
    channel.consume('job_results', async (msg) => {
      if (msg !== null) {
        try {
          const data = JSON.parse(msg.content.toString());
          const { jobId, result } = data;
          if (typeof jobId !== 'string' || !result || typeof result !== 'object') {
            channel.nack(msg, false, false);
            return;
          }

          const status = result.error ? 'failed' : 'completed';
          const jobDoc = await Job.findOneAndUpdate({ jobId, status: { $nin: ['completed', 'failed'] } }, { status, result, progress: null }, { new: true });
          
          let challengeResult = null;
          if (status === 'completed' && jobDoc && jobDoc.challengeId) {
            try {
              const course = await Course.findOne({ 'modules.id': jobDoc.challengeId });
              if (course) {
                const mod = course.modules.find(m => m.id === jobDoc.challengeId);
                if (mod && mod.challenge) {
                  const { metric, criteria } = mod.challenge;
                  const metrics = result.metrics || {};
                  let score = 0;
                  let passed = false;

                  if (metric === 'gates') {
                    if (metrics.gateCount <= criteria.maxGates) {
                      passed = true;
                      score = Math.max(10, 1000 - metrics.gateCount * 10);
                    }
                  } else if (metric === 'depth') {
                    if (metrics.depth <= criteria.maxDepth) {
                      passed = true;
                      score = Math.max(10, 1000 - metrics.depth * 20);
                    }
                  } else if (metric === 'runtime') {
                    if (metrics.runtimeMs <= criteria.maxRuntimeMs) {
                      passed = true;
                      score = Math.max(10, 1000 - Math.floor(metrics.runtimeMs));
                    }
                  } else if (metric === 'fidelity') {
                    // Calculate fidelity if targetState is bell
                    let fidelity = 0;
                    if (result.counts) {
                      const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
                      const p00 = (result.counts['00'] || 0) / total;
                      const p11 = (result.counts['11'] || 0) / total;
                      fidelity = Math.pow(Math.sqrt(p00 * 0.5) + Math.sqrt(p11 * 0.5), 2);
                      metrics.fidelity = fidelity;
                    }
                    if (fidelity >= 0.95) {
                      passed = true;
                      score = Math.floor(fidelity * 1000);
                    }
                  }

                  challengeResult = { passed, score, metrics, title: mod.challenge.title };

                  if (passed && jobDoc.username !== 'Unknown') {
                    // Update ChallengeScore
                    await ChallengeScore.findOneAndUpdate(
                      { username: jobDoc.username, challengeId: jobDoc.challengeId },
                      { 
                        $max: { score: score },
                        $set: { metrics, code: jobDoc.code, timestamp: Date.now() }
                      },
                      { upsert: true, new: true }
                    );

                    // Award XP to user
                    await User.findOneAndUpdate(
                      { firebaseUid: jobDoc.ownerUid },
                      { $inc: { xp: score } }
                    );
                  }
                }
              }
            } catch (e) {
              console.error("Grading error:", e);
            }
          }

          // Emit result to connected websocket clients for this job
          io.to(jobId).emit('job_result', { status, result, challengeResult });
          
          channel.ack(msg);
        } catch (err) {
          console.error("Error processing job_results:", err);
          channel.nack(msg, false, false);
        }
      }
    });

    console.log('Connected to RabbitMQ and listening to job_results');
  } catch (error) {
    console.error('RabbitMQ connection error, retrying in 5s...', error.message);
    setTimeout(connectQueue, 5000);
  }
}

// ============================================================================
// MONGODB CONNECTION
// ============================================================================
async function connectDB() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('Connected to MongoDB');
  } catch (error) {
    console.error('MongoDB connection error', error);
    setTimeout(connectDB, 5000);
  }
}

// ============================================================================
// RATE LIMITERS (applied per-route with different thresholds)
// ============================================================================

// ============================================================================
// RATE LIMITERS (using express-rate-limit)
// ============================================================================

const simulateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: async (req) => {
    // If token exists, limit to 20. If not (Guest Mode), strict limit to 3.
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      return 20;
    }
    return 3;
  },
  message: { error: 'Simulation rate limit exceeded.', errorType: 'rate_limit' },
  standardHeaders: true,
  legacyHeaders: false,
});

const reviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: 'AI review rate limit exceeded. Max 5 requests per minute.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const defaultLimiter = createRateLimiter(() => redisClient, { windowMs: 60 * 1000, max: 100 });

function authenticatedUsername(user) {
  return user?.email ? user.email.split('@')[0] : user?.uid;
}

// ============================================================================
// API ENDPOINTS
// ============================================================================

/**
 * POST /api/projects
 * Save a new cloud project
 */
app.post('/api/projects', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const { title, code, files, language } = req.body;
    if (!code && !files) return res.status(400).json({ error: 'Code or files is required' });
    
    const project = new Project({ title, code, files, language, author: req.user.uid });
    await project.save();
    
    res.status(201).json(project);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/projects/user/:author
 * Retrieve saved projects for a specific user
 */
app.get('/api/projects/user/:author', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const projects = await Project.find({ author: req.user.uid }).sort({ createdAt: -1 });
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/projects/:id
 * Retrieve a saved project by ID
 */
app.get('/api/projects/:id', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const project = await Project.findById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (project.author !== req.user.uid) return res.status(403).json({ error: 'Forbidden' });
    res.json(project);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/curriculum
 * Returns course curriculum. Supports optional pagination.
 *   ?page=1&limit=5  → paginated modules
 *   (no params)      → all modules (backward-compatible)
 */
app.get('/api/curriculum', defaultLimiter, async (req, res) => {
  try {

    const cacheKey = `curriculum:${req.query.page || 'all'}:${req.query.limit || 'all'}`;
    
    // 1. Check Redis Cache
    if (redisClient && redisClient.isOpen) {
      const cachedData = await redisClient.get(cacheKey);
      if (cachedData) {
        return res.json(JSON.parse(cachedData));
      }
    }

    // 2. Fetch from DB on cache miss
    const course = await Course.findOne({ courseId: 'quantum-dev-101' });
    if (!course) return res.json({ modules: [] });

    let responseData;
    // If pagination params are provided, paginate the modules array
    if (req.query.page || req.query.limit) {
      const { page, limit, skip } = parsePagination(req.query);
      const allModules = course.modules || [];
      const paginatedModules = allModules.slice(skip, skip + limit);
      responseData = {
        modules: paginatedModules,
        pagination: buildPaginationMeta(page, limit, allModules.length),
      };
    } else {
      // Default: return everything (backward-compatible)
      responseData = course;
    }

    // 3. Save to Redis Cache (expire in 3600 seconds = 1 hour)
    if (redisClient && redisClient.isOpen) {
      await redisClient.setEx(cacheKey, 3600, JSON.stringify(responseData));
    }

    res.json(responseData);
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/progress/:username
 * Returns progress data for a specific user.
 */
app.get('/api/progress/:username', requireAuth, defaultLimiter, async (req, res) => {
  try {
    if (req.params.username !== req.user.uid) return res.status(403).json({ error: 'Forbidden' });

    const user = await User.findOne({ firebaseUid: req.user.uid });
    res.json(user ? user.progress : []);
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * POST /api/progress/:username
 * Updates progress and awards XP for completing a module.
 */
app.post('/api/progress/:username', requireAuth, defaultLimiter, async (req, res) => {
  try {
    if (req.params.username !== req.user.uid) return res.status(403).json({ error: 'Forbidden' });

    const { moduleId, completed } = req.body;
    if (typeof moduleId !== 'string' || moduleId.length > 120 || typeof completed !== 'boolean') {
      return res.status(400).json({ error: 'Valid moduleId and completed fields are required' });
    }
    const course = await Course.findOne({ courseId: 'quantum-dev-101', 'modules.id': moduleId }).select('_id');
    if (!course) return res.status(400).json({ error: 'Unknown module' });
    let user = await User.findOne({ firebaseUid: req.user.uid });
    
    if (!user) {
      user = new User({ username: `${authenticatedUsername(req.user)}_${req.user.uid.slice(0, 6)}`, firebaseUid: req.user.uid, xp: 0 });
    }

    const existingProgress = user.progress.find(p => p.moduleId === moduleId);
    if (existingProgress) {
      if (!existingProgress.completed && completed) {
        user.xp += 100; // Award 100 XP for completing a module
        existingProgress.completed = true;
      }
    } else {
      user.progress.push({ moduleId, completed });
      if (completed) user.xp += 100;
    }

    await user.save();
    res.json({ success: true, xp: user.xp });
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/leaderboard
 * Returns the top 10 users ranked by XP.
 */
app.get('/api/leaderboard', defaultLimiter, async (req, res) => {
  try {

    const cacheKey = 'leaderboard:top10';
    
    // 1. Check Redis Cache
    if (redisClient && redisClient.isOpen) {
      const cachedData = await redisClient.get(cacheKey);
      if (cachedData) {
        return res.json(JSON.parse(cachedData));
      }
    }

    const topUsers = await User.find().sort({ xp: -1 }).limit(10).select('username xp avatar -_id');
    
    // 2. Save to Redis Cache (expire in 300 seconds = 5 minutes)
    if (redisClient && redisClient.isOpen) {
      await redisClient.setEx(cacheKey, 300, JSON.stringify(topUsers));
    }

    res.json(topUsers);
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/leaderboard/:challengeId
 * Returns the top 10 users for a specific challenge.
 */
app.get('/api/leaderboard/:challengeId', defaultLimiter, async (req, res) => {
  try {
    const { challengeId } = req.params;
    const cacheKey = `leaderboard:challenge:${challengeId}`;
    let cached = null;
    if (redisClient && redisClient.isOpen) {
      cached = await redisClient.get(cacheKey);
    }
    
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const topUsers = await ChallengeScore.find({ challengeId })
      .sort({ score: -1, 'metrics.runtimeMs': 1 }) // Tie-breaker
      .limit(10)
      .select('username score metrics -_id');

    const result = topUsers.map(u => ({
      username: u.username,
      score: u.score,
      avatar: '🏆',
      metrics: u.metrics
    }));

    if (redisClient && redisClient.isOpen) {
      await redisClient.setEx(cacheKey, 60, JSON.stringify(result));
    }

    res.json(result);
  } catch (e) {
    console.error('Challenge Leaderboard Error:', e);
    res.status(500).json({ error: 'Failed to fetch challenge leaderboard' });
  }
});

/**
 * GET /api/user/:username/status
 * Fetches user subscription status
 */
app.get('/api/user/:username/status', requireAuth, defaultLimiter, async (req, res) => {
  try {
    if (req.params.username !== req.user.uid) return res.status(403).json({ error: 'Forbidden' });
    let user = await User.findOne({ firebaseUid: req.user.uid });
    if (!user) {
      user = new User({ username: `${authenticatedUsername(req.user)}_${req.user.uid.slice(0, 6)}`, firebaseUid: req.user.uid, xp: 0 });
    }
    
    // Automatically grant 30-day trial if they have never had proUntil set
    if (!user.proUntil) {
       user.proUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days free trial
       await user.save();
    }
    
    const isPro = user.proUntil > new Date();
    res.json({ isPro });
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

const { getQuantumCodeReview } = require('./services/aiService');

/**
 * POST /api/review
 * Sends user code to an AI model for code review.
 * Rate limited: 5 requests/minute per IP.
 */
app.post('/api/review', requireAuth, defaultLimiter, reviewLimiter, async (req, res) => {
  try {
    const { code, expectedOutput, actualErrorOrOutput } = req.body;
    
    // Check if any API key is configured (handled in the service, but we catch gracefully here too)
    if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
      return res.json({ feedback: "AI Reviewer is disabled (no API key provided)." });
    }

    // This calls our flexible aiService.js wrapper
    const feedback = await getQuantumCodeReview(code, expectedOutput, actualErrorOrOutput);

    res.json({ feedback });
  } catch (e) {
    console.error('AI Review Route Error:', e);
    res.status(500).json({ error: 'AI request failed' });
  }
});

const { getQuantumChatResponse } = require('./services/aiService');

/**
 * POST /api/chat
 * Sends follow-up questions to the AI Tutor.
 */
app.post('/api/chat', requireAuth, defaultLimiter, reviewLimiter, async (req, res) => {
  try {
    const { history, newPrompt, codeContext } = req.body;
    
    if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
      return res.json({ feedback: "AI Tutor is disabled (no API key provided)." });
    }

    const feedback = await getQuantumChatResponse(history || [], newPrompt, codeContext);
    res.json({ feedback });
  } catch (e) {
    console.error('AI Chat Route Error:', e);
    res.status(500).json({ error: 'AI chat failed' });
  }
});

/**
 * POST /api/simulate
 * Creates a simulation job and puts it in the RabbitMQ queue.
 * Rate limited: 10 requests/minute per IP.
 */
app.post('/api/simulate', requireAuth, defaultLimiter, simulateLimiter, async (req, res) => {
  try {
    const idempotencyKey = req.get('Idempotency-Key');
    if (idempotencyKey && !/^[a-zA-Z0-9._:-]{8,128}$/.test(idempotencyKey)) return res.status(400).json({ error: 'Invalid Idempotency-Key' });
    const { files, mainFile, language, noiseModel } = req.body;
    const code = files ? files[mainFile] : req.body.code;
    
    if (!code) {
      return res.status(400).json({ error: 'No code provided' });
    }
    if (idempotencyKey) {
      const existingJob = await Job.findOne({ ownerUid: req.user.uid, idempotencyKey });
      if (existingJob) return res.status(202).json({ jobId: existingJob.jobId, status: existingJob.status });
    }

    // Pre-flight Syntax Validation (<50ms)
    if (language === 'python' || !language) {
      try {
        execSync('python3 -c "import ast, sys; ast.parse(sys.stdin.read())"', { input: code, stdio: 'pipe' });
      } catch (err) {
        let errStr = err.stderr ? err.stderr.toString() : err.message;
        // The error comes back with the file as '<unknown>', clean it up slightly
        errStr = errStr.replace(/<unknown>/g, 'main.py');
        return res.status(400).json({ error: 'SyntaxError:\n' + errStr });
      }
    }

    const defaultMain = language === 'cpp' ? 'main.cpp' : 'main.py';
    const effectiveMain = mainFile || defaultMain;
    const sanitizedFiles = files ? { ...files } : { [effectiveMain]: code };
    if (!sanitizedFiles[effectiveMain]) {
      sanitizedFiles[effectiveMain] = code;
    }
    for (const key of Object.keys(sanitizedFiles)) {
      if (sanitizedFiles[key] === null || sanitizedFiles[key] === undefined) {
        sanitizedFiles[key] = '';
      }
    }

    const jobId = crypto.randomUUID();
    const job = { jobId, code, files: sanitizedFiles, mainFile: effectiveMain, language: language || 'python', noiseModel: noiseModel || 'ideal' };
    const queueName = job.language === 'cpp' ? 'cpp_jobs' : 'quantum_jobs';

    if (channel) {
      await Job.create({ jobId, language: job.language, code, username: authenticatedUsername(req.user), ownerUid: req.user.uid, idempotencyKey });
      try {
        channel.sendToQueue(queueName, Buffer.from(JSON.stringify(job)), { persistent: true });
        await channel.waitForConfirms();
      } catch (publishError) {
        await Job.findOneAndUpdate({ jobId }, { status: 'failed', result: { error: 'Queue publish failed', errorType: 'queue' } });
        throw publishError;
      }
      return res.json({ jobId, status: 'queued', queue: queueName });
    } else {
      return res.status(503).json({ error: 'Queue not ready', errorType: 'queue' });
    }
  } catch (e) {
    res.status(500).json({ error: 'Failed to create job', errorType: 'queue' });
  }
});

/**
 * POST /api/submit
 * Submits a solution for a challenge to the grading queue.
 */
app.post('/api/submit', requireAuth, defaultLimiter, simulateLimiter, async (req, res) => {
  try {
    const idempotencyKey = req.get('Idempotency-Key');
    if (idempotencyKey && !/^[a-zA-Z0-9._:-]{8,128}$/.test(idempotencyKey)) return res.status(400).json({ error: 'Invalid Idempotency-Key' });
    const { files, mainFile, language, challengeId } = req.body;
    const code = files ? files[mainFile] : req.body.code;
    
    if (!code || !challengeId) {
      return res.status(400).json({ error: 'Code and challengeId required' });
    }
    if (idempotencyKey) {
      const existingJob = await Job.findOne({ ownerUid: req.user.uid, idempotencyKey });
      if (existingJob) return res.status(202).json({ jobId: existingJob.jobId, status: existingJob.status });
    }

    // Pre-flight Syntax Validation (<50ms)
    if (language === 'python' || !language) {
      try {
        execSync('python3 -c "import ast, sys; ast.parse(sys.stdin.read())"', { input: code, stdio: 'pipe' });
      } catch (err) {
        let errStr = err.stderr ? err.stderr.toString() : err.message;
        errStr = errStr.replace(/<unknown>/g, 'main.py');
        return res.status(400).json({ error: 'SyntaxError:\n' + errStr });
      }
    }

    // Get username from decoded token set by requireAuth
    const username = req.user.email ? req.user.email.split('@')[0] : 'Unknown';

    const defaultMain = language === 'cpp' ? 'main.cpp' : 'main.py';
    const effectiveMain = mainFile || defaultMain;
    const sanitizedFiles = files ? { ...files } : { [effectiveMain]: code };
    if (!sanitizedFiles[effectiveMain]) {
      sanitizedFiles[effectiveMain] = code;
    }
    for (const key of Object.keys(sanitizedFiles)) {
      if (sanitizedFiles[key] === null || sanitizedFiles[key] === undefined) {
        sanitizedFiles[key] = '';
      }
    }

    const jobId = crypto.randomUUID();
    const job = { jobId, code, files: sanitizedFiles, mainFile: effectiveMain, language: language || 'python', challengeId, username };
    const queueName = job.language === 'cpp' ? 'cpp_jobs' : 'quantum_jobs';

    if (channel) {
      await Job.create({ jobId, language: job.language, code, challengeId, username, ownerUid: req.user.uid, idempotencyKey });
      try {
        channel.sendToQueue(queueName, Buffer.from(JSON.stringify(job)), { persistent: true });
        await channel.waitForConfirms();
      } catch (publishError) {
        await Job.findOneAndUpdate({ jobId }, { status: 'failed', result: { error: 'Queue publish failed', errorType: 'queue' } });
        throw publishError;
      }
      return res.json({ jobId, status: 'queued', queue: queueName });
    } else {
      return res.status(503).json({ error: 'Queue not ready', errorType: 'queue' });
    }
  } catch (e) {
    res.status(500).json({ error: 'Failed to submit challenge', errorType: 'queue' });
  }
});

/**
 * GET /api/job/:jobId
 * Check the status of a single simulation job.
 * Rate limited: 120 requests/minute per IP (used for polling).
 */
app.get('/api/job/:jobId', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const job = await Job.findOne({ jobId: req.params.jobId });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (job.ownerUid !== req.user.uid) return res.status(403).json({ error: 'Forbidden' });
    res.json(job);
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/jobs
 * Paginated list of all simulation jobs.
 *   ?page=1&limit=10           → page 1, 10 per page
 *   ?status=completed          → filter by status
 *   ?language=python           → filter by language
 *   ?sort=createdAt&order=desc → sort (default: newest first)
 */
app.get('/api/jobs', requireAuth, defaultLimiter, async (req, res) => {
  try {

    const { page, limit, skip } = parsePagination(req.query);

    // Build filter
    const filter = { ownerUid: req.user.uid };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.language) filter.language = req.query.language;

    // Sort
    const sortField = req.query.sort || 'createdAt';
    const sortOrder = req.query.order === 'asc' ? 1 : -1;

    // Query with pagination
    const [jobs, total] = await Promise.all([
      Job.find(filter)
        .sort({ [sortField]: sortOrder })
        .skip(skip)
        .limit(limit)
        .select('jobId language status createdAt -_id'),  // exclude code for list view
      Job.countDocuments(filter),
    ]);

    res.json({
      jobs,
      pagination: buildPaginationMeta(page, limit, total),
    });
  } catch (e) {
    res.status(500).json({ error: 'Request failed' });
  }
});

// ============================================================================
// MONETIZATION & EMAIL ENDPOINTS
// ============================================================================

/**
 * POST /api/payment/orders
 * Generates a Razorpay order ID for the Pro subscription
 */
app.post('/api/payment/orders', requireAuth, defaultLimiter, async (req, res) => {
  try {
    if (!razorpay) return res.status(503).json({ error: 'Payments are not configured' });
    const options = {
      amount: 1 * 100, // ₹1 in paise (1 month extension)
      currency: "INR",
      receipt: `rcpt_${req.user.uid}`
    };
    const order = await razorpay.orders.create(options);
    res.json(order);
  } catch (error) {
    console.error('Razorpay Error:', error);
    res.status(500).json({ error: 'Could not create order' });
  }
});

/**
 * POST /api/payment/verify
 * Verifies Razorpay payment signature and upgrades user to Pro
 */
app.post('/api/payment/verify', requireAuth, defaultLimiter, async (req, res) => {
  try {
    if (!razorpay || !process.env.RAZORPAY_KEY_SECRET) return res.status(503).json({ error: 'Payments are not configured' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const body = razorpay_order_id + "|" + razorpay_payment_id;

    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '')
      .update(body.toString())
      .digest('hex');

    const expectedBuffer = Buffer.from(expectedSignature);
    const suppliedBuffer = Buffer.from(String(razorpay_signature || ''));
    if (expectedBuffer.length === suppliedBuffer.length && crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)) {
      // Payment is legit! Extend user's Pro status by 30 days
      const order = await razorpay.orders.fetch(razorpay_order_id);
      if (order.receipt !== `rcpt_${req.user.uid}` || order.status !== 'paid') return res.status(403).json({ success: false, error: 'Payment does not belong to this user' });
      await User.findOneAndUpdate(
        { firebaseUid: req.user.uid },
        { $setOnInsert: { username: `${authenticatedUsername(req.user)}_${req.user.uid.slice(0, 6)}`, firebaseUid: req.user.uid, xp: 0 } },
        { upsert: true, new: true }
      );
      const user = await User.findOneAndUpdate(
        { firebaseUid: req.user.uid, verifiedPaymentIds: { $ne: razorpay_payment_id } },
        [{ $set: {
          verifiedPaymentIds: { $setUnion: [{ $ifNull: ['$verifiedPaymentIds', []] }, [razorpay_payment_id]] },
          proUntil: { $dateAdd: {
            startDate: { $cond: [{ $gt: ['$proUntil', '$$NOW'] }, '$proUntil', '$$NOW'] },
            unit: 'day', amount: 30
          } }
        } }],
        { new: true }
      );
      if (!user) return res.json({ success: true, message: 'Payment was already applied.' });
      res.json({ success: true, message: 'Payment verified, extended Pro for 30 days!' });
    } else {
      res.status(400).json({ success: false, error: 'Invalid signature' });
    }
  } catch (error) {
    console.error('Razorpay Verify Error:', error);
    res.status(500).json({ error: 'Verification failed' });
  }
});

/**
 * POST /api/email/welcome
 * Sends a welcome email via Resend
 */
app.post('/api/email/welcome', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const email = req.user.email;
    const name = req.user.name;
    if (!email) return res.status(400).json({ error: 'Email required' });

    // Skip sending if API key is not configured (to avoid crashing in dev)
    if (!process.env.RESEND_API_KEY) {
      return res.json({ success: true, note: 'Mocked email send - missing Resend API key' });
    }

    const { data, error } = await resend.emails.send({
      from: 'QuantumEdge <onboarding@resend.dev>', // Update to verified domain in prod
      to: [email],
      subject: 'Welcome to QuantumEdge! 🚀',
      html: `<h2>Welcome to the Quantum Future, ${name || 'Explorer'}!</h2>
             <p>We're thrilled to have you join QuantumEdge. Jump into the Lab and start building your first quantum circuit today.</p>
             <br/>
             <p>Happy Coding,<br/>The QuantumEdge Team</p>`,
    });

    if (error) {
      return res.status(502).json({ error: 'Could not send welcome email' });
    }
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ error: 'Request failed' });
  }
});

// ============================================================================
// DISCUSS / COMMUNITY FORUM ENDPOINTS (LeetCode Style)
// ============================================================================

const SEED_DISCUSSIONS = [
  {
    title: "Intuitive explanation of Hadamard gate & Superposition with Bloch Sphere",
    category: "Quantum Fundamentals",
    tags: ["Bloch Sphere", "Superposition", "H-Gate", "Qubit"],
    author: { email: "elena.v@quantumlab.io", username: "ElenaV_Quantum", avatar: "👩‍🔬" },
    upvotes: 42,
    upvotedBy: ["elena.v@quantumlab.io"],
    views: 184,
    content: "A lot of beginners think of the Hadamard gate as just generating a 50/50 probability coin flip. But geometrically on the Bloch sphere, H is a 180° rotation around the X+Z diagonal axis!\n\nWhen applying H to $|0\\rangle$:\n\n$$H|0\\rangle = \\frac{|0\\rangle + |1\\rangle}{\\sqrt{2}} = |+\\rangle$$\n\nNotice how the phase is strictly positive (+). If you apply H to $|1\\rangle$:\n\n$$H|1\\rangle = \\frac{|0\\rangle - |1\\rangle}{\\sqrt{2}} = |-\\rangle$$\n\nNotice the negative sign! This relative phase is what allows quantum interference in Grover's and Shor's algorithms. What are your tips for visualizing multi-qubit phase kickback?",
    comments: [
      {
        author: { email: "marcus.k@mit.edu", username: "MarcusQ", avatar: "👨‍💻" },
        content: "Great summary! The key takeaway is always phase kickback: without the negative phase on |1⟩, algorithms like Deutsch-Jozsa wouldn't work at all.",
        upvotes: 14,
        upvotedBy: [],
        createdAt: new Date(Date.now() - 3600000 * 12)
      },
      {
        author: { email: "sarah.c@oxford.ac.uk", username: "SarahQuEST", avatar: "🧪" },
        content: "In C++ QuEST, calling hadamard(qureg, targetQubit) modifies the complex state vector directly in O(2^N) time. Super fast!",
        upvotes: 7,
        upvotedBy: [],
        createdAt: new Date(Date.now() - 3600000 * 5)
      }
    ],
    createdAt: new Date(Date.now() - 3600000 * 24)
  },
  {
    title: "Tips for optimizing Circuit Depth in VQE (Hardware Efficient Ansatz)",
    category: "Qiskit & Algorithms",
    tags: ["VQE", "Optimization", "Noisy Hardware", "Qiskit"],
    author: { email: "dev.patel@qiskit.org", username: "DevPatel", avatar: "⚛️" },
    upvotes: 38,
    upvotedBy: [],
    views: 142,
    content: "When running Variational Quantum Eigensolver (VQE) on near-term NISQ hardware or with depolarizing noise in QuantumEdge, minimizing two-qubit CNOT depth is essential.\n\nHere are 3 techniques that reduced our depth by 45%:\n1. Use linear entanglement (`entanglement='linear'`) instead of full all-to-all connectivity.\n2. Utilize `transpile(circuit, optimization_level=3)` with custom layout.\n3. Cancel adjacent rotational gates ($R_z(\\theta_1) R_z(\\theta_2) = R_z(\\theta_1 + \\theta_2)$).\n\nHas anyone benchmarked COBYLA vs SPSA on the depolarizing noise model?",
    comments: [
      {
        author: { email: "kai.t@tokyo-u.ac.jp", username: "KaiTanaka", avatar: "🚀" },
        content: "SPSA is definitely more robust than COBYLA when the noise rate exceeds 0.02. COBYLA gets trapped in local stochastic fluctuations.",
        upvotes: 11,
        upvotedBy: [],
        createdAt: new Date(Date.now() - 3600000 * 8)
      }
    ],
    createdAt: new Date(Date.now() - 3600000 * 48)
  },
  {
    title: "C++ QuEST vs Python Qiskit: Benchmark results on 20-qubit statevectors",
    category: "QuEST & C++ Performance",
    tags: ["QuEST", "C++", "Qiskit", "Benchmarks", "Performance"],
    author: { email: "alex.m@zurich.ch", username: "AlexZurich", avatar: "⚡" },
    upvotes: 65,
    upvotedBy: [],
    views: 310,
    content: "We tested simulating a 20-qubit Random Quantum Circuit on QuantumEdge's worker infrastructure.\n\n**Results:**\n- Python Qiskit (Aer Simulator): ~1.42 seconds\n- C++ QuEST (OpenMP multithreaded): ~0.28 seconds (5x speedup!)\n\nQuEST's memory layout directly exploits vectorized cache lines. If you're doing heavy parameter scans, write your inner loop in C++ with QuEST!",
    comments: [
      {
        author: { email: "priya.s@iitb.ac.in", username: "PriyaS", avatar: "👩‍💻" },
        content: "Confirmed! We also saw that memory usage stays practically flat in QuEST compared to Python's object overhead.",
        upvotes: 19,
        upvotedBy: [],
        createdAt: new Date(Date.now() - 3600000 * 2)
      }
    ],
    createdAt: new Date(Date.now() - 3600000 * 72)
  },
  {
    title: "How to prepare GHZ state with minimum depth on 5 qubits?",
    category: "Quantum Fundamentals",
    tags: ["GHZ State", "Entanglement", "Challenge"],
    author: { email: "lucas.b@inria.fr", username: "LucasB", avatar: "🔮" },
    upvotes: 27,
    upvotedBy: [],
    views: 95,
    content: "Can we prepare $|\\text{GHZ}\\rangle = \\frac{|00000\\rangle + |11111\\rangle}{\\sqrt{2}}$ in depth $O(\\log N)$ instead of sequential CNOTs?\n\nYes! Using a binary tree of CNOT gates, you can entangle $N$ qubits in $O(\\log_2 N)$ steps. Check out the Circuit Builder in the Lab to test it!",
    comments: [
      {
        author: { email: "chen.w@tsinghua.edu.cn", username: "ChenWei", avatar: "📐" },
        content: "Very elegant. On architectures with Star topology, tree distribution is optimal.",
        upvotes: 8,
        upvotedBy: [],
        createdAt: new Date(Date.now() - 3600000 * 18)
      }
    ],
    createdAt: new Date(Date.now() - 3600000 * 96)
  },
  {
    title: "Quantum Computing Interview Questions: What companies actually ask in 2026",
    category: "Interview & Research",
    tags: ["Interview", "Career", "IBM", "Rigetti", "Google Quantum"],
    author: { email: "hannah.k@quantumhire.com", username: "HannahQ", avatar: "💼" },
    upvotes: 89,
    upvotedBy: [],
    views: 450,
    content: "Compiled from 25+ recent interviews across quantum software companies:\n1. Explain the difference between T1 (longitudinal relaxation) and T2 (dephasing) coherence times.\n2. Write a circuit to measure $\\langle Z_0 Z_1 \\rangle$ without destroying the state.\n3. How does error mitigation (Zero Noise Extrapolation) differ from fault-tolerant surface codes?\n4. Implement Grover diffusion operator in Qiskit.\n\nDrop your solutions or questions below!",
    comments: [
      {
        author: { email: "dan.r@stanford.edu", username: "DanR", avatar: "🎓" },
        content: "Question 2 is a classic! You use an ancillary qubit with two CNOTs or compute the parity using phase kickback.",
        upvotes: 24,
        upvotedBy: [],
        createdAt: new Date(Date.now() - 3600000 * 6)
      }
    ],
    createdAt: new Date(Date.now() - 3600000 * 120)
  }
];

async function seedDiscussionsIfEmpty() {
  try {
    const count = await DiscussionPost.countDocuments();
    if (count === 0) {
      await DiscussionPost.insertMany(SEED_DISCUSSIONS);
      console.log('Seeded initial community discussions');
    } else {
      await DiscussionPost.updateOne(
        { title: SEED_DISCUSSIONS[0].title },
        { $set: { content: SEED_DISCUSSIONS[0].content } }
      );
    }
  } catch (err) {
    console.error('Error seeding discussions:', err);
  }
}

/**
 * GET /api/discuss
 * Query: ?category=...&search=...&tag=...&sort=newest|top|views|comments
 */
app.get('/api/discuss', defaultLimiter, async (req, res) => {
  try {
    await seedDiscussionsIfEmpty();

    const { category, search, tag, sort } = req.query;
    const filter = {};

    if (category && category !== 'All Topics' && category !== 'all') {
      filter.category = category;
    }

    if (tag) {
      filter.tags = tag;
    }

    if (typeof search === 'string' && search.trim()) {
      const q = search.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { title: { $regex: q, $options: 'i' } },
        { content: { $regex: q, $options: 'i' } },
        { tags: { $regex: q, $options: 'i' } },
        { 'author.username': { $regex: q, $options: 'i' } }
      ];
    }

    let sortObj = { createdAt: -1 };
    if (sort === 'top') {
      sortObj = { upvotes: -1, createdAt: -1 };
    } else if (sort === 'views') {
      sortObj = { views: -1, createdAt: -1 };
    }

    let posts = await DiscussionPost.find(filter).sort(sortObj);

    if (sort === 'comments') {
      posts = posts.sort((a, b) => (b.comments?.length || 0) - (a.comments?.length || 0));
    }

    res.json(posts);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /api/discuss/:id
 */
app.get('/api/discuss/:id', defaultLimiter, async (req, res) => {
  try {
    const post = await DiscussionPost.findByIdAndUpdate(
      req.params.id,
      { $inc: { views: 1 } },
      { new: true }
    );
    if (!post) return res.status(404).json({ error: 'Discussion not found' });
    res.json(post);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * POST /api/discuss
 */
app.post('/api/discuss', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const { title, content, category, tags } = req.body;
    if (typeof title !== 'string' || !title.trim() || title.length > 200) {
      return res.status(400).json({ error: 'Title is required' });
    }
    if (typeof content !== 'string' || !content.trim() || content.length > 20000) {
      return res.status(400).json({ error: 'Content is required' });
    }

    const post = new DiscussionPost({
      title: title.trim(),
      content: content.trim(),
      category: category || 'General',
      tags: (Array.isArray(tags) ? tags : (typeof tags === 'string' ? tags.split(',') : [])).filter(tag => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean).slice(0, 10),
      author: { email: req.user.email || '', username: req.user.name || authenticatedUsername(req.user), avatar: '⚛️' }
    });

    await post.save();
    res.status(201).json(post);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * POST /api/discuss/:id/upvote
 */
app.post('/api/discuss/:id/upvote', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const identifier = req.user.uid;
    const post = await DiscussionPost.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Discussion not found' });

    const hasUpvoted = post.upvotedBy.includes(identifier);
    if (hasUpvoted) {
      post.upvotedBy = post.upvotedBy.filter(id => id !== identifier);
      post.upvotes = Math.max(0, post.upvotes - 1);
    } else {
      post.upvotedBy.push(identifier);
      post.upvotes += 1;
    }

    await post.save();
    res.json({ upvotes: post.upvotes, hasUpvoted: !hasUpvoted });
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * POST /api/discuss/:id/comments
 */
app.post('/api/discuss/:id/comments', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const { content } = req.body;
    if (typeof content !== 'string' || !content.trim() || content.length > 10000) {
      return res.status(400).json({ error: 'Comment content is required' });
    }

    const post = await DiscussionPost.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Discussion not found' });

    const newComment = {
      author: { email: req.user.email || '', username: req.user.name || authenticatedUsername(req.user), avatar: '💬' },
      content: content.trim(),
      upvotes: 0,
      upvotedBy: [],
      createdAt: new Date()
    };

    post.comments.push(newComment);
    await post.save();
    res.status(201).json(post.comments[post.comments.length - 1]);
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * POST /api/discuss/:id/comments/:commentId/upvote
 */
app.post('/api/discuss/:id/comments/:commentId/upvote', requireAuth, defaultLimiter, async (req, res) => {
  try {
    const identifier = req.user.uid;
    const post = await DiscussionPost.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Discussion not found' });

    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });

    const hasUpvoted = comment.upvotedBy.includes(identifier);
    if (hasUpvoted) {
      comment.upvotedBy = comment.upvotedBy.filter(id => id !== identifier);
      comment.upvotes = Math.max(0, comment.upvotes - 1);
    } else {
      comment.upvotedBy.push(identifier);
      comment.upvotes += 1;
    }

    await post.save();
    res.json({ upvotes: comment.upvotes, hasUpvoted: !hasUpvoted });
  } catch (err) {
    res.status(500).json({ error: 'Request failed' });
  }
});

/**
 * GET /health
 * Health check endpoint showing status of all connections.
 */
app.get('/health', (req, res) => {
  const services = {
    mongodb: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    rabbitmq: channel ? 'connected' : 'disconnected',
    redis: redisClient?.isOpen ? 'connected' : 'disconnected',
  };
  const ready = Object.values(services).every(status => status === 'connected');
  res.json({ status: 'ok', services });
});

app.get('/ready', (req, res) => {
  const services = {
    mongodb: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    rabbitmq: channel ? 'connected' : 'disconnected',
    redis: redisClient?.isOpen ? 'connected' : 'disconnected',
  };
  const ready = Object.values(services).every(status => status === 'connected');
  res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', services });
});

// ============================================================================
// SERVER STARTUP
// ============================================================================
if (require.main === module) {
  httpServer.listen(PORT, async () => {
    console.log(`API Gateway & WebSocket server running on port ${PORT}`);
    await connectDB();
    await connectRedis();
    await connectQueue();
  });
}

module.exports = { app, httpServer };
