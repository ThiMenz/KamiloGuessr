// public/client.js
// Client-side logic for KamiloGuessr
// Note: this file is based on your uploaded client.js (used as base). :contentReference[oaicite:1]{index=1}

const socket = io();

// DOM Elements
const createRoomBtn = document.getElementById('createRoomBtn');
const joinBtn = document.getElementById('joinBtn');
const joinRoomInput = document.getElementById('joinRoomInput');
const yourNameInput = document.getElementById('yourName');

const roomArea = document.getElementById('roomArea');
const roomIdSpan = document.getElementById('roomId');
const playerCountSpan = document.getElementById('playerCount');

const hostArea = document.getElementById('hostArea');
const lobbyArea = document.getElementById('lobbyArea');
const fileInput = document.getElementById('fileInput');
const fileName = document.getElementById('fileName');
const uploadBtn = document.getElementById('uploadBtn');
const uploadStatus = document.getElementById('uploadStatus');
const snippetLen = document.getElementById('snippetLen');
const firstTo = document.getElementById('firstTo');
const applySettings = document.getElementById('applySettings');
const startGameBtn = document.getElementById('startGame');

const gameArea = document.getElementById('gameArea');
const snippetText = document.getElementById('snippetText');
const roundNum = document.getElementById('roundNum');
const firstToDisplay = document.getElementById('firstToDisplay');
const scoreDisplay = document.getElementById('scoreDisplay');

const yearInput = document.getElementById('yearInput');
const monthInput = document.getElementById('monthInput');
const dayInput = document.getElementById('dayInput');
const hourInput = document.getElementById('hourInput');
const minuteInput = document.getElementById('minuteInput');
const submitGuess = document.getElementById('submitGuess');
const guessCard = document.getElementById('guessCard');
const statusDiv = document.getElementById('status');

const resultsArea = document.getElementById('resultsArea');
const resultsDiv = document.getElementById('results');
const continueBtn = document.getElementById('continueBtn');
const endArea = document.getElementById('endArea');
const victoryContent = document.getElementById('victoryContent');
const newGameBtn = document.getElementById('newGameBtn');

// Battle mode elements
const gameMode = document.getElementById('gameMode');
const battleSettings = document.getElementById('battleSettings');
const firstToSetting = document.getElementById('firstToSetting');
const channelSelector = document.getElementById('channelSelector');
const channelInput = document.getElementById('channelInput');
const healthBars = document.getElementById('healthBars');
const healthBarsContainer = document.getElementById('healthBarsContainer');

let currentRoom = null;
let uploaded = false;
let isHost = false;
let lastGuess = { year: '', month: '', day: '', hour: '0', minute: '0' };
let currentGameMode = 'classic';
let availableChannels = [];
let contextBefore = [];
let contextAfter = [];
let contextOffset = 0; // How many context messages are currently shown
let currentSnippet = []; // messages currently shown as snippet
let battleInitialHP = 1000; // default fallback; will be overwritten by server

// Cookie utilities
function setCookie(name, value, days = 365) {
  const expires = new Date();
  expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
  document.cookie = `${name}=${value};expires=${expires.toUTCString()};path=/`;
}

function getCookie(name) {
  const nameEQ = name + "=";
  const ca = document.cookie.split(';');
  for (let i = 0; i < ca.length; i++) {
    let c = ca[i];
    while (c.charAt(0) === ' ') c = c.substring(1, c.length);
    if (c.indexOf(nameEQ) === 0) return c.substring(nameEQ.length, c.length);
  }
  return null;
}

// format helpers
function formatTimeDifference(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const totalMinutes = Math.floor(totalSeconds / 60);
  const totalHours = Math.floor(totalMinutes / 60);
  const totalDays = Math.floor(totalHours / 24);
  const totalMonths = Math.floor(totalDays / 30.44); // Average month length
  const totalYears = Math.floor(totalDays / 365.25);

  const years = totalYears;
  const months = totalMonths - (years * 12);
  const days = totalDays - (totalMonths * 30.44);
  const hours = totalHours - (totalDays * 24);
  
  const parts = [];
  if (years > 0) parts.push(`${years} yr${years !== 1 ? 's' : ''}`);
  if (months > 0) parts.push(`${months} month${months !== 1 ? 's' : ''}`);
  if (days > 0) parts.push(`${Math.floor(days)} day${Math.floor(days) !== 1 ? 's' : ''}`);
  if (hours > 0 || parts.length === 0) parts.push(`${hours} hour${hours !== 1 ? 's' : ''}`);
  
  if (parts.length === 0) return 'less than 1 hour';
  return parts.join(', ');
}

function formatDate(dateString) {
  const date = new Date(dateString);
  if (isNaN(date)) return 'Invalid date';
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

// UI: toggle battle settings
gameMode.addEventListener('change', () => {
  const isBattle = gameMode.value === 'battle';
  battleSettings.classList.toggle('hidden', !isBattle);
  firstToSetting.classList.toggle('hidden', isBattle);
});

// Load saved name from cookie
const savedName = getCookie('playerName');
if (savedName) {
  yourNameInput.value = savedName;
}

// Create room
createRoomBtn.onclick = async () => {
  const res = await fetch('/create-room', { method: 'POST' });
  const j = await res.json();
  if (j.roomId) {
    joinRoomInput.value = j.roomId;
    initJoin(j.roomId, true);
  }
};

// Join room
joinBtn.onclick = async () => {
  const id = joinRoomInput.value.trim();
  if (!id) {
    alert('Please enter a room code');
    return;
  }
  initJoin(id, false);
};

function initJoin(id, asHost) {
  currentRoom = id;
  isHost = asHost;
  roomArea.classList.remove('hidden');
  roomIdSpan.textContent = id;
  document.getElementById('controls').classList.add('hidden');

  const playerName = yourNameInput.value || 'Player';
  
  // Save name to cookie
  if (yourNameInput.value) {
    setCookie('playerName', yourNameInput.value);
  }

  socket.emit('join-room', { roomId: id, name: playerName }, (resp) => {
    if (resp && resp.error) {
      alert(resp.error);
      return;
    }
	
	// --- NEW: read settings from server and use battle HP if present ---
  if (resp.settings && resp.settings.gameMode === 'battle' && resp.settings.battleMode && typeof resp.settings.battleMode.hp !== 'undefined') {
    battleInitialHP = Number(resp.settings.battleMode.hp);
  }
  // --- end new ---
    
    // Server tells us if we're the host
    isHost = resp.isHost;
    availableChannels = resp.channels || [];
    
    if (isHost) {
      hostArea.classList.remove('hidden');
      lobbyArea.classList.add('hidden');
    } else {
      hostArea.classList.add('hidden');
      lobbyArea.classList.remove('hidden');
    }
    
    playerCountSpan.textContent = resp ? (resp.uploaded ? '1+' : '1') : '1';
  });
}

// File input display
fileInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    if (e.target.files.length === 1) {
      fileName.textContent = e.target.files[0].name;
    } else {
      fileName.textContent = `${e.target.files.length} files selected`;
    }
  }
});

// Upload file(s)
uploadBtn.onclick = async () => {
  if (!currentRoom) {
    alert('Join a room first');
    return;
  }
  const files = fileInput.files;
  if (files.length === 0) {
    alert('Please choose a file');
    return;
  }
  
  const appendMode = document.getElementById('appendMode').checked;
  const messageCountEl = document.getElementById('messageCount');
  const totalMessagesEl = document.getElementById('totalMessages');
  
  uploadStatus.textContent = `Uploading ${files.length} file${files.length !== 1 ? 's' : ''}...`;
  uploadStatus.className = 'status-message info';
  
  let totalMessages = 0;
  let filesProcessed = 0;
  let latestChannels = [];
  
  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const fd = new FormData();
      fd.append('file', file);
      
      // Use append mode for all files after the first one, or if the checkbox is checked
      const shouldAppend = appendMode || i > 0;
      const url = `/upload/${currentRoom}${shouldAppend ? '?append=true' : ''}`;
      
      uploadStatus.textContent = `Uploading file ${i + 1}/${files.length}...`;
      
      const res = await fetch(url, { method: 'POST', body: fd });
      const j = await res.json();
      
      if (!j.ok) {
        uploadStatus.textContent = `✗ Error uploading ${file.name}: ${j.error || 'unknown'}`;
        uploadStatus.className = 'status-message error';
        return;
      }
      
      totalMessages = j.count; // Server returns total count
      if (j.channels) {
        latestChannels = j.channels;
      }
      filesProcessed++;
    }
    
    // Show success message
    uploadStatus.textContent = `✓ Successfully uploaded ${filesProcessed} file${filesProcessed !== 1 ? 's' : ''}`;
    uploadStatus.className = 'status-message success';
    
    // Show message count
    totalMessagesEl.textContent = totalMessages.toLocaleString();
    messageCountEl.classList.remove('hidden');
    
    uploaded = true;
    startGameBtn.disabled = false;
    
    // Update available channels if server returned them
    if (latestChannels.length > 0) {
      availableChannels = latestChannels;
    }
    
    // Clear file input and reset checkbox
    fileInput.value = '';
    fileName.textContent = 'Choose Discord export JSON file(s)';
    document.getElementById('appendMode').checked = false;
    
  } catch (err) {
    console.error(err);
    uploadStatus.textContent = `✗ Upload failed`;
    uploadStatus.className = 'status-message error';
  }
};

// Apply settings
applySettings.onclick = async () => {
  if (!currentRoom) return;
  
  const isBattle = gameMode.value === 'battle';
  
  const body = { 
    snippetLength: Number(snippetLen.value), 
    firstTo: Number(firstTo.value),
    gameMode: gameMode.value
  };
  
  if (isBattle) {
    body.battleMode = {
      hp: Number(document.getElementById('battleHP').value),
      categoryHeal: Number(document.getElementById('categoryHeal').value),
      trapezoidalZeroDistance: Number(document.getElementById('trapZero').value),
      minimumDamageLast: Number(document.getElementById('minDamageLast').value),
      trapezPeak: Number(document.getElementById('trapPeak').value),
      multiplierIncrement: Number(document.getElementById('multIncrement').value)
    };
  }
  
  const res = await fetch(`/settings/${currentRoom}`, { 
    method: 'POST', 
    headers: { 'content-type': 'application/json' }, 
    body: JSON.stringify(body) 
  });
  
  const j = await res.json();
  if (j.ok) {
    const msg = document.createElement('div');
    msg.textContent = '✓ Settings applied';
    msg.className = 'status-message success';
    applySettings.parentElement.appendChild(msg);
	// --- NEW: update local battleInitialHP from returned settings ---
	  if (j.settings && j.settings.battleMode && typeof j.settings.battleMode.hp !== 'undefined') {
		battleInitialHP = Number(j.settings.battleMode.hp);
	  }
    setTimeout(() => msg.remove(), 2000);
  }
};

// Start game
startGameBtn.onclick = () => {
  if (!currentRoom) return;
  socket.emit('start-game', { roomId: currentRoom });
};

// Socket listeners
socket.on('player-list', ({ count }) => { 
  playerCountSpan.textContent = count; 
});

socket.on('settings-updated', (settings) => {
  if (settings && settings.gameMode === 'battle' && settings.battleMode && typeof settings.battleMode.hp !== 'undefined') {
    battleInitialHP = Number(settings.battleMode.hp);
  }
});

socket.on('game-started', ({ gameMode: mode, firstTo, battleSettings: battleCfg, channels }) => {
  currentGameMode = mode || 'classic';
  if (typeof initialHP !== 'undefined') battleInitialHP = initialHP;
  availableChannels = channels || availableChannels;
  
  gameArea.classList.remove('hidden');
  hostArea.classList.add('hidden');
  lobbyArea.classList.add('hidden');
  resultsArea.classList.add('hidden');
  resultsDiv.innerHTML = '';
  endArea.classList.add('hidden');
  
  // Update UI based on game mode
  if (currentGameMode === 'battle') {
    healthBars.classList.remove('hidden');
    scoreDisplay.parentElement.style.display = 'none';
    document.getElementById('gameModeTxt').textContent = '⚔️ Battle Mode - Last one standing wins!';
  } else {
    healthBars.classList.add('hidden');
    scoreDisplay.parentElement.style.display = 'flex';
    firstToDisplay.textContent = firstTo;
    document.getElementById('gameModeTxt').textContent = `First to ${firstTo} points wins!`;
  }
  
  // Populate channel selector if battle mode
  if (currentGameMode === 'battle') {
    channelInput.innerHTML = '<option value="">Select channel...</option>';
    availableChannels.forEach(ch => {
      const option = document.createElement('option');
      option.value = ch;
      option.textContent = ch;
      channelInput.appendChild(option);
    });
  }
});

// NEW-ROUND: server intentionally sends NO context during guessing phase
socket.on('new-round', ({ round, snippet, gameMode: mode, healthPoints, multipliers, ghosts, playerNames }) => {
  roundNum.textContent = round;
  if (typeof initialHP !== 'undefined') battleInitialHP = initialHP;

  
  // Clear context — will only be filled on reveal (round-result)
  contextBefore = [];
  contextAfter = [];
  contextOffset = 0;
  currentSnippet = (snippet || []).map(m => ({ author: m.author, content: m.content }));
  
  // Re-enable continue button for next round
  continueBtn.disabled = false;
  
  // Show/hide channel selector based on game mode
  if (mode === 'battle') {
    channelSelector.classList.remove('hidden');
    // Update health bars if present
    updateHealthBars(healthPoints, multipliers, ghosts, playerNames);
  } else {
    channelSelector.classList.add('hidden');
  }
  
  // Restore previous guess values (or defaults)
  yearInput.value = lastGuess.year || new Date().getFullYear();
  monthInput.value = lastGuess.month || '';
  dayInput.value = lastGuess.day || '';
  hourInput.value = lastGuess.hour || '0';
  minuteInput.value = lastGuess.minute || '0';
  
  statusDiv.textContent = '';
  statusDiv.className = 'status-message';
  
  // Hide results, show guess card
  resultsArea.classList.add('hidden');
  guessCard.classList.remove('hidden');
  
  // Render snippet WITHOUT context — context reveal locked
  renderSnippet(currentSnippet);
  continueBtn.classList.add('hidden');

  // Disable context scroll buttons during guessing
  const scrollUpBtn = document.getElementById('scrollUpBtn');
  const scrollDownBtn = document.getElementById('scrollDownBtn');
  scrollUpBtn.disabled = true;
  scrollDownBtn.disabled = true;
  scrollUpBtn.textContent = '⬆️ Reveal after round';
  scrollDownBtn.textContent = '⬇️ Reveal after round';
});

// ROUND-RESULT: server includes contextBefore/contextAfter for reveal
socket.on('round-result', (data) => {
  const { gameMode: mode, actual, actualChannel, winner, readable, isFinalRound, contextBefore: ctxBefore, contextAfter: ctxAfter } = data;
  
  // Fill context arrays from server (reveal)
  contextBefore = ctxBefore || [];
  contextAfter = ctxAfter || [];
  contextOffset = 0;

  submitGuess.disabled = false;
  guessCard.classList.add('hidden');
  resultsArea.classList.remove('hidden');

	if (typeof initialHP !== 'undefined') battleInitialHP = initialHP;

  if (mode === 'battle') {
    const { healthPoints, multipliers, hpChanges, ghosts, playerNames } = data;
    updateHealthBarsWithChanges(healthPoints, multipliers, ghosts, playerNames, hpChanges);

    // Build readable result UI (sorted by accuracy desc)
    const sortedReadable = Array.isArray(readable) ? [...readable].sort((a, b) => (b.accuracy || 0) - (a.accuracy || 0)) : [];
    const resultHTML = [];

    resultHTML.push(`
      <div class="result-header">
        <h3>⚔️ Battle Results</h3>
        <div class="actual-date">
          <strong>Actual Date:</strong><br>
          ${formatDate(actual)}
        </div>
        <div class="actual-date" style="margin-top: 1rem;">
          <strong>Actual Channel:</strong><br>
          #${actualChannel}
        </div>
      </div>
    `);

    resultHTML.push('<div class="guesses-list">');

    sortedReadable.forEach((r, idx) => {
      const isWinner = (winner && typeof winner === 'string' && winner.split(', ').includes(r.name));
      const diffMs = (r.diffHours || 0) * 60 * 60 * 1000;
      const formattedDiff = formatTimeDifference(diffMs);
      const channelIcon = r.correctChannel ? '✅' : '❌';

      resultHTML.push(`
        <div class="guess-item ${isWinner ? 'winner' : ''} ${r.isGhost ? 'ghost' : ''}" style="animation-delay: ${idx * 0.3}s">
          <div class="guess-header">
            <span class="guess-name">${r.name}${r.isGhost ? ' 👻' : ''}</span>
            <span class="guess-diff">${channelIcon} #${r.guessedChannel}</span>
          </div>
          <div class="guess-date">${r.guess ? formatDate(r.guess) : 'Invalid guess'}</div>
          <div class="guess-diff ${diffMs === 0 ? 'perfect' : ''}">
            ${diffMs === 0 ? '🎯 Perfect!' : `Off by ${formattedDiff}`}
          </div>
          <div style="margin-top: 0.5rem; color: var(--text-secondary);">
            Accuracy: ${r.accuracy}
          </div>
        </div>
      `);
    });

    resultHTML.push('</div>');
    resultsDiv.innerHTML = resultHTML.join('');
  } else {
    // Classic
    const { scores, playerNames } = data;
    updateScoreDisplay(scores, playerNames);

    const sortedReadable = Array.isArray(readable) ? [...readable].sort((a, b) => (a.diffHours || 999999) - (b.diffHours || 999999)) : [];
    const resultHTML = [];

    resultHTML.push(`
      <div class="result-header">
        <h3>🎯 Round Results</h3>
        <div class="actual-date">
          <strong>Actual Date:</strong><br>
          ${formatDate(actual)}
        </div>
      </div>
    `);

    resultHTML.push('<div class="guesses-list">');

    sortedReadable.forEach((r, idx) => {
      const isWinner = r.name === winner;
      const diffMs = (r.diffHours || 0) * 60 * 60 * 1000;
      const formattedDiff = formatTimeDifference(diffMs);

      resultHTML.push(`
        <div class="guess-item ${isWinner ? 'winner' : ''}" style="animation-delay: ${idx * 0.3}s">
          <div class="guess-header">
            <span class="guess-name">${r.name}</span>
          </div>
          <div class="guess-date">${r.guess ? formatDate(r.guess) : 'Invalid guess'}</div>
          <div class="guess-diff ${diffMs === 0 ? 'perfect' : ''}">
            ${diffMs === 0 ? '🎯 Perfect!' : `Off by ${formattedDiff}`}
          </div>
        </div>
      `);
    });

    resultHTML.push('</div>');
    resultsDiv.innerHTML = resultHTML.join('');
  }

  // Reveal context now that results are shown
  renderSnippetWithContext();

  // Enable scroll/reveal buttons in reveal phase
  const scrollUpBtn = document.getElementById('scrollUpBtn');
  const scrollDownBtn = document.getElementById('scrollDownBtn');

  scrollUpBtn.disabled = contextBefore.length === 0;
  scrollDownBtn.disabled = contextAfter.length === 0;

  if (contextBefore.length > 0) {
    scrollUpBtn.textContent = `⬆️ Show ${Math.min(10, contextBefore.length)} Earlier Messages`;
  } else {
    scrollUpBtn.textContent = '⬆️ No Earlier Messages';
  }

  if (contextAfter.length > 0) {
    scrollDownBtn.textContent = `⬇️ Show ${Math.min(10, contextAfter.length)} Later Messages`;
  } else {
    scrollDownBtn.textContent = '⬇️ No Later Messages';
  }

  // Host controls (continue)
  if (isHost) {
    continueBtn.classList.remove('hidden');
    continueBtn.disabled = false;
    continueBtn.textContent = isFinalRound ? 'Show Final Results' : 'Continue to Next Round';
  }
});

// waiting for others
socket.on('waiting-for-others', ({ received }) => {
  statusDiv.textContent = `Waiting for others... (${received} guess${received !== 1 ? 'es' : ''} received)`;
  statusDiv.className = 'status-message info';
});

// match end (server sent final match-end)
socket.on('match-end', ({ champion, finalScores, playerNames, gameMode: mode }) => {
  gameArea.classList.add('hidden');
  endArea.classList.remove('hidden');

  const victoryHTML = [];
  victoryHTML.push('<div class="victory-animation">🏆</div>');
  victoryHTML.push('<div class="victory-title">Game Over!</div>');
  victoryHTML.push(`<div class="champion-name">${champion} wins!</div>`);
  victoryHTML.push('<div class="final-scores">');

  if (mode === 'battle') {
    victoryHTML.push('<h4>Final HP</h4>');
    const scoreEntries = Object.entries(finalScores)
      .map(([socketId, hp]) => ({
        name: playerNames && playerNames[socketId] ? playerNames[socketId] : 'Player',
        score: hp
      }))
      .sort((a, b) => b.score - a.score);

    scoreEntries.forEach(item => {
      victoryHTML.push(`
        <div class="final-score-item">
          <span>${item.name}</span>
          <span><strong>${Number(item.score).toFixed(1)}</strong> HP</span>
        </div>
      `);
    });
  } else {
    victoryHTML.push('<h4>Final Scores</h4>');
    const scoreEntries = Object.entries(finalScores)
      .map(([socketId, score]) => ({
        name: playerNames && playerNames[socketId] ? playerNames[socketId] : 'Player',
        score: score
      }))
      .sort((a, b) => b.score - a.score);

    scoreEntries.forEach(item => {
      victoryHTML.push(`
        <div class="final-score-item">
          <span>${item.name}</span>
          <span><strong>${item.score}</strong> win${item.score !== 1 ? 's' : ''}</span>
        </div>
      `);
    });
  }

  victoryHTML.push('</div>');
  victoryContent.innerHTML = victoryHTML.join('');

  if (isHost) {
    newGameBtn.classList.remove('hidden');
  }
});

socket.on('error-message', (m) => {
  alert(m);
});

// Continue button (host only)
continueBtn.onclick = () => {
  if (!currentRoom || !isHost) return;

  if (continueBtn.textContent === 'Show Final Results') {
    socket.emit('show-final-results', { roomId: currentRoom });
  } else {
    socket.emit('continue-round', { roomId: currentRoom });
  }
};

// New game button (host only)
newGameBtn.onclick = () => {
  if (!currentRoom || !isHost) return;
  socket.emit('new-game', { roomId: currentRoom });
  newGameBtn.disabled = true;
};

// Handle new-game-started
socket.on('new-game-started', () => {
  endArea.classList.add('hidden');
  gameArea.classList.add('hidden');
  newGameBtn.classList.add('hidden');
  newGameBtn.disabled = false;

  if (isHost) {
    hostArea.classList.remove('hidden');
    lobbyArea.classList.add('hidden');
  } else {
    hostArea.classList.add('hidden');
    lobbyArea.classList.remove('hidden');
  }
});

// Render snippet WITHOUT context (guessing phase)
function renderSnippet(snippetMessages) {
  currentSnippet = snippetMessages || [];
  snippetText.innerHTML = '';

  currentSnippet.forEach((msg, idx) => {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'discord-message snippet-highlight';
    msgDiv.style.animationDelay = `${idx * 0.03}s`;

    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = (msg.author || 'U').charAt(0).toUpperCase();

    const contentWrapper = document.createElement('div');
    contentWrapper.className = 'message-content-wrapper';

    const header = document.createElement('div');
    header.className = 'message-header';
    const author = document.createElement('span');
    author.className = 'message-author';
    author.textContent = msg.author || 'Unknown';
    header.appendChild(author);

    const content = document.createElement('div');
    content.className = 'message-content';
    content.textContent = msg.content || '(no content)';

    contentWrapper.appendChild(header);
    contentWrapper.appendChild(content);

    msgDiv.appendChild(avatar);
    msgDiv.appendChild(contentWrapper);
    snippetText.appendChild(msgDiv);
  });
}

// Render snippet WITH context (reveal phase)
function renderSnippetWithContext() {
  snippetText.innerHTML = '';

  const showBefore = Math.min(contextOffset, contextBefore.length);
  const showAfter = Math.min(contextOffset, contextAfter.length);

  const beforeMessages = contextBefore.slice(-showBefore);
  const afterMessages = contextAfter.slice(0, showAfter);

  const allMessages = [...beforeMessages, ...currentSnippet, ...afterMessages];
  const snippetStartIdx = beforeMessages.length;
  const snippetEndIdx = snippetStartIdx + currentSnippet.length;

  allMessages.forEach((msg, idx) => {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'discord-message';
    const isSnippetMsg = idx >= snippetStartIdx && idx < snippetEndIdx;
    if (isSnippetMsg) msgDiv.classList.add('snippet-highlight');
    else msgDiv.classList.add('context-message');

    msgDiv.style.animationDelay = `${idx * 0.03}s`;

    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = (msg.author || 'U').charAt(0).toUpperCase();

    const contentWrapper = document.createElement('div');
    contentWrapper.className = 'message-content-wrapper';

    const header = document.createElement('div');
    header.className = 'message-header';
    const author = document.createElement('span');
    author.className = 'message-author';
    author.textContent = msg.author || 'Unknown';
    header.appendChild(author);

    const content = document.createElement('div');
    content.className = 'message-content';
    content.textContent = msg.content || '(no content)';

    contentWrapper.appendChild(header);
    contentWrapper.appendChild(content);

    msgDiv.appendChild(avatar);
    msgDiv.appendChild(contentWrapper);
    snippetText.appendChild(msgDiv);
  });

  // Scroll to snippet if context shown
  if (contextOffset > 0 && snippetText.children.length > 0) {
    const firstSnippetMsg = snippetText.children[snippetStartIdx];
    if (firstSnippetMsg) firstSnippetMsg.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

// Scroll button handlers (reveal phase)
document.getElementById('scrollUpBtn').onclick = () => {
  const amount = Math.min(10, contextBefore.length - contextOffset);
  if (amount > 0) {
    contextOffset += amount;
    renderSnippetWithContext();
  }
};

document.getElementById('scrollDownBtn').onclick = () => {
  const amount = Math.min(10, contextAfter.length - contextOffset);
  if (amount > 0) {
    contextOffset += amount;
    renderSnippetWithContext();
  }
};

// Submit guess
submitGuess.onclick = () => {
  const year = yearInput.value;
  const month = monthInput.value;
  const day = dayInput.value;
  const hour = hourInput.value || '0';
  const minute = minuteInput.value || '0';
  
  if (!year || !month || !day) {
    alert('Please enter at least year, month, and day');
    return;
  }
  
  // Check channel in battle mode
  if (currentGameMode === 'battle' && !channelInput.value) {
    alert('Please select a channel');
    return;
  }
  
  // Validate ranges
  const yearNum = parseInt(year, 10);
  const monthNum = parseInt(month, 10);
  const dayNum = parseInt(day, 10);
  const hourNum = parseInt(hour, 10);
  const minuteNum = parseInt(minute, 10);
  
  if (yearNum < 2015 || yearNum > 2026) {
    alert('Year must be between 2015 and 2026');
    return;
  }
  if (monthNum < 1 || monthNum > 12) {
    alert('Month must be between 1 and 12');
    return;
  }
  if (dayNum < 1 || dayNum > 31) {
    alert('Day must be between 1 and 31');
    return;
  }
  if (hourNum < 0 || hourNum > 23) {
    alert('Hour must be between 0 and 23');
    return;
  }
  if (minuteNum < 0 || minuteNum > 59) {
    alert('Minute must be between 0 and 59');
    return;
  }
  
  // Save the guess for next round
  lastGuess = { year, month, day, hour, minute };
  
  // Pad values
  const paddedMonth = String(month).padStart(2, '0');
  const paddedDay = String(day).padStart(2, '0');
  const paddedHour = String(hour).padStart(2, '0');
  const paddedMinute = String(minute).padStart(2, '0');
  
  const guess = `${year}-${paddedMonth}-${paddedDay}T${paddedHour}:${paddedMinute}:00`;
  
  const payload = { roomId: currentRoom, guess };
  if (currentGameMode === 'battle') {
    payload.channel = channelInput.value;
  }
  
  socket.emit('submit-guess', payload);
  statusDiv.textContent = '✓ Guess submitted — waiting for others.';
  statusDiv.className = 'status-message info';
  submitGuess.disabled = true;
};

// Helpers: health bars + score display
function updateHealthBars(healthPoints, multipliers, ghosts, playerNames) {
  healthBarsContainer.innerHTML = '';
  if (!healthPoints) return;

  const ghostSet = new Set(ghosts || []);

  const players = Object.entries(healthPoints).map(([socketId, hp]) => ({
    socketId,
    name: playerNames && playerNames[socketId] ? playerNames[socketId] : 'Player',
    hp,
    multiplier: multipliers && multipliers[socketId] ? multipliers[socketId] : 1.0,
    isGhost: ghostSet.has(socketId)
  })).sort((a, b) => b.hp - a.hp);

  // For visual percent compute relative to initial HP (we don't have initial hp here reliably),
  // we'll use a simple clamp to 100 for display. Server can be extended to send max HP if needed.
  players.forEach(player => {
  const barItem = document.createElement('div');
  barItem.className = `health-bar-item ${player.isGhost ? 'ghost' : ''}`;
  barItem.id = `hp-bar-${player.socketId}`; // <-- important for updates

  // Use global battleInitialHP (guard against zero)
  const denom = (battleInitialHP && battleInitialHP > 0) ? battleInitialHP : 1;
  let hpPercent = (player.hp / denom) * 100;
  if (!isFinite(hpPercent)) hpPercent = 0;
  hpPercent = Math.max(0, Math.min(100, hpPercent));

  // determine visual classes
  let fillClass = '';
  if (hpPercent <= 25) fillClass = 'low';
  else if (hpPercent <= 50) fillClass = 'medium';

  barItem.innerHTML = `
    <div class="health-bar-header">
      <span class="health-bar-name">${player.name}</span>
      <div class="health-bar-stats">
        <span class="health-bar-hp">${Number(player.hp).toFixed(1)} HP</span>
        <span class="health-bar-multiplier">${Number(player.multiplier).toFixed(2)}x</span>
        <span class="health-bar-percent">${Math.round(hpPercent)}%</span>
      </div>
    </div>
    <div class="health-bar-container">
      <div class="health-bar-fill ${fillClass}" style="width: ${hpPercent}%">
        ${hpPercent > 10 ? `${Math.round(hpPercent)}%` : ''}
      </div>
    </div>
  `;

  healthBarsContainer.appendChild(barItem);
});


}

function updateHealthBarsWithChanges(healthPoints, multipliers, ghosts, playerNames, hpChanges) {
  updateHealthBars(healthPoints, multipliers, ghosts, playerNames);

  if (hpChanges) {
  Object.entries(hpChanges).forEach(([socketId, change]) => {
    const barItem = document.getElementById(`hp-bar-${socketId}`);
    if (!barItem) return;

    const fill = barItem.querySelector('.health-bar-fill');
    const hpSpan = barItem.querySelector('.health-bar-hp');
    const percentSpan = barItem.querySelector('.health-bar-percent');

    // compute percent again using battleInitialHP
    const newHP = (barItem && change.new != null) ? change.new : null;
    if (newHP != null) {
      const denom = (battleInitialHP && battleInitialHP > 0) ? battleInitialHP : 1;
      let newPercent = (newHP / denom) * 100;
      newPercent = Math.max(0, Math.min(100, newPercent));
      if (fill) fill.style.width = `${newPercent}%`;
      if (hpSpan) hpSpan.textContent = `${Number(newHP).toFixed(1)} HP`;
      if (percentSpan) percentSpan.textContent = `${Math.round(newPercent)}%`;
    }
      const changeSpan = document.createElement('span');
      changeSpan.className = `hp-change ${change.change > 0 ? 'positive' : change.change < 0 ? 'negative' : 'neutral'}`;

      if (change.reason === 'both') {
        changeSpan.textContent = `${change.change > 0 ? '+' : ''}${change.change.toFixed(1)} ⚔️`;
        changeSpan.title = 'Healed and damaged (net)';
      } else if (change.reason === 'categoryHeal') {
        changeSpan.textContent = `+${change.change.toFixed(1)} 💚`;
        changeSpan.title = 'Healed from correct channel guess';
      } else {
        changeSpan.textContent = change.change.toFixed(1);
      }

      hpSpan.appendChild(changeSpan);

      setTimeout(() => changeSpan.remove(), 2000);
    });
  }
}

function updateScoreDisplay(scores, playerNames) {
  scoreDisplay.innerHTML = '';

  const scoreArray = Object.entries(scores || {}).map(([socketId, score]) => ({
    name: playerNames && playerNames[socketId] ? playerNames[socketId] : 'Player',
    score: score
  })).sort((a, b) => b.score - a.score);

  scoreArray.forEach((item, idx) => {
    const scoreItem = document.createElement('div');
    scoreItem.className = 'score-item';
    scoreItem.style.animationDelay = `${idx * 0.1}s`;
    scoreItem.innerHTML = `
      <div class="name">${item.name}</div>
      <div class="score">${item.score}</div>
    `;
    scoreDisplay.appendChild(scoreItem);
  });
}

// Continue / new game handlers are above

// Default year
yearInput.value = new Date().getFullYear();
