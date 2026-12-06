(function() {
  // ⚠️ ANG TAMANG PUBLIC KEY MO (HUWAG ANG SECRET KEY) ⚠️
  const SUPABASE_URL = "https://bxmdclidhrjzxdituwvz.supabase.co"; 
  const SUPABASE_KEY = "sb_publishable_cqMbotjSSHQ9KRXQEGB3zQ_LDqVFCGc";
  
  const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  // DOM refs
  const digitsEl = document.getElementById('digits');
  const stateEl = document.getElementById('state');
  const whoEl = document.getElementById('who');
  const resultEl = document.getElementById('result');
  const aiFeedbackEl = document.getElementById('aiFeedback');
  const targetDisplay = document.getElementById('targetDisplay');
  const playerStatsEl = document.getElementById('playerStats');
  const nameLbl = document.getElementById('nameLbl');
  const nameBtn = document.getElementById('nameBtn');
  const nameDlg = document.getElementById('nameDlg');
  const nameIn = document.getElementById('nameIn');
  const nameSave = document.getElementById('nameSave');
  const nameCancel = document.getElementById('nameCancel');
  const connectBtn = document.getElementById('connectArduino');
  const resetBtn = document.getElementById('resetGame');
  const clockEl = document.getElementById('clock');
  const toastEl = document.getElementById('toast');
  const sysTxt = document.getElementById('sysTxt');
  const leaderboardList = document.getElementById('leaderboardList');
  const refreshBoardBtn = document.getElementById('refreshBoard');

  let playerName = '';
  let elapsed = 0.00;
  let isRunning = false;
  let rafId = null;
  let startTime = 0;
  let port = null;
  let isConnected = false;

  // AI System Variables
  let currentTolerance = 0.30;
  let failStreak = 0;
  let playerStats = { attempts: 0, wins: 0, bestTime: null, totalDiff: 0 };

  setInterval(() => {
    clockEl.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, 1000);
  clockEl.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  function formatTime(sec) {
    const whole = Math.floor(sec);
    const ms = Math.floor((sec - whole) * 100);
    return `${whole.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
  }

  function updateDisplay() { digitsEl.textContent = formatTime(elapsed); }

  function tick() {
    if (!isRunning) return;
    elapsed = (performance.now() - startTime) / 1000;
    updateDisplay();
    rafId = requestAnimationFrame(tick);
  }

  // ===== SUPABASE LEADERBOARD FETCH =====
  async function loadLeaderboard() {
    try {
      leaderboardList.innerHTML = '<p class="empty-msg">Loading scores...</p>';
      const { data, error } = await supabaseClient
        .from('scores')
        .select('*')
        .order('difference', { ascending: true })
        .limit(10);

      if (error) throw error;

      if (data.length === 0) {
        leaderboardList.innerHTML = '<p class="empty-msg">No scores yet. Be the first!</p>';
        return;
      }

      leaderboardList.innerHTML = data.map((score, index) => `
        <div class="board-item">
          <div>
            <span style="color:var(--gold); font-weight:bold; margin-right:5px;">#${index + 1}</span>
            <span class="name">${esc(score.player_name)}</span>
          </div>
          <div style="text-align:right;">
            <div class="time">${score.time_taken}s</div>
            <div class="${score.result === 'WIN' ? 'win' : 'fail'}">${score.result} (±${score.difference}s)</div>
          </div>
        </div>
      `).join('');
    } catch (error) {
      console.error("❌ Error loading leaderboard:", error.message);
      leaderboardList.innerHTML = `<p class="empty-msg" style="color:var(--crimson-light)">Failed to load scores.<br><small>${error.message}</small></p>`;
    }
  }

  // ===== SUPABASE SAVE SCORE =====
  async function saveScoreToSupabase(name, finalTime, diff, success) {
    try {
      const { error } = await supabaseClient
        .from('scores')
        .insert([{
          player_name: name,
          time_taken: parseFloat(finalTime.toFixed(2)),
          difference: parseFloat(diff.toFixed(2)),
          result: success ? 'WIN' : 'FAIL'
        }]);

      if (error) throw error;
      console.log("✅ Score saved to Supabase!");
      loadLeaderboard();
    } catch (error) {
      console.error("❌ Supabase save error:", error.message);
      showToast("❌ Failed to save score online.");
    }
  }

  // ===== LOCAL STATS LOGIC =====
  function loadPlayerData(name) {
    const saved = localStorage.getItem('carnival_' + name);
    try { playerStats = saved ? JSON.parse(saved) : { attempts: 0, wins: 0, bestTime: null, totalDiff: 0 }; }
      catch (e) { playerStats = { attempts: 0, wins: 0, bestTime: null, totalDiff: 0 }; }
    updateStatsUI();
  }

  function savePlayerData(name) {
    localStorage.setItem('carnival_' + name, JSON.stringify(playerStats));
    updateStatsUI();
  }

  function updateStatsUI() {
    if (playerStats.attempts === 0) {
      playerStatsEl.innerHTML = statTiles(0, 0, '—', '—');
    } else {
      const avgDiff = (playerStats.totalDiff / playerStats.attempts).toFixed(2);
      playerStatsEl.innerHTML = statTiles(playerStats.attempts, playerStats.wins, playerStats.bestTime === null ? '—' : '±' + Number(playerStats.bestTime).toFixed(2) + 's', '±' + avgDiff + 's');
    }
  }

  // ===== AI TOLERANCE LOGIC =====
  function updateToleranceUI() {
    targetDisplay.innerHTML = `STOP AT 00:10 TO WIN!<br><small style="font-size:0.7em; opacity:0.8;">(Tolerance: ±${currentTolerance.toFixed(2)}s)</small>`;
  }

  function adjustDifficulty(success) {
    if (success) {
      failStreak = 0;
      currentTolerance = Math.max(0.10, currentTolerance - 0.05);
    } else {
      failStreak++;
      if (failStreak >= 2) {
        currentTolerance = Math.min(0.80, currentTolerance + 0.05);
        failStreak = 0;
        showToast('🧠 AI: Tolerance adjusted to help you!');
      }
    }
    updateToleranceUI();
  }

  function generateSmartFeedback(finalTime, diff, isOver) {
    if (diff <= 0.05) return "🎯 SOBRANG GANDA! Perfect timing!";
    let feedback = isOver ? `🐢 Sobrang tagal! Lumagpas ka ng <b>${diff.toFixed(2)}s</b>.` : `🐇 Sobrang bilis! Kulang ka ng <b>${diff.toFixed(2)}s</b>.`;
    if (playerStats.attempts > 2) {
      const avgDiff = playerStats.totalDiff / playerStats.attempts;
      if (diff < avgDiff && !isOver) feedback += " (Pero mas mabilis ka ngayon!)";
    }
    return feedback;
  }

  // ===== TIMER LOGIC =====
  function startTimer() {
    if (isRunning) return;
    if (!playerName) {
      showToast('⚠️ Enter player name first');
      if (!nameDlg.open) nameDlg.showModal();
      return;
    }
    isRunning = true;
    elapsed = 0.00;
    updateDisplay();
    startTime = performance.now();
    stateEl.textContent = '⏱️ CHALLENGE IN PROGRESS';
    resultEl.textContent = '';
    aiFeedbackEl.textContent = '';
    whoEl.textContent = `Player: ${playerName}`;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
    sysTxt.textContent = 'Running';
  }

  function stopTimer() {
    if (!isRunning) return;
    isRunning = false;
    if (rafId) cancelAnimationFrame(rafId);
    const finalTime = elapsed;
    updateDisplay();

    const diff = Math.abs(finalTime - 10.00);
    const isOver = finalTime > 10.00;
    const success = diff <= currentTolerance;

    playerStats.attempts++;
    playerStats.totalDiff += diff;
    if (success) playerStats.wins++;
    if (playerStats.bestTime === null || diff < playerStats.bestTime) playerStats.bestTime = diff;
    savePlayerData(playerName);

    resultEl.textContent = success ? '✅ SUCCESS! PERFECT!' : '❌ TRY AGAIN';
    stateEl.textContent = success ? '🎉 WINNER!' : '⏹️ STOPPED';
    aiFeedbackEl.innerHTML = generateSmartFeedback(finalTime, diff, isOver);
    adjustDifficulty(success);

    sysTxt.textContent = 'Ready';
    whoEl.textContent = `Player: ${playerName} (last: ${formatTime(finalTime)})`;

    saveScoreToSupabase(playerName, finalTime, diff, success);
  }

  function resetGame() {
    isRunning = false;
    if (rafId) cancelAnimationFrame(rafId);
    elapsed = 0.00;
    updateDisplay();
    stateEl.textContent = 'PRESS BUTTON TO START';
    resultEl.textContent = '';
    aiFeedbackEl.textContent = '';
    whoEl.textContent = playerName ? `Player: ${playerName}` : 'Player: —';
    sysTxt.textContent = 'Ready';
    showToast('🔄 Game reset');
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3000);
  }

  // ===== PLAYER NAME LOGIC (INAYOS) =====
  nameBtn.onclick = () => { 
    nameIn.value = playerName; 
    nameDlg.showModal(); 
  };

  nameCancel.onclick = (e) => { 
    e.preventDefault(); 
    nameDlg.close(); 
  };

  function savePlayerName() {
    const enteredName = nameIn.value.trim();
    if (enteredName) {
      playerName = enteredName;
      nameLbl.textContent = playerName;
      whoEl.textContent = `Player: ${playerName}`;
      loadPlayerData(playerName);
      showToast(`👤 Welcome ${playerName}!`);
      nameDlg.close();
    } else {
      showToast('⚠️ Name cannot be empty!');
    }
  }

  nameSave.onclick = (e) => {
    e.preventDefault();
    savePlayerName();
  };

  // Kapag pinindot ang Enter key sa keyboard
  nameIn.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      savePlayerName();
    }
  });

  refreshBoardBtn.onclick = loadLeaderboard;

  // ===== WEB SERIAL API (ARDUINO) =====
  async function connectArduino() {
    if (!("serial" in navigator)) {
      showToast("❌ Browser not supported. Use Chrome or Edge.");
      return;
    }
    try {
      port = await navigator.serial.requestPort();
      await port.open({ baudRate: 9600 });
      isConnected = true;
      updateLink();
      connectBtn.innerHTML = '<i data-lucide="usb"></i> ARDUINO CONNECTED';
      document.getElementById('connectionHint').textContent = 'Arduino connected! Press the physical button.';
      showToast("✅ Arduino connected!");
      lucide.createIcons();
      readSerialData();
    } catch (err) {
      console.error(err);
      showToast("❌ Connection failed: " + err.message);
    }
  }

  async function readSerialData() {
    const textDecoder = new TextDecoderStream();
    port.readable.pipeTo(textDecoder.writable);
    const reader = textDecoder.readable.getReader();
    let buffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let lines = buffer.split(/\r?\n/);
        buffer = lines.pop(); 
        for (const line of lines) {
          const cmd = line.trim();
          try {
              if (cmd === "START" && !isRunning) startTimer();
              else if (cmd === "STOP" && isRunning) stopTimer();
            } catch (cmdErr) { console.error("Command error:", cmdErr); }
        }
      }
    } catch (error) {
      console.error('Serial read error:', error);
    } finally {
        reader.releaseLock();
        try { await port.close(); } catch (e) { /* already closed */ }
        isConnected = false;
        updateLink();
        connectBtn.innerHTML = '<i data-lucide="usb"></i><span>CONNECT ARDUINO</span>';
        document.getElementById('connectionHint').textContent = 'Arduino disconnected. Press CONNECT ARDUINO.';
        lucide.createIcons();
      }
  }

  connectBtn.onclick = () => { if (!isConnected) connectArduino(); };
  resetBtn.onclick = resetGame;

  // ===== HELPERS FOR THE HALLOWEEN UI =====
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function statTiles(a, w, b, m) {
    return [['Games', a], ['Wins', w], ['Best', b], ['Avg miss', m]].map(([l, v]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
  }
  function updateLink() { // Arduino status: red offline / green connected / orange running
    const chip = document.getElementById('linkChip'); if (!chip) return;
    const s = !isConnected ? 'off' : (isRunning ? 'run' : 'on');
    chip.dataset.s = s;
    document.getElementById('linkTxt').textContent = { off: 'ARDUINO OFFLINE', on: 'ARDUINO CONNECTED', run: 'GAME RUNNING' }[s];
    connectBtn.classList.toggle('linked', isConnected);
  }

  // ===== HALLOWEEN VISUAL LAYER (fullscreen, sound, effects, leaderboard ranks) =====
  {
  const $ = id => document.getElementById(id);
  const machine = $('timer'), stateEl = $('state'), resultEl = $('result'), fb = $('aiFeedback');
  const board = $('leaderboardList'), fsBtn = $('fsBtn'), muteBtn = $('muteBtn');
  const ticketBody = document.querySelector('.ticket-body');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
  const icons = () => window.lucide && lucide.createIcons();

  /* ---- floating embers (CSS-animated, created once) ---- */
  if (!reduce) {
    const sky = $('sky'), cols = ['#FFD76A', '#D9A441', '#FFF0D0', '#B5121B'];
    for (let i = 0; i < 22; i++) {
      const s = document.createElement('i');
      s.className = 'spark';
      s.style.cssText = `--x:${Math.random() * 100}%;--s:${2 + Math.random() * 4}px;--c:${cols[i % 3]};--d:${9 + Math.random() * 10}s;--delay:${-Math.random() * 18}s;--dx:${(Math.random() - .5) * 120}px`;
      sky.appendChild(s);
    }
  }

  /* ---- sound with mute (WebAudio, no files) ---- */
  let muted = localStorage.getItem('halloween_muted') === '1', ac;
  function tone(f, d, type = 'square', delay = 0, vol = .05) {
    if (muted) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + delay;
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d);
    } catch (e) { /* audio unavailable: stay silent */ }
  }
  function syncMute() {
    muteBtn.innerHTML = `<i data-lucide="${muted ? 'volume-x' : 'volume-2'}"></i>`;
    muteBtn.setAttribute('aria-pressed', muted); icons();
  }
  muteBtn.addEventListener('click', () => { muted = !muted; localStorage.setItem('halloween_muted', muted ? '1' : '0'); syncMute(); tone(660, .1); });
  syncMute();

  /* ---- confetti (appended inside the fullscreen element when needed) ---- */
  function confetti(count = 70, origin = document.querySelector('.bezel')) {
    if (reduce || !origin.offsetWidth) return;
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    const r = origin.getBoundingClientRect(), cols = ['#FFD76A', '#D9A441', '#B5121B', '#FFF0D0', '#850B12'];
    for (let i = 0; i < count; i++) {
      const p = document.createElement('i');
      p.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${cols[i % 5]}`;
      layer.appendChild(p);
      const a = Math.random() * Math.PI * 2, v = 160 + Math.random() * 380, dx = Math.cos(a) * v, dy = Math.sin(a) * v - 140;
      p.animate([
        { transform: 'translate(0,0) rotate(0)', opacity: 1 },
        { transform: `translate(${dx}px,${dy}px) rotate(${Math.random() * 540}deg)`, opacity: 1, offset: .55 },
        { transform: `translate(${dx * 1.15}px,${dy + 420}px) rotate(${Math.random() * 900}deg)`, opacity: 0 }
      ], { duration: 1500 + Math.random() * 700, easing: EASE, fill: 'forwards' });
    }
    (document.fullscreenElement || document.body).appendChild(layer);
    setTimeout(() => layer.remove(), 2400);
  }

  /* ---- timer state reactions ---- */
  new MutationObserver(() => {
    const t = stateEl.textContent;
    machine.classList.toggle('is-running', t.includes('PROGRESS'));
    machine.classList.remove('is-win', 'is-fail');
    updateLink();
    if (t.includes('PROGRESS')) tone(660, .12);
    else if (t.includes('WINNER')) { machine.classList.add('is-win'); confetti(); [523, 659, 784, 1047].forEach((f, i) => tone(f, .2, 'triangle', i * .1, .07)); }
    else if (t.includes('STOPPED')) { machine.classList.add('is-fail'); tone(150, .35, 'sawtooth', 0, .06); }
  }).observe(stateEl, { childList: true, characterData: true, subtree: true });

  new MutationObserver(() => {
    if (!fb.textContent.trim() || reduce) return;
    ticketBody.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], { duration: 450, easing: EASE });
  }).observe(fb, { childList: true, characterData: true, subtree: true });

  new MutationObserver(() => {
    resultEl.classList.remove('pop'); void resultEl.offsetWidth;
    if (resultEl.textContent) resultEl.classList.add('pop');
  }).observe(resultEl, { childList: true, characterData: true, subtree: true });

  /* ---- FULLSCREEN (native API, CSS fallback for browsers without it) ---- */
  const isFS = () => document.fullscreenElement === machine || machine.classList.contains('pseudo-fs');
  function syncFS() {
    const on = isFS();
    machine.classList.toggle('is-fs', on);
    document.body.classList.toggle('no-scroll', machine.classList.contains('pseudo-fs'));
    fsBtn.innerHTML = `<i data-lucide="${on ? 'minimize' : 'maximize'}"></i><span>${on ? 'EXIT' : 'FULLSCREEN'}</span>`;
    icons();
  }
  async function toggleFS() {
    if (isFS()) {
      machine.classList.remove('pseudo-fs');
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    } else if (machine.requestFullscreen) {
      try { await machine.requestFullscreen(); } catch (e) { machine.classList.add('pseudo-fs'); }
    } else machine.classList.add('pseudo-fs');
    syncFS();
  }
  fsBtn.addEventListener('click', toggleFS);
  document.addEventListener('fullscreenchange', syncFS);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && machine.classList.contains('pseudo-fs')) { machine.classList.remove('pseudo-fs'); syncFS(); } });

  /* ---- LEADERBOARD: medals, crown, FLIP re-ranking, top-3 entry burst ---- */
  let prevPos = new Map(), prevTop3 = null, prevKeys = null;
  const refreshBtn = $('refreshBoard');
  new MutationObserver(() => {
    refreshBtn.classList.toggle('spin', board.textContent.includes('Loading'));
    const items = [...board.querySelectorAll('.board-item')];
    if (!items.length) return;
    const keyOf = el => `${el.querySelector('.name')?.textContent}|${el.querySelector('.time')?.textContent}`;
    const top3 = items.slice(0, 3).map(keyOf);
    const newcomers = prevTop3 ? top3.filter(k => !prevTop3.includes(k)) : [];
    const next = new Map();

    items.forEach((el, i) => {
      const key = keyOf(el), rect = el.getBoundingClientRect();
      next.set(key, rect.top);
      if (i < 3) {
        el.classList.add('r' + (i + 1));
        el.querySelector('div').insertAdjacentHTML('afterbegin', `<i class="rk" data-lucide="${i === 0 ? 'crown' : 'medal'}"></i>`);
      }
      if (!reduce && prevPos.has(key) && prevPos.get(key) !== rect.top) {
        
        el.animate([{ transform: `translateY(${prevPos.get(key) - rect.top}px)` }, { transform: 'none' }], { duration: 400, easing: EASE });
      }
      if (prevKeys && !prevKeys.has(key) && !newcomers.includes(key)) el.classList.add('fresh');
      if (el.querySelector('.win')) el.classList.add('wr');
      if (newcomers.includes(key)) { el.classList.add('entered'); if (i === 0) confetti(50, el); }
    });
    if (newcomers.length) { tone(784, .15, 'triangle', 0, .06); tone(1047, .25, 'triangle', .12, .06); }
    prevPos = next; prevTop3 = top3; prevKeys = new Set(next.keys());
    icons();
  }).observe(board, { childList: true });

  syncFS();
  document.addEventListener('click', e => { if (e.target.closest('.btn')) tone(440, .04, 'square', 0, .03); });
  const pName = $('pName'), nameLblEl = $('nameLbl');
  new MutationObserver(() => { const t = nameLblEl.textContent.trim(); pName.textContent = t.startsWith('ENTER') ? 'Guest' : t; })
    .observe(nameLblEl, { childList: true, characterData: true, subtree: true });
  updateLink();
  }

  // Initialize
  updateDisplay();
  updateToleranceUI();
  loadLeaderboard();
  lucide.createIcons();
})();