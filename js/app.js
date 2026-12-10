import { db, ref, get, update, onValue, ADMIN_SECRET_PIN } from "./firebase-config.js";
import { fetchJuzData } from "./quran-api.js";
import {
  generatePin,
  createRoomInDB,
  joinRoomInDB,
  publishQuestionToDB,
  pressBuzzer,
  submitPlayerAnswer,
  updateClassScore,
  endGameInDB
} from "./game-logic.js";

const SESSION_KEY = "classmeet_qurani_session";

let state = {
  role: null,
  pin: null,
  className: null,
  mode: "sambung_ayat",
  juz: 30,
  maxRounds: 10,
  currentRound: 0,
  juzAyahs: [],
  uniqueSurahs: [],
  usedAyahNumbers: new Set(),
  currentAyah: null,
  puzzleSelection: [],
  projectorMode: false
};

let lastAudioUrl = "";
let lastRenderedKey = "";
let unsubscribeRoom = null;
let confettiAnimId = null;

const views = {
  login: document.getElementById("view-login"),
  host: document.getElementById("view-host"),
  player: document.getElementById("view-player"),
  winner: document.getElementById("view-winner")
};

function saveSession() {
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      role: state.role,
      pin: state.pin,
      className: state.className
    })
  );
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

function switchView(viewName) {
  Object.values(views).forEach((el) => el.classList.add("hidden"));
  views[viewName].classList.remove("hidden");

  const headerControls = document.getElementById("header-controls");
  const btnProjector = document.getElementById("btn-toggle-projector");

  if (viewName === "login") {
    headerControls.classList.add("hidden");
    btnProjector.classList.add("hidden");
  } else {
    headerControls.classList.remove("hidden");
    document.getElementById("display-pin").textContent = state.pin;
    if (state.role === "host") {
      btnProjector.classList.remove("hidden");
    } else {
      btnProjector.classList.add("hidden");
    }
  }
}

function cleanupListener() {
  if (unsubscribeRoom) {
    unsubscribeRoom();
    unsubscribeRoom = null;
  }
  if (confettiAnimId) {
    cancelAnimationFrame(confettiAnimId);
    confettiAnimId = null;
  }
  document.getElementById("confetti-canvas").classList.add("hidden");
  lastAudioUrl = "";
  lastRenderedKey = "";
}

// ==========================================
// 0. AUTO-RESTORE SESI SAAT BROWSER REFRESH
// ==========================================
window.addEventListener("DOMContentLoaded", async () => {
  const savedRaw = sessionStorage.getItem(SESSION_KEY);
  if (!savedRaw) return;

  try {
    const saved = JSON.parse(savedRaw);
    if (!saved.pin || !saved.role) return;

    const roomSnap = await get(ref(db, `rooms/${saved.pin}`));
    if (!roomSnap.exists()) {
      clearSession();
      return;
    }

    const roomData = roomSnap.val();
    state.role = saved.role;
    state.pin = saved.pin;
    state.className = saved.className || null;

    if (saved.role === "host") {
      state.mode = roomData.mode || "sambung_ayat";
      state.juz = roomData.juz || 30;
      state.maxRounds = roomData.maxRounds || 10;

      document.getElementById("admin-switch-mode").value = state.mode;
      document.getElementById("admin-switch-juz").value = state.juz;
      document.getElementById("admin-switch-rounds").value = state.maxRounds;

      await loadJuzIntoState(state.juz);
      switchView("host");
      listenRoomAsHost();
    } else if (saved.role === "player" && saved.className) {
      await joinRoomInDB(saved.pin, saved.className);
      document.getElementById("player-class-badge").textContent = `Kelas ${saved.className}`;
      switchView("player");
      listenRoomAsPlayer();
    }
  } catch (err) {
    console.error("Session restore error:", err);
    clearSession();
  }
});

// ==========================================
// 1. SISTEM LOGIN TAB & SESI
// ==========================================
const tabPlayer = document.getElementById("tab-player");
const tabAdmin = document.getElementById("tab-admin");
const formPlayer = document.getElementById("form-login-player");
const formAdmin = document.getElementById("form-login-admin");

tabPlayer.addEventListener("click", () => {
  tabPlayer.classList.add("active");
  tabAdmin.classList.remove("active");
  formPlayer.classList.remove("hidden");
  formAdmin.classList.add("hidden");
});

tabAdmin.addEventListener("click", () => {
  tabAdmin.classList.add("active");
  tabPlayer.classList.remove("active");
  formAdmin.classList.remove("hidden");
  formPlayer.classList.add("hidden");
});

formPlayer.addEventListener("submit", async (e) => {
  e.preventDefault();
  const pin = document.getElementById("input-pin").value.trim();
  const className = document.getElementById("select-class").value;

  if (!/^\d{6}$/.test(pin)) {
    alert("Masukkan 6 digit angka PIN Room yang valid!");
    return;
  }

  try {
    const roomSnap = await get(ref(db, `rooms/${pin}`));
    if (!roomSnap.exists()) {
      alert("Room tidak ditemukan! Periksa kembali PIN dari panitia.");
      return;
    }

    cleanupListener();
    state.role = "player";
    state.pin = pin;
    state.className = className;
    saveSession();

    await joinRoomInDB(pin, className);
    document.getElementById("player-class-badge").textContent = `Kelas ${className}`;
    switchView("player");
    listenRoomAsPlayer();
  } catch (err) {
    console.error("Login Peserta Error:", err);
    alert("Gagal terhubung ke database. Periksa konfigurasi Firebase Anda.");
  }
});

formAdmin.addEventListener("submit", async (e) => {
  e.preventDefault();
  const adminPass = document.getElementById("input-admin-pass").value.trim();
  if (adminPass !== ADMIN_SECRET_PIN) {
    alert("PIN Rahasia Panitia salah!");
    return;
  }

  const juz = document.getElementById("init-juz").value;
  const mode = document.getElementById("init-mode").value;
  const maxRounds = document.getElementById("init-max-rounds").value;
  const btn = document.getElementById("btn-create-room");

  btn.disabled = true;
  btn.textContent = "Memuat Ayat dari API...";

  try {
    const loaded = await loadJuzIntoState(juz);
    if (!loaded) return;

    cleanupListener();
    state.role = "host";
    state.pin = generatePin();
    state.mode = mode;
    state.juz = Number(juz);
    state.maxRounds = Number(maxRounds);
    state.usedAyahNumbers.clear();
    saveSession();

    document.getElementById("admin-switch-mode").value = mode;
    document.getElementById("admin-switch-juz").value = juz;
    document.getElementById("admin-switch-rounds").value = maxRounds;

    await createRoomInDB(state.pin, juz, mode, maxRounds);
    switchView("host");
    listenRoomAsHost();
  } catch (err) {
    console.error("Create Room Error:", err);
    alert("Gagal membuat room. Periksa koneksi internet dan Firebase Rules Anda.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Buat Room & Masuk Dashboard";
  }
});

async function loadJuzIntoState(juz) {
  const ayahs = await fetchJuzData(juz);
  if (!ayahs || ayahs.length === 0) return false;

  state.juzAyahs = ayahs.filter((a) => {
    const len = a.text.split(/\s+/).length;
    return len >= 4 && len <= 16;
  });
  state.uniqueSurahs = [...new Set(ayahs.map((a) => a.surahName))];
  return state.juzAyahs.length > 0;
}

// Tombol Keluar & Toggle Mode Proyektor
document.getElementById("btn-logout").addEventListener("click", () => {
  cleanupListener();
  clearSession();
  switchView("login");
});

document.getElementById("btn-back-lobby").addEventListener("click", () => {
  cleanupListener();
  clearSession();
  switchView("login");
});

document.getElementById("btn-toggle-projector").addEventListener("click", () => {
  state.projectorMode = !state.projectorMode;
  const configPanel = document.getElementById("admin-config-panel");
  const scoreHint = document.getElementById("admin-score-hint");
  const btnToggle = document.getElementById("btn-toggle-projector");

  if (state.projectorMode) {
    configPanel.classList.add("hidden");
    scoreHint.classList.add("hidden");
    btnToggle.textContent = "⚙️ Mode Kontrol Admin";
  } else {
    configPanel.classList.remove("hidden");
    scoreHint.classList.remove("hidden");
    btnToggle.textContent = "🖥️ Mode Proyektor";
  }
  // Re-render leaderboard tanpa/dengan tombol +/-
  get(ref(db, `rooms/${state.pin}/players`)).then((snap) => {
    renderLeaderboard("admin-leaderboard-list", snap.val(), !state.projectorMode);
  });
});

// ==========================================
// 2. KONTROL DASHBOARD ADMIN (REAL-TIME)
// ==========================================
document.getElementById("admin-switch-mode").addEventListener("change", async (e) => {
  state.mode = e.target.value;
  await update(ref(db, `rooms/${state.pin}`), {
    mode: state.mode,
    status: "waiting",
    buzzerWinner: null,
    currentQuestion: null
  });
  document.getElementById("host-ayah-text").textContent = "Mode permainan diganti. Klik 'Soal Berikutnya'!";
  document.getElementById("host-ayah-meta").textContent = "";
});

document.getElementById("admin-switch-juz").addEventListener("change", async (e) => {
  const newJuz = e.target.value;
  const btnNext = document.getElementById("btn-next-question");
  btnNext.disabled = true;
  btnNext.textContent = "Memuat Juz Baru...";

  try {
    const ok = await loadJuzIntoState(newJuz);
    if (ok) {
      state.juz = Number(newJuz);
      state.usedAyahNumbers.clear();
      await update(ref(db, `rooms/${state.pin}`), {
        juz: state.juz,
        status: "waiting",
        buzzerWinner: null,
        currentQuestion: null
      });
    }
  } finally {
    btnNext.disabled = false;
    btnNext.textContent =
      state.currentRound >= state.maxRounds ? "🏁 Selesai & Lihat Pemenang" : "▶️ Soal Berikutnya";
  }
});

document.getElementById("admin-switch-rounds").addEventListener("change", async (e) => {
  state.maxRounds = Number(e.target.value);
  await update(ref(db, `rooms/${state.pin}`), { maxRounds: state.maxRounds });
});

// Soal Berikutnya (Dengan Anti-Pengulangan Ayat)
document.getElementById("btn-next-question").addEventListener("click", async () => {
  if (state.currentRound >= state.maxRounds) {
    const confirmEnd = confirm(`Batas ${state.maxRounds} soal sudah tercapai! Akhiri permainan dan tampilkan pemenang?`);
    if (confirmEnd) {
      await endGameInDB(state.pin);
    }
    return;
  }

  let availableAyahs = state.juzAyahs.filter((a) => !state.usedAyahNumbers.has(a.number));
  if (availableAyahs.length === 0) {
    state.usedAyahNumbers.clear();
    availableAyahs = state.juzAyahs;
  }

  const randomIndex = Math.floor(Math.random() * availableAyahs.length);
  const selectedAyah = availableAyahs[randomIndex];
  state.usedAyahNumbers.add(selectedAyah.number);
  state.currentAyah = selectedAyah;

  const nextRound = state.currentRound + 1;
  await publishQuestionToDB(state.pin, selectedAyah, state.uniqueSurahs, state.mode, nextRound);
});

// Tombol Buka Kunci Jawaban di Layar Proyektor
document.getElementById("btn-reveal-answer").addEventListener("click", async () => {
  if (!state.currentAyah) return;
  await update(ref(db, `rooms/${state.pin}`), {
    status: "revealed",
    buzzerWinner: null
  });
});

document.getElementById("btn-reset-buzzer").addEventListener("click", async () => {
  await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null });
});

document.getElementById("btn-score-correct").addEventListener("click", async () => {
  const winner = document.getElementById("winner-class-name").textContent;
  if (winner && winner !== "-") {
    await updateClassScore(state.pin, winner, 100);
    await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null, status: "revealed" });
  }
});

document.getElementById("btn-score-wrong").addEventListener("click", async () => {
  const winner = document.getElementById("winner-class-name").textContent;
  if (winner && winner !== "-") {
    await updateClassScore(state.pin, winner, -50);
    await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null });
  }
});

document.getElementById("btn-end-game").addEventListener("click", async () => {
  if (confirm("Yakin ingin mengakhiri pertandingan sekarang dan mengumumkan pemenang?")) {
    await endGameInDB(state.pin);
  }
});

function listenRoomAsHost() {
  unsubscribeRoom = onValue(ref(db, `rooms/${state.pin}`), (snapshot) => {
    const data = snapshot.val();
    if (!data) return;

    state.currentRound = data.currentRound || 0;
    state.maxRounds = data.maxRounds || 10;

    if (data.status === "finished") {
      showWinnerScreen(data.players);
      return;
    }

    document.getElementById("host-mode-badge").textContent = `${data.mode.replace("_", " ").toUpperCase()} (JUZ ${data.juz})`;
    document.getElementById("host-round-badge").textContent = `Ronde: ${state.currentRound} / ${state.maxRounds}`;

    const btnNext = document.getElementById("btn-next-question");
    if (!btnNext.disabled) {
      btnNext.textContent =
        state.currentRound >= state.maxRounds ? "🏁 Selesai & Lihat Pemenang" : "▶️ Soal Berikutnya";
    }

    const ayahTextEl = document.getElementById("host-ayah-text");
    const metaEl = document.getElementById("host-ayah-meta");
    const audioEl = document.getElementById("murottal-player");

    if (data.currentQuestion && data.currentRound > 0) {
      const q = data.currentQuestion;
      state.currentAyah = q;

      if (data.status === "revealed") {
        // Tampilkan ayat penuh beserta nama surah dan nomor ayat sebagai kunci jawaban
        ayahTextEl.textContent = q.text;
        metaEl.textContent = `✅ Kunci Jawaban: QS. ${q.surahName} (${q.surahArabic}) : Ayat ${q.numberInSurah}`;
      } else if (data.mode === "sambung_ayat") {
        ayahTextEl.textContent = q.text.split(/\s+/).slice(0, 4).join(" ") + " ...";
        metaEl.textContent = `QS. ${q.surahName} : Ayat ${q.numberInSurah}`;
      } else if (data.mode === "tebak_surah") {
        ayahTextEl.textContent = q.text;
        metaEl.textContent = "Tebak: Surah apakah ayat di atas?";
      } else if (data.mode === "susun_ayat") {
        ayahTextEl.textContent = "Susun potongan ayat di layar HP masing-masing!";
        metaEl.textContent = `Petunjuk: QS. ${q.surahName} : Ayat ${q.numberInSurah}`;
      }

      if (q.audioUrl && lastAudioUrl !== q.audioUrl) {
        lastAudioUrl = q.audioUrl;
        audioEl.pause();
        audioEl.src = q.audioUrl;
      }
    }

    const buzzerBox = document.getElementById("buzzer-winner-box");
    if (data.buzzerWinner) {
      buzzerBox.classList.remove("hidden");
      document.getElementById("winner-class-name").textContent = data.buzzerWinner;
    } else {
      buzzerBox.classList.add("hidden");
    }

    renderLeaderboard("admin-leaderboard-list", data.players, !state.projectorMode);
  });
}

// ==========================================
// 3. DASHBOARD PESERTA (MENYESUAIKAN ADMIN)
// ==========================================
document.getElementById("btn-buzzer").addEventListener("click", async () => {
  document.getElementById("btn-buzzer").disabled = true;
  await pressBuzzer(state.pin, state.className);
});

document.getElementById("btn-submit-puzzle").addEventListener("click", async () => {
  if (!state.currentAyah) return;
  document.getElementById("btn-submit-puzzle").disabled = true;

  const userAnswer = state.puzzleSelection.map((item) => item.word).join(" ").trim();
  const correctAnswer = state.currentAyah.text.trim();
  const isCorrect = userAnswer === correctAnswer;
  const statusMsg = document.getElementById("player-status-msg");

  const recorded = await submitPlayerAnswer(state.pin, state.className, isCorrect, 100);
  if (recorded) {
    statusMsg.textContent = isCorrect
      ? "✅ MasyaAllah! Susunan ayat BENAR (+100 poin)"
      : "❌ Kurang tepat! Menunggu soal berikutnya...";
  }
  document.getElementById("player-mode-puzzle").classList.add("hidden");
});

function listenRoomAsPlayer() {
  unsubscribeRoom = onValue(ref(db, `rooms/${state.pin}`), (snapshot) => {
    const data = snapshot.val();
    if (!data) return;

    if (data.status === "finished") {
      showWinnerScreen(data.players);
      return;
    }

    renderLeaderboard("player-leaderboard-list", data.players, false);

    const myData = data.players?.[state.className];
    if (myData) {
      document.getElementById("player-score").textContent = myData.score;
    }

    document.getElementById("player-mode-badge").textContent = data.mode.replace("_", " ").toUpperCase();
    document.getElementById("player-round-info").textContent =
      `Ronde ${data.currentRound || 0} dari ${data.maxRounds || 10} • Juz ${data.juz}`;

    const statusMsg = document.getElementById("player-status-msg");
    const boxBuzzer = document.getElementById("player-mode-buzzer");
    const boxMcq = document.getElementById("player-mode-mcq");
    const boxPuzzle = document.getElementById("player-mode-puzzle");

    boxBuzzer.classList.add("hidden");
    boxMcq.classList.add("hidden");
    boxPuzzle.classList.add("hidden");

    if (data.status === "revealed" && data.currentQuestion) {
      statusMsg.textContent = `Kunci Jawaban: QS. ${data.currentQuestion.surahName} Ayat ${data.currentQuestion.numberInSurah}`;
      return;
    }

    if (data.status !== "playing" || !data.currentQuestion) {
      statusMsg.textContent = "Menunggu panitia memulai soal berikutnya...";
      return;
    }

    const q = data.currentQuestion;
    state.currentAyah = q;
    const alreadyAnswered = Boolean(data.answeredBy?.[state.className]);
    const renderKey = `${data.mode}_${q.timestamp}`;

    if (data.mode === "sambung_ayat") {
      boxBuzzer.classList.remove("hidden");
      const btnBuzzer = document.getElementById("btn-buzzer");

      if (data.buzzerWinner) {
        btnBuzzer.disabled = true;
        statusMsg.textContent =
          data.buzzerWinner === state.className
            ? "GILIRAN KALIAN! Segera sambung bacaan ayat secara lisan!"
            : `Terkunci! Kelas ${data.buzzerWinner} menekan buzzer lebih dulu.`;
      } else {
        btnBuzzer.disabled = false;
        statusMsg.textContent = "Perhatikan layar proyektor & tekan Buzzer secepatnya!";
      }
    } else if (data.mode === "tebak_surah") {
      if (alreadyAnswered) {
        const res = data.answeredBy[state.className];
        statusMsg.textContent = res.isCorrect
          ? "✅ Jawaban kalian BENAR (+100 poin)! Menunggu kelas lain..."
          : "❌ Jawaban kalian kurang tepat. Menunggu ronde berikutnya...";
        return;
      }

      boxMcq.classList.remove("hidden");
      if (renderKey !== lastRenderedKey) {
        lastRenderedKey = renderKey;
        statusMsg.textContent = "Pilih nama surah yang tepat!";
        boxMcq.innerHTML = "";

        (q.options || []).forEach((surahOption) => {
          const btn = document.createElement("button");
          btn.className = "btn btn-primary";
          btn.textContent = surahOption;
          btn.onclick = async () => {
            boxMcq.innerHTML = "";
            const isCorrect = surahOption === q.surahName;
            await submitPlayerAnswer(state.pin, state.className, isCorrect, 100);
          };
          boxMcq.appendChild(btn);
        });
      }
    } else if (data.mode === "susun_ayat") {
      if (alreadyAnswered) {
        const res = data.answeredBy[state.className];
        statusMsg.textContent = res.isCorrect
          ? "✅ Susunan ayat BENAR (+100 poin)! Menunggu kelas lain..."
          : "❌ Susunan ayat kurang tepat. Menunggu ronde berikutnya...";
        return;
      }

      boxPuzzle.classList.remove("hidden");
      if (renderKey !== lastRenderedKey) {
        lastRenderedKey = renderKey;
        statusMsg.textContent = "Ketuk potongan kata di bawah secara berurutan!";
        document.getElementById("btn-submit-puzzle").disabled = false;
        state.puzzleSelection = [];
        renderPuzzleUI(q.shuffledWords || []);
      }
    }
  });
}

// ==========================================
// 4. RENDER PAPAN SKOR & KONTROL MANUAL ADMIN
// ==========================================
function renderLeaderboard(elementId, playersObj, isAdmin) {
  const listEl = document.getElementById(elementId);
  listEl.innerHTML = "";
  const players = playersObj ? Object.values(playersObj) : [];

  players
    .sort((a, b) => b.score - a.score)
    .forEach((p, idx) => {
      const li = document.createElement("li");

      const infoSpan = document.createElement("span");
      infoSpan.textContent = `#${idx + 1} Kelas ${p.className} — ${p.score} pts`;
      li.appendChild(infoSpan);

      if (isAdmin) {
        const ctrlDiv = document.createElement("div");
        ctrlDiv.className = "score-controls";

        const adjustments = [
          { label: "+50", val: 50, cls: "mini-plus" },
          { label: "+100", val: 100, cls: "mini-plus" },
          { label: "-50", val: -50, cls: "mini-minus" }
        ];

        adjustments.forEach((adj) => {
          const btn = document.createElement("button");
          btn.className = `mini-score-btn ${adj.cls}`;
          btn.textContent = adj.label;
          btn.onclick = () => updateClassScore(state.pin, p.className, adj.val);
          ctrlDiv.appendChild(btn);
        });

        li.appendChild(ctrlDiv);
      }

      listEl.appendChild(li);
    });
}

function renderPuzzleUI(words) {
  const answerBox = document.getElementById("puzzle-answer-box");
  const poolBox = document.getElementById("puzzle-choices-box");
  answerBox.innerHTML = "";
  poolBox.innerHTML = "";

  words.forEach((word, index) => {
    const chip = document.createElement("button");
    chip.className = "word-chip";
    chip.textContent = word;
    chip.onclick = () => {
      if (chip.parentElement === poolBox) {
        answerBox.appendChild(chip);
        state.puzzleSelection.push({ id: index, word });
      } else {
        poolBox.appendChild(chip);
        state.puzzleSelection = state.puzzleSelection.filter((item) => item.id !== index);
      }
    };
    poolBox.appendChild(chip);
  });
}

// ==========================================
// 5. LAYAR PEMENANG & ANIMASI CONFETTI
// ==========================================
function showWinnerScreen(playersObj) {
  switchView("winner");
  const players = playersObj ? Object.values(playersObj).sort((a, b) => b.score - a.score) : [];

  const podiumEl = document.getElementById("podium-container");
  podiumEl.innerHTML = "";

  players.slice(0, 3).forEach((p, idx) => {
    const rank = idx + 1;
    const medal = rank === 1 ? "🥇" : rank === 2 ? "🥈" : "🥉";
    const card = document.createElement("div");
    card.className = `podium-card rank-${rank}`;
    card.innerHTML = `
      <div class="podium-rank">${medal} #${rank}</div>
      <div class="podium-class">Kelas ${p.className}</div>
      <div class="podium-pts">${p.score} Poin</div>
    `;
    podiumEl.appendChild(card);
  });

  renderLeaderboard("final-leaderboard-list", playersObj, false);

  if (!confettiAnimId) {
    launchConfetti();
  }
}

function launchConfetti() {
  const canvas = document.getElementById("confetti-canvas");
  canvas.classList.remove("hidden");
  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ["#0f766e", "#f59e0b", "#16a34a", "#ef4444", "#3b82f6"];
  const pieces = Array.from({ length: 130 }, () => ({
    x: Math.random() * canvas.width,
    y: Math.random() * canvas.height - canvas.height,
    size: Math.random() * 8 + 5,
    color: colors[Math.floor(Math.random() * colors.length)],
    speedY: Math.random() * 3 + 2,
    speedX: Math.random() * 2 - 1,
    angle: Math.random() * 360
  }));

  const startTime = Date.now();

  function animate() {
    if (Date.now() - startTime > 8000) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.classList.add("hidden");
      confettiAnimId = null;
      return;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach((p) => {
      p.y += p.speedY;
      p.x += p.speedX;
      p.angle += 4;
      if (p.y > canvas.height) p.y = -10;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.angle * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    });
    confettiAnimId = requestAnimationFrame(animate);
  }
  confettiAnimId = requestAnimationFrame(animate);
}
