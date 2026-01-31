// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const upload = multer({ storage: multer.memoryStorage() });
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// In-memory rooms store. For a small private game this is fine.
const rooms = {}; // roomId -> { messages: [], settings: {snippetLength, bestOf}, players: Set(socketId), host: socketId, state: {...} }

// Create a room (host)
app.post('/create-room', (req, res) => {
  const roomId = uuidv4().slice(0, 8);
  rooms[roomId] = {
    messages: null,
    settings: { 
      snippetLength: 3, 
      firstTo: 3,
      gameMode: 'classic', // 'classic' or 'battle'
      // Updated default Battle Mode values
      battleMode: {
        hp: 1000,
        categoryHeal: 30,
        trapezoidalZeroDistance: 450,
        minimumDamageLast: 50,
        trapezPeak: 300,
        multiplierIncrement: 0.5
      }
    },
    players: new Set(),
    host: null,
    state: null,
    channels: [] // Will store unique channel names from uploaded messages
  };
  res.json({ roomId });
});

// Upload JSON for a room (host uploads the discord export JSON file)
app.post('/upload/:roomId', upload.single('file'), (req, res) => {
  const { roomId } = req.params;
  const { append } = req.query; // Check if we should append or replace
  if (!rooms[roomId]) return res.status(404).json({ error: 'room not found' });
  if (!req.file) return res.status(400).json({ error: 'no file uploaded' });
  try {
    const text = req.file.buffer.toString('utf8');
    const parsed = JSON.parse(text);
    // Expect structure similar to what you posted: messages array at top-level
    const messages = parsed.messages || parsed;
    if (!Array.isArray(messages)) return res.status(400).json({ error: 'no messages array found in JSON' });
    
    // Extract channel name from the file
    const channelName = parsed.channel?.name || 'Unknown Channel';
    
    // Normalize messages: only keep id, content, author, timestamp, and channel
    const normalized = messages.map(m => {
      let authorName = (m.author && (m.author.nickname || m.author.name)) || 'Unknown';
      
      // Special case: enmys old acc >:(
      if (authorName === 'e_nmy') {
        authorName = 'enmy (13:28.46)';
      }
      
      return {
        id: m.id,
        content: m.content || '',
        author: authorName,
        timestamp: m.timestamp,
        channel: channelName
      };
    }).filter(m => m.timestamp); // discard messages without timestamp

    // If append mode and messages already exist, append to existing messages
    if (append === 'true' && rooms[roomId].messages) {
      // Create a Set of existing message IDs to avoid duplicates
      const existingIds = new Set(rooms[roomId].messages.map(m => m.id));
      const newMessages = normalized.filter(m => !existingIds.has(m.id));
      rooms[roomId].messages = [...rooms[roomId].messages, ...newMessages];
    } else {
      // Replace mode (default)
      rooms[roomId].messages = normalized;
    }

    // Update channels list (unique channel names)
    const channelSet = new Set(rooms[roomId].messages.map(m => m.channel));
    rooms[roomId].channels = Array.from(channelSet).sort();

    const totalCount = rooms[roomId].messages.length;
    return res.json({ ok: true, count: totalCount, newMessages: normalized.length, channels: rooms[roomId].channels });
  } catch (err) {
    console.error(err);
    return res.status(400).json({ error: 'invalid json' });
  }
});

// Update settings
app.post('/settings/:roomId', (req, res) => {
  const { roomId } = req.params;
  const { snippetLength, firstTo, gameMode, battleMode } = req.body;
  if (!rooms[roomId]) return res.status(404).json({ error: 'room not found' });
  
  rooms[roomId].settings.snippetLength = Math.max(1, Number(snippetLength) || 3);
  rooms[roomId].settings.firstTo = Math.max(1, Number(firstTo) || 3);
  
  if (gameMode) {
    rooms[roomId].settings.gameMode = gameMode;
  }
  
  if (battleMode) {
    rooms[roomId].settings.battleMode = {
      hp: Math.max(1, Number(battleMode.hp) || 1000),
      categoryHeal: Math.max(0, Number(battleMode.categoryHeal) || 30),
      trapezoidalZeroDistance: Math.max(1, Number(battleMode.trapezoidalZeroDistance) || 450),
      minimumDamageLast: Math.max(0, Number(battleMode.minimumDamageLast) || 50),
      trapezPeak: Math.max(0, Number(battleMode.trapezPeak) || 300),
      multiplierIncrement: Math.max(0, Number(battleMode.multiplierIncrement) || 0.5)
    };
  }
  // Broadcast updated settings to all players in the room so clients can update UI/state
try {
  const room = rooms[roomId];
  if (room) {
    io.to(roomId).emit('settings-updated', room.settings);
  }
} catch (err) {
  console.error('Failed to broadcast settings update', err);
}

  res.json({ ok: true, settings: rooms[roomId].settings });
});

// Socket.io real-time
io.on('connection', socket => {
  console.log('socket connected', socket.id);

  socket.on('join-room', ({ roomId, name }, cb) => {
    if (!rooms[roomId]) return cb && cb({ error: 'room not found' });
    socket.join(roomId);
    
    // First player to join becomes host
    const isFirstPlayer = rooms[roomId].players.size === 0;
    if (isFirstPlayer) {
      rooms[roomId].host = socket.id;
    }
    
    rooms[roomId].players.add(socket.id);
    socket.data.roomId = roomId;
    socket.data.name = name || 'Player';
    socket.data.isHost = isFirstPlayer;
    
    // send room state
    cb && cb({ 
      ok: true, 
      settings: rooms[roomId].settings, 
      uploaded: !!rooms[roomId].messages,
      isHost: isFirstPlayer,
      channels: rooms[roomId].channels || []
    });
    io.to(roomId).emit('player-list', { count: rooms[roomId].players.size });
  });

  socket.on('leave-room', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.leave(roomId);
    rooms[roomId] && rooms[roomId].players.delete(socket.id);
    io.to(roomId).emit('player-list', { count: rooms[roomId].players.size });
  });

  socket.on('start-game', async ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return socket.emit('error-message', 'Room not found');
    if (!room.messages || room.messages.length === 0) return socket.emit('error-message', 'No messages uploaded');

    const isBattleMode = room.settings.gameMode === 'battle';
    const firstTo = room.settings.firstTo || 3;
    
    // Track player names by socket ID
    const playerNames = {};
    room.players.forEach(sid => {
      const s = io.sockets.sockets.get(sid);
      if (s) {
        playerNames[sid] = s.data.name || 'Player';
      }
    });
    
    // Initialize game state
    if (isBattleMode) {
      const initialHP = room.settings.battleMode.hp;
		const healthPoints = {};
		const multipliers = {};
		room.players.forEach(sid => {
		  healthPoints[sid] = initialHP;
		  multipliers[sid] = 1.0;
		});

		room.state = {
		  gameMode: 'battle',
		  battleSettings: room.settings.battleMode,
		  initialHP,                // <-- NEW: store initial HP for scaling
		  healthPoints,
		  multipliers,
		  ghosts: new Set(),
		  playerNames,
		  currentRound: 0,
		  usedIndices: new Set(),
		  awaitingGuesses: {},
		  pendingMatchEnd: null
		};


    } else {
      room.state = {
        gameMode: 'classic',
        firstTo,
        scores: {}, // socketId -> wins
        playerNames,
        currentRound: 0,
        usedIndices: new Set(),
        awaitingGuesses: {}, // socketId -> guess
        pendingMatchEnd: null
      };
    }

    // Notify players
    io.to(roomId).emit('game-started', { 
	  gameMode: room.state.gameMode,
	  firstTo: room.state.firstTo,
	  battleSettings: room.state.battleSettings,
	  channels: room.channels,
	  initialHP: room.state.initialHP     // <-- NEW
	});


    // start first round
    startNextRound(roomId);
  });

  socket.on('submit-guess', ({ roomId, guess, channel }) => {
    const room = rooms[roomId];
    if (!room || !room.state) return;
    
    const isBattleMode = room.state.gameMode === 'battle';
    
    if (isBattleMode) {
      room.state.awaitingGuesses[socket.id] = { guess, channel, name: socket.data.name };
    } else {
      room.state.awaitingGuesses[socket.id] = { guess, name: socket.data.name };
    }
    
    // check if all connected players have submitted
    const playerSockets = Array.from(room.players);
    const guessesCount = Object.keys(room.state.awaitingGuesses).length;
    if (guessesCount >= playerSockets.length) {
      // resolve round
      resolveRound(roomId);
    } else {
      // notify waiting
      io.to(roomId).emit('waiting-for-others', { received: guessesCount });
    }
  });

  socket.on('continue-round', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || !room.state) return;
    // Only allow host to continue
    if (socket.id !== room.host) return;
    
    // Check if this was the final round
    if (room.state.pendingMatchEnd) {
      // Don't start next round, game is over
      return;
    }
    
    startNextRound(roomId);
  });

  socket.on('show-final-results', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || !room.state) return;
    // Only allow host to show results
    if (socket.id !== room.host) return;
    
    if (room.state.pendingMatchEnd) {
      io.to(roomId).emit('match-end', room.state.pendingMatchEnd);
      room.state = null; // reset
    }
  });

  socket.on('new-game', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    // Only allow host to start new game
    if (socket.id !== room.host) return;
    
    // Reset game state but keep players and messages
    room.state = null;
    
    // Notify all players to return to lobby
    io.to(roomId).emit('new-game-started');
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (roomId && rooms[roomId]) {
      rooms[roomId].players.delete(socket.id);
      io.to(roomId).emit('player-list', { count: rooms[roomId].players.size });
    }
  });
});

function startNextRound(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  const { messages, settings, state } = room;
  if (!state) return;
  state.currentRound += 1;
  state.awaitingGuesses = {};

  // Choose messages with actual content, skip "(no content)" messages
  const L = settings.snippetLength || 3;
  
  // Filter messages that have actual content
  const validMessages = messages.filter(m => m.content && m.content.trim() !== '');
  
  if (validMessages.length < L) {
    // Not enough valid messages
    io.to(roomId).emit('error-message', `Not enough messages with content. Need at least ${L} messages.`);
    return;
  }
  
  let startIndex;
  let selectedMessages = [];
  let tries = 0;
  const maxStart = validMessages.length - L;
  
  do {
    startIndex = Math.floor(Math.random() * (maxStart + 1));
    tries++;
    if (tries > 500) break;
  } while (state.usedIndices.has(startIndex) && tries < 500);
  
  state.usedIndices.add(startIndex);
  selectedMessages = validMessages.slice(startIndex, startIndex + L);
  
  // Get context messages (10 before and 10 after) and keep in state BUT DO NOT SEND THEM TO PLAYERS YET
  const contextBefore = validMessages.slice(Math.max(0, startIndex - 10), startIndex);
  const contextAfter = validMessages.slice(startIndex + L, Math.min(validMessages.length, startIndex + L + 10));
  
  state.currentSnippet = {
    startIndex,
    length: L,
    messages: selectedMessages,
    actualChannel: selectedMessages[0].channel, // The channel to guess
    contextBefore,
    contextAfter
  };

  // send snippet (contents only) to players — NO context during guessing phase
  const payload = {
    round: state.currentRound,
    snippet: state.currentSnippet.messages.map(m => ({ author: m.author, content: m.content })),
    // contextBefore and contextAfter intentionally omitted here to hide context during guessing
    gameMode: state.gameMode
  };
  
  // In battle mode, also send current HP and multipliers
  if (state.gameMode === 'battle') {
    payload.healthPoints = state.healthPoints;
    payload.multipliers = state.multipliers;
    payload.ghosts = Array.from(state.ghosts);
    payload.playerNames = state.playerNames;
	payload.initialHP = state.initialHP; // <-- NEW
  }
  
  io.to(roomId).emit('new-round', payload);
}

function resolveRound(roomId) {
  const room = rooms[roomId];
  const state = room.state;
  const snippet = state.currentSnippet;
  
  if (state.gameMode === 'battle') {
    resolveBattleRound(roomId);
  } else {
    resolveClassicRound(roomId);
  }
}

function resolveClassicRound(roomId) {
  const room = rooms[roomId];
  const state = room.state;
  const snippet = state.currentSnippet;
  // Actual date to guess: timestamp of the first message
  const actualTs = new Date(snippet.messages[0].timestamp);

  // Compute distances
  const results = [];
  for (const [socketId, { guess, name }] of Object.entries(state.awaitingGuesses)) {
    let guessedDate = new Date(guess);
    if (isNaN(guessedDate)) {
      // try parsing partial dates like '2022-03-25' -> treat as local midnight
      const parsed = Date.parse(guess);
      guessedDate = isNaN(parsed) ? null : new Date(parsed);
    }
    const diffMs = guessedDate ? Math.abs(guessedDate - actualTs) : Number.POSITIVE_INFINITY;
    results.push({ initialHP: state.initialHP, socketId, name, guess: guessedDate ? guessedDate.toISOString() : null, diffMs });
  }

  // sort by diff
  results.sort((a, b) => a.diffMs - b.diffMs);
  const winner = results[0];
  // update scores
  if (!state.scores[winner.socketId]) state.scores[winner.socketId] = 0;
  state.scores[winner.socketId] += 1;

  // prepare readable results
  const readable = results.map(r => ({ name: r.name, guess: r.guess, diffHours: Number((r.diffMs / (1000 * 60 * 60)).toFixed(2)) }));

  // Check if someone reached firstTo points
  const maxScore = Math.max(...Object.values(state.scores));
  const isFinalRound = maxScore >= state.firstTo;
  
  if (isFinalRound) {
    // Store match end data to send later when host continues
    const championSocket = Object.entries(state.scores).find(([, score]) => score >= state.firstTo)[0];
    const champName = state.playerNames[championSocket] || 'Winner';
    
    state.pendingMatchEnd = {
      champion: champName,
      finalScores: state.scores,
      playerNames: state.playerNames
    };
  }
  
  // Include context in reveal phase
  const contextBefore = snippet.contextBefore.map(m => ({ author: m.author, content: m.content }));
  const contextAfter = snippet.contextAfter.map(m => ({ author: m.author, content: m.content }));

  io.to(roomId).emit('round-result', { 
    actual: actualTs.toISOString(), 
    winner: winner.name, 
    readable, 
    scores: state.scores,
    playerNames: state.playerNames,
    isFinalRound,
    gameMode: 'classic',
    contextBefore,
    contextAfter
  });
  
  // Don't auto-advance anymore - host will click continue
}

function resolveBattleRound(roomId) {
  const room = rooms[roomId];
  const state = room.state;
  const snippet = state.currentSnippet;
  const actualTs = new Date(snippet.messages[0].timestamp);
  const actualChannel = snippet.actualChannel;
  const settings = state.battleSettings;

  // Calculate accuracy points using trapezoidal distribution
  const results = [];
  for (const [socketId, { guess, channel, name }] of Object.entries(state.awaitingGuesses)) {
    let guessedDate = new Date(guess);
    if (isNaN(guessedDate)) {
      const parsed = Date.parse(guess);
      guessedDate = isNaN(parsed) ? null : new Date(parsed);
    }
    
    const diffMs = guessedDate ? Math.abs(guessedDate - actualTs) : Number.POSITIVE_INFINITY;
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    
    // Calculate accuracy using linear decrease from trapezPeak to 0
    // At distance 0: accuracy = trapezPeak (maximum)
    // At distance >= trapezoidalZeroDistance: accuracy = 0
    let accuracy = 0;
    if (diffDays <= settings.trapezoidalZeroDistance) {
      accuracy = settings.trapezPeak * (1 - diffDays / settings.trapezoidalZeroDistance);
    }
    // else accuracy stays 0
    
    const correctChannel = channel === actualChannel;
    const isGhost = state.ghosts.has(socketId);
    
    results.push({ 
      socketId, 
      name, 
      guess: guessedDate ? guessedDate.toISOString() : null, 
      diffMs,
      diffDays,
      accuracy,
      guessedChannel: channel,
      correctChannel,
      isGhost
    });
  }

  // Sort by accuracy (highest first), tie-breaker: smaller diffMs
  results.sort((a, b) => {
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    return a.diffMs - b.diffMs;
  });
  
  // Determine winner(s): highest accuracy among non-ghosts
  const nonGhostResults = results.filter(r => !r.isGhost);
  let winners = [];
  if (nonGhostResults.length > 0) {
    const topAccuracy = nonGhostResults[0].accuracy;
    winners = nonGhostResults.filter(r => r.accuracy === topAccuracy);
  } else {
    // All ghosts? fallback to highest accuracy overall
    const topAccuracy = results[0].accuracy;
    winners = results.filter(r => r.accuracy === topAccuracy);
  }

  // Use the strongest multiplier among winners when applying damage to losers
  const winnerMultiplier = winners.length > 0 ? Math.max(...winners.map(w => state.multipliers[w.socketId] || 1.0)) : 1.0;
  const winnerAccuracy = winners.length > 0 ? winners[0].accuracy : 0;

  // Track HP changes for animation
  const hpChanges = {};
  const winnerIds = new Set(winners.map(w => w.socketId));

  // Step 1: Heal players who guessed channel correctly (non-ghosts only)
  for (const r of results) {
    if (r.correctChannel && !r.isGhost) {
      const oldHP = state.healthPoints[r.socketId];
      state.healthPoints[r.socketId] += settings.categoryHeal;
      hpChanges[r.socketId] = {
        old: oldHP,
        new: state.healthPoints[r.socketId],
        change: settings.categoryHeal,
        reason: 'categoryHeal'
      };
    }
  }

  // Step 2: Apply damage to players who are NOT winners and NOT ghosts
  for (const r of results) {
    if (winnerIds.has(r.socketId) || r.isGhost) continue; // winners take no damage

    const hpBeforeDamage = state.healthPoints[r.socketId];

    // damage formula (if winnerAccuracy equals r.accuracy -> 0)
    let damage = winnerMultiplier * (winnerAccuracy - r.accuracy);
    if (damage < 0) damage = 0; // safety

    // Apply minimum damage to losers (every loser) if computed damage is less than minimumDamageLast
    if (damage < settings.minimumDamageLast) {
      damage = settings.minimumDamageLast;
    }

    state.healthPoints[r.socketId] -= damage;

    const finalDamage = hpBeforeDamage - state.healthPoints[r.socketId];

    // Cap HP to 0
    if (state.healthPoints[r.socketId] <= 0) {
      state.healthPoints[r.socketId] = 0;
      state.ghosts.add(r.socketId);
    }

    if (!hpChanges[r.socketId]) {
      // Player only got damage, no heal
      hpChanges[r.socketId] = {
        old: hpBeforeDamage,
        new: state.healthPoints[r.socketId],
        change: -finalDamage,
        reason: 'damage'
      };
    } else {
      // Player got heal, now also got damage - show net change
      hpChanges[r.socketId].new = state.healthPoints[r.socketId];
      hpChanges[r.socketId].change = state.healthPoints[r.socketId] - hpChanges[r.socketId].old;
      hpChanges[r.socketId].reason = 'both'; // Indicate both heal and damage happened
    }
  }

  // Step 3: Increment all winners' multipliers
  for (const w of winners) {
    if (!w.isGhost) {
      state.multipliers[w.socketId] += settings.multiplierIncrement;
    }
  }

  // Check for game end (only one non-ghost remaining)
  const aliveCount = Array.from(room.players).filter(sid => !state.ghosts.has(sid)).length;
  const isFinalRound = aliveCount <= 1;
  
  if (isFinalRound) {
    const survivorId = Array.from(room.players).find(sid => !state.ghosts.has(sid));
    const champName = survivorId ? (state.playerNames[survivorId] || 'Winner') : 'No one';
    
    state.pendingMatchEnd = {
      champion: champName,
      finalScores: state.healthPoints,
      playerNames: state.playerNames,
      gameMode: 'battle'
    };
  }

  // Prepare readable results
  const readable = results.map(r => ({
    name: r.name,
    guess: r.guess,
    diffHours: Number((r.diffMs / (1000 * 60 * 60)).toFixed(2)),
    accuracy: Number(r.accuracy.toFixed(2)),
    guessedChannel: r.guessedChannel,
    correctChannel: r.correctChannel,
    isGhost: r.isGhost
  }));

  // Include context in reveal phase
  const contextBefore = snippet.contextBefore.map(m => ({ author: m.author, content: m.content }));
  const contextAfter = snippet.contextAfter.map(m => ({ author: m.author, content: m.content }));

  io.to(roomId).emit('round-result', {
    gameMode: 'battle',
    actual: actualTs.toISOString(),
    actualChannel,
    winner: winners.map(w => w.name).join(', '),
    readable,
    healthPoints: state.healthPoints,
    multipliers: state.multipliers,
    hpChanges,
    ghosts: Array.from(state.ghosts),
    playerNames: state.playerNames,
    isFinalRound,
    contextBefore,
    contextAfter
  });
  
  // Don't auto-advance anymore - host will click continue
}

const PORT = process.env.PORT || 37979;
server.listen(PORT, () => console.log('Discord Date Detective server listening on port', PORT));
