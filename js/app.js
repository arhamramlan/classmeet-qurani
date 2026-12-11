import { db, ref, get, update, onValue, ADMIN_SECRET_PIN } from "./firebase-config.js";
import { fetchJuzData } from "./quran-api.js";
import {
  generatePin,
  sanitizeTeamId,
  isSurahGuessCorrect,
  createRoomInDB,
  joinRoomInDB,
  publishQuestionToDB,
  pressBuzzer,
  submitPlayerAnswer,
  updateTeamScore,
  endGameInDB
} from "./game-logic.js";

const SESSION_KEY = "classmeet_qurani_session";
const LAST_ADMIN_PIN_KEY = "classmeet_last_admin_pin";

let state = {
  role: null,
  pin: null,
  teamId: null,
  teamName: null,
  mode: "sambung_ayat",
  juz: 30,
  currentRound: 0,
  juzAyahs: [],
  uniqueSurahs: [],
  usedAyahNumbers: new Set(),
  currentAyah: null,
  puzzleSelection: [],
  projectorMode: false
};

let wizardState = {
  selectedRole: "player",
  adminAction: "new"
};

let lastAudioUrl = "";
let lastRenderedKey = "";
let autoRevealLockRound = null;
let unsubscribeRoom = null;
let confettiAnimId = null;

const welcomeScreen = document.getElementById("view-welcome");
const mainTopbar = document.getElementById("main-topbar");
const mainContainer = document.getElementById("main-container");

const views = {
  login: document.getElementById("view-login"),
  host: document.getElementById("view-host"),
  player: document.getElementById("view-player"),
  winner: document.getElementById("view-winner")
};

function enterAppShell() {
  welcomeScreen.classList.add("hidden");
  mainTopbar.classList.remove("hidden");
  mainContainer.classList.remove("hidden");
}

function backToWelcome() {
  welcomeScreen.classList.remove("hidden");
  mainTopbar.classList.add("hidden");
  mainContainer.classList.add("hidden");
}

function switchView(viewName) {
  enterAppShell();
  Object.values(views).forEach((el) => el.classList.add("hidden"));
  views[viewName].classList.remove("hidden");

  const headerControls = document.getElementById("header-controls");
  const btnProjector = document.getElementById("btn-toggle-projector");
  const subLabel = document.getElementById("header-sub-label");
  const mainTitle = document.getElementById("header-main-title");

  if (viewName === "login") {
    headerControls.classList.add("hidden");
    btnProjector.classList.add("hidden");
    subLabel.textContent = "Assalamu'alaikum,";
    mainTitle.textContent = "Arena Musabaqah";
    goToWizardStep("1");
  } else {
    headerControls.classList.remove("hidden");
    document.getElementById("display-pin").textContent = state.pin;

    if (state.role === "host") {
      btnProjector.classList.remove("hidden");
      subLabel.textContent = "Dashboard Juri & Proyektor";
      mainTitle.textContent = "Panitia ClassMeet";
    } else {
      btnProjector.classList.add("hidden");
      subLabel.textContent = "Assalamu'alaikum,";
      mainTitle.textContent = `${state.teamName} 👋`;
    }
  }
}

function saveSession() {
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      role: state.role,
      pin: state.pin,
      teamId: state.teamId,
      teamName: state.teamName
    })
  );
  if (state.role === "host" && state.pin) {
    localStorage.setItem(LAST_ADMIN_PIN_KEY, state.pin);
  }
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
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
  autoRevealLockRound = null;
}

// ==========================================
// 0. NAVIGASI MULTI-STEP ONBOARDING WIZARD
// ==========================================
const wizardPanes = {
  "1": document.getElementById("wizard-step-1"),
  "2-player": document.getElementById("wizard-step-2-player"),
  "2-admin": document.getElementById("wizard-step-2-admin"),
  "3-player": document.getElementById("wizard-step-3-player"),
  "3-admin": document.getElementById("wizard-step-3-admin")
};

function goToWizardStep(stepKey) {
  Object.values(wizardPanes).forEach((el) => el.classList.add("hidden"));
  wizardPanes[stepKey].classList.remove("hidden");

  const stepNum = Number(stepKey.charAt(0));
  document.getElementById("wizard-step-label").textContent = `Langkah ${stepNum} dari 3`;

  [1, 2, 3].forEach((n) => {
    const bar = document.getElementById(`bar-step-${n}`);
    if (n <= stepNum) bar.classList.add("active");
    else bar.classList.remove("active");
  });

  if (stepKey === "2-admin") {
    const lastPin = localStorage.getItem(LAST_ADMIN_PIN_KEY);
    if (lastPin) {
      document.getElementById("input-resume-pin").value = lastPin;
    }
  }
}

document.getElementById("btn-get-started").addEventListener("click", () => {
  switchView("login");
});

document.getElementById("btn-back-welcome").addEventListener("click", () => {
  backToWelcome();
});

document.querySelectorAll("[data-role]").forEach((card) => {
  card.addEventListener("click", () => {
    document.querySelectorAll("[data-role]").forEach((c) => c.classList.remove("selected"));
    card.classList.add("selected");
    wizardState.selectedRole = card.dataset.role;
  });
});

document.getElementById("btn-step1-next").addEventListener("click", () => {
  goToWizardStep(wizardState.selectedRole === "player" ? "2-player" : "2-admin");
});

document.querySelectorAll("[data-admin-action]").forEach((card) => {
  card.addEventListener("click", () => {
    document.querySelectorAll("[data-admin-action]").forEach((c) => c.classList.remove("selected"));
    card.classList.add("selected");
    wizardState.adminAction = card.dataset.adminAction;

    const resumeOpts = document.getElementById("admin-resume-options");
    if (wizardState.adminAction === "resume") {
      resumeOpts.classList.remove("hidden");
    } else {
      resumeOpts.classList.add("hidden");
    }
  });
});

document.getElementById("btn-player-step2-next").addEventListener("click", () => {
  const teamName = document.getElementById("input-team-name").value.trim();
  if (teamName.length < 2) {
    alert("Silakan tulis nama kelompok kalian (minimal 2 huruf)!");
    return;
  }
  goToWizardStep("3-player");
});

document.getElementById("btn-admin-step2-next").addEventListener("click", () => {
  if (wizardState.adminAction === "resume") {
    const resumePin = document.getElementById("input-resume-pin").value.trim();
    if (!/^\d{6}$/.test(resumePin)) {
      alert("Masukkan 6 digit PIN Room sebelumnya dengan benar!");
      return;
    }
  }
  goToWizardStep("3-admin");
});

document.querySelectorAll("[data-goto]").forEach((btn) => {
  btn.addEventListener("click", () => {
    goToWizardStep(btn.dataset.goto);
  });
});

// ==========================================
// 1. EKSEKUSI MASUK ARENA (PESERTA & ADMIN)
// ==========================================
document.getElementById("btn-join-arena").addEventListener("click", async () => {
  const teamName = document.getElementById("input-team-name").value.trim();
  const pin = document.getElementById("input-pin").value.trim();
  const btn = document.getElementById("btn-join-arena");

  if (!/^\d{6}$/.test(pin)) {
    alert("Masukkan 6 digit angka PIN Room yang valid!");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Menghubungkan...";

  try {
    const roomSnap = await get(ref(db, `rooms/${pin}`));
    if (!roomSnap.exists()) {
      alert("Room tidak ditemukan! Periksa kembali PIN dari panitia.");
      return;
    }

    cleanupListener();
    const teamId = await joinRoomInDB(pin, teamName);

    state.role = "player";
    state.pin = pin;
    state.teamId = teamId;
    state.teamName = teamName;
    saveSession();

    switchView("player");
    listenRoomAsPlayer();
  } catch (err) {
    console.error("Login Peserta Error:", err);
    alert("Gagal terhubung ke database. Periksa koneksi internet Anda.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Masuk Arena 🚀";
  }
});

document.getElementById("btn-launch-admin").addEventListener("click", async () => {
  const adminPass = document.getElementById("input-admin-pass").value.trim();
  if (adminPass !== ADMIN_SECRET_PIN) {
    alert("PIN Rahasia Panitia salah!");
    return;
  }

  const btn = document.getElementById("btn-launch-admin");
  btn.disabled = true;
  btn.textContent = "Menyiapkan Dashboard...";

  try {
    if (wizardState.adminAction === "resume") {
      const resumePin = document.getElementById("input-resume-pin").value.trim();
      const roomSnap = await get(ref(db, `rooms/${resumePin}`));
      if (!roomSnap.exists()) {
        alert(`Room dengan PIN ${resumePin} tidak ditemukan di database!`);
        return;
      }

      const roomData = roomSnap.val();
      const loaded = await loadJuzIntoState(roomData.juz || 30);
      if (!loaded) return;

      cleanupListener();
      state.role = "host";
      state.pin = resumePin;
      state.mode = roomData.mode || "sambung_ayat";
      state.juz = roomData.juz || 30;
      saveSession();

      document.getElementById("admin-switch-mode").value = state.mode;
      document.getElementById("admin-switch-juz").value = state.juz;

      switchView("host");
      listenRoomAsHost();
    } else {
      const defaultJuz = 30;
      const defaultMode = "sambung_ayat";

      const loaded = await loadJuzIntoState(defaultJuz);
      if (!loaded) return;

      cleanupListener();
      state.role = "host";
      state.pin = generatePin();
      state.mode = defaultMode;
      state.juz = defaultJuz;
      state.usedAyahNumbers.clear();
      saveSession();

      document.getElementById("admin-switch-mode").value = defaultMode;
      document.getElementById("admin-switch-juz").value = defaultJuz;

      await createRoomInDB(state.pin, defaultJuz, defaultMode, 999);
      switchView("host");
      listenRoomAsHost();
    }
  } catch (err) {
    console.error("Admin Launch Error:", err);
    alert("Gagal membuka ruang panitia. Periksa koneksi internet dan Firebase Rules.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Buka Dashboard";
  }
});

// ==========================================
// AUTO-RESTORE SESI SAAT BROWSER REFRESH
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
    state.teamId = saved.teamId || null;
    state.teamName = saved.teamName || null;

    if (saved.role === "host") {
      state.mode = roomData.mode || "sambung_ayat";
      state.juz = roomData.juz || 30;

      document.getElementById("admin-switch-mode").value = state.mode;
      document.getElementById("admin-switch-juz").value = state.juz;

      await loadJuzIntoState(state.juz);
      switchView("host");
      listenRoomAsHost();
    } else if (saved.role === "player" && saved.teamName) {
      state.teamId = await joinRoomInDB(saved.pin, saved.teamName);
      switchView("player");
      listenRoomAsPlayer();
    }
  } catch (err) {
    console.error("Session restore error:", err);
    clearSession();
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

document.getElementById("btn-logout").addEventListener("click", () => {
  if (state.role === "host") {
    const ok = confirm(
      `Keluar dari dashboard? Room PIN ${state.pin} tetap tersimpan dan bisa Anda lanjutkan kembali lewat menu "Lanjutkan Room".`
    );
    if (!ok) return;
  }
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

  if (state.projectorMode) {
    configPanel.classList.add("hidden");
    scoreHint.classList.add("hidden");
  } else {
    configPanel.classList.remove("hidden");
    scoreHint.classList.remove("hidden");
  }

  get(ref(db, `rooms/${state.pin}/players`)).then((snap) => {
    renderLeaderboard("admin-leaderboard-list", snap.val(), !state.projectorMode);
  });
});

// ==========================================
// 2. KONTROL DASHBOARD ADMIN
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
  btnNext.textContent = "Memuat Juz...";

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
    btnNext.textContent = "▶️ Soal Berikutnya";
  }
});

document.getElementById("btn-next-question").addEventListener("click", async () => {
  let availableAyahs = state.juzAyahs.filter((a) => !state.usedAyahNumbers.has(a.number));
  if (availableAyahs.length === 0) {
    state.usedAyahNumbers.clear();
    availableAyahs = state.juzAyahs;
  }

  const randomIndex = Math.floor(Math.random() * availableAyahs.length);
  const selectedAyah = availableAyahs[randomIndex];
  state.usedAyahNumbers.add(selectedAyah.number);
  state.currentAyah = selectedAyah;
  autoRevealLockRound = null;

  const nextRound = state.currentRound + 1;
  await publishQuestionToDB(state.pin, selectedAyah, state.uniqueSurahs, state.mode, nextRound);
});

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
  const winnerName = document.getElementById("winner-class-name").textContent;
  if (winnerName && winnerName !== "-") {
    const winnerId = sanitizeTeamId(winnerName);
    await updateTeamScore(state.pin, winnerId, 100);
    await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null, status: "revealed" });
  }
});

document.getElementById("btn-score-wrong").addEventListener("click", async () => {
  const winnerName = document.getElementById("winner-class-name").textContent;
  if (winnerName && winnerName !== "-") {
    const winnerId = sanitizeTeamId(winnerName);
    await updateTeamScore(state.pin, winnerId, -50);
    await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null });
  }
});

document.getElementById("btn-end-game").addEventListener("click", async () => {
  if (confirm("Akhiri pertandingan sekarang dan umumkan pemenang?")) {
    await endGameInDB(state.pin);
  }
});

function listenRoomAsHost() {
  unsubscribeRoom = onValue(ref(db, `rooms/${state.pin}`), async (snapshot) => {
    const data = snapshot.val();
    if (!data) return;

    state.currentRound = data.currentRound || 0;

    if (data.status === "finished") {
      showWinnerScreen(data.players);
      return;
    }

    document.getElementById("host-mode-badge").textContent = data.mode.replace("_", " ").toUpperCase();
    document.getElementById("host-juz-label").textContent = `Juz ${data.juz}`;
    document.getElementById("host-round-text").innerHTML = `<strong>Ronde ${state.currentRound}</strong> berjalan`;

    const ayahTextEl = document.getElementById("host-ayah-text");
    const metaEl = document.getElementById("host-ayah-meta");
    const audioEl = document.getElementById("murottal-player");

    if (data.currentQuestion && data.currentRound > 0) {
      const q = data.currentQuestion;
      state.currentAyah = q;

      if (data.status === "revealed") {
        ayahTextEl.textContent = q.text;
        metaEl.textContent = `✅ Kunci Jawaban: QS. ${q.surahName} (${q.surahArabic}) • Ayat ${q.numberInSurah}`;
      } else if (data.mode === "sambung_ayat") {
        ayahTextEl.textContent = q.text.split(/\s+/).slice(0, 4).join(" ") + " ...";
        metaEl.textContent = `QS. ${q.surahName} • Ayat ${q.numberInSurah}`;
      } else if (data.mode === "tebak_surah") {
        ayahTextEl.textContent = q.text;
        metaEl.textContent = "Semua kelompok sedang mengetik nama surah...";
      } else if (data.mode === "susun_ayat") {
        ayahTextEl.textContent = "Susun potongan ayat di layar HP masing-masing!";
        metaEl.textContent = `Petunjuk: QS. ${q.surahName} • Ayat ${q.numberInSurah}`;
      }

      if (q.audioUrl && lastAudioUrl !== q.audioUrl) {
        lastAudioUrl = q.audioUrl;
        audioEl.pause();
        audioEl.src = q.audioUrl;
      }
    }

    // Kotak Buzzer (Sambung Ayat)
    const buzzerBox = document.getElementById("buzzer-winner-box");
    if (data.buzzerWinner) {
      buzzerBox.classList.remove("hidden");
      document.getElementById("winner-class-name").textContent = data.buzzerWinner;
    } else {
      buzzerBox.classList.add("hidden");
    }

    // Panel Jawaban Tebak Surah & Auto-Reveal ketika semua tim selesai menjawab
    const subCard = document.getElementById("host-submissions-card");
    if (data.mode === "tebak_surah" && data.currentRound > 0 && (data.status === "playing" || data.status === "revealed")) {
      subCard.classList.remove("hidden");
      const playersMap = data.players || {};
      const answeredMap = data.answeredBy || {};
      const teamIds = Object.keys(playersMap);
      const answeredCount = teamIds.filter((id) => Boolean(answeredMap[id])).length;

      document.getElementById("host-submission-count").textContent = `${answeredCount}/${teamIds.length} Tim Menjawab`;
      renderSubmissionsList(playersMap, answeredMap, data.status === "revealed");

      // Jika minimal ada 1 tim dan SEMUA tim sudah menjawab, otomatis tampilkan jawaban benar di dashboard panitia
      if (
        data.status === "playing" &&
        teamIds.length > 0 &&
        answeredCount === teamIds.length &&
        autoRevealLockRound !== data.currentRound
      ) {
        autoRevealLockRound = data.currentRound;
        await update(ref(db, `rooms/${state.pin}`), {
          status: "revealed"
        });
      }
    } else {
      subCard.classList.add("hidden");
    }

    renderLeaderboard("admin-leaderboard-list", data.players, !state.projectorMode);
  });
}

function renderSubmissionsList(playersMap, answeredMap, isRevealed) {
  const listEl = document.getElementById("host-submissions-list");
  listEl.innerHTML = "";

  Object.values(playersMap).forEach((p) => {
    const teamId = p.teamId || sanitizeTeamId(p.teamName || "");
    const ans = answeredMap[teamId];

    const li = document.createElement("li");
    if (!ans) {
      li.innerHTML = `
        <span style="font-weight:700; color:var(--navy);">${p.teamName}</span>
        <span class="label-xs">⏳ Sedang mengetik...</span>
      `;
    } else if (!isRevealed) {
      li.innerHTML = `
        <span style="font-weight:700; color:var(--navy);">${p.teamName}</span>
        <span class="gold-chip">🔒 Jawaban Terkunci</span>
      `;
    } else {
      const badge = ans.isCorrect
        ? `<span style="color:#15803D; font-weight:800;">✅ ${ans.answerText} (+100)</span>`
        : `<span style="color:#DC2626; font-weight:800;">❌ ${ans.answerText || "-"}</span>`;
      li.innerHTML = `
        <span style="font-weight:700; color:var(--navy);">${p.teamName}</span>
        ${badge}
      `;
    }
    listEl.appendChild(li);
  });
}

// ==========================================
// 3. DASHBOARD PESERTA
// ==========================================
document.getElementById("btn-buzzer").addEventListener("click", async () => {
  document.getElementById("btn-buzzer").disabled = true;
  await pressBuzzer(state.pin, state.teamName);
});

// Kirim Jawaban Ketikan Nama Surah Peserta
async function handleSendSurahGuess() {
  if (!state.currentAyah) return;
  const inputEl = document.getElementById("input-surah-guess");
  const btnEl = document.getElementById("btn-submit-surah");
  const guess = inputEl.value.trim();

  if (guess.length < 2) {
    alert("Tulis nama surah terlebih dahulu sebelum mengirim!");
    return;
  }

  btnEl.disabled = true;
  inputEl.disabled = true;

  const isCorrect = isSurahGuessCorrect(guess, state.currentAyah.surahName);
  await submitPlayerAnswer(state.pin, state.teamId, isCorrect, 100, guess);
}

document.getElementById("btn-submit-surah").addEventListener("click", handleSendSurahGuess);
document.getElementById("input-surah-guess").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    handleSendSurahGuess();
  }
});

document.getElementById("btn-submit-puzzle").addEventListener("click", async () => {
  if (!state.currentAyah) return;
  document.getElementById("btn-submit-puzzle").disabled = true;

  const userAnswer = state.puzzleSelection.map((item) => item.word).join(" ").trim();
  const correctAnswer = state.currentAyah.text.trim();
  const isCorrect = userAnswer === correctAnswer;
  const statusMsg = document.getElementById("player-status-msg");

  const recorded = await submitPlayerAnswer(state.pin, state.teamId, isCorrect, 100);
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

    const myData = data.players?.[state.teamId];
    if (myData) {
      document.getElementById("player-score").textContent = myData.score;
    }

    const curR = data.currentRound || 0;
    document.getElementById("player-mode-badge").textContent = data.mode.replace("_", " ").toUpperCase();
    document.getElementById("player-round-info").textContent = `Ronde ${curR} • Juz ${data.juz}`;

    const statusMsg = document.getElementById("player-status-msg");
    const boxBuzzer = document.getElementById("player-mode-buzzer");
    const boxSurahInput = document.getElementById("player-mode-surah-input");
    const boxPuzzle = document.getElementById("player-mode-puzzle");

    boxBuzzer.classList.add("hidden");
    boxSurahInput.classList.add("hidden");
    boxPuzzle.classList.add("hidden");

    if (data.status === "revealed" && data.currentQuestion) {
      const myAns = data.answeredBy?.[state.teamId];
      if (data.mode === "tebak_surah" && myAns) {
        statusMsg.textContent = myAns.isCorrect
          ? `✅ BENAR (+100 poin)! Jawaban: QS. ${data.currentQuestion.surahName} Ayat ${data.currentQuestion.numberInSurah}`
          : `❌ Jawabanmu "${myAns.answerText}" kurang tepat. Kunci: QS. ${data.currentQuestion.surahName} Ayat ${data.currentQuestion.numberInSurah}`;
      } else {
        statusMsg.textContent = `Kunci Jawaban: QS. ${data.currentQuestion.surahName} Ayat ${data.currentQuestion.numberInSurah}`;
      }
      return;
    }

    if (data.status !== "playing" || !data.currentQuestion) {
      statusMsg.textContent = "Menunggu panitia memulai soal berikutnya...";
      return;
    }

    const q = data.currentQuestion;
    state.currentAyah = q;
    const alreadyAnswered = Boolean(data.answeredBy?.[state.teamId]);
    const renderKey = `${data.mode}_${q.timestamp}`;

    if (data.mode === "sambung_ayat") {
      boxBuzzer.classList.remove("hidden");
      const btnBuzzer = document.getElementById("btn-buzzer");

      if (data.buzzerWinner) {
        btnBuzzer.disabled = true;
        statusMsg.textContent =
          data.buzzerWinner === state.teamName
            ? "GILIRAN KALIAN! Segera sambung bacaan ayat secara lisan!"
            : `Terkunci! ${data.buzzerWinner} menekan buzzer lebih dulu.`;
      } else {
        btnBuzzer.disabled = false;
        statusMsg.textContent = "Perhatikan layar proyektor & tekan Buzzer secepatnya!";
      }
    } else if (data.mode === "tebak_surah") {
      if (alreadyAnswered) {
        const myAns = data.answeredBy[state.teamId];
        statusMsg.textContent = `📩 Jawaban "${myAns.answerText}" terkirim! Menunggu kelompok lain selesai mengumpulkan...`;
        return;
      }

      boxSurahInput.classList.remove("hidden");
      if (renderKey !== lastRenderedKey) {
        lastRenderedKey = renderKey;
        statusMsg.textContent = "Perhatikan ayat di layar proyektor, lalu ketik nama surahnya di bawah:";
        const inputEl = document.getElementById("input-surah-guess");
        const btnEl = document.getElementById("btn-submit-surah");
        inputEl.value = "";
        inputEl.disabled = false;
        btnEl.disabled = false;
        inputEl.focus();
      }
    } else if (data.mode === "susun_ayat") {
      if (alreadyAnswered) {
        const res = data.answeredBy[state.teamId];
        statusMsg.textContent = res.isCorrect
          ? "✅ Susunan ayat BENAR (+100 poin)! Menunggu kelompok lain..."
          : "❌ Susunan ayat kurang tepat. Menunggu ronde berikutnya...";
        return;
      }

      boxPuzzle.classList.remove("hidden");
      if (renderKey !== lastRenderedKey) {
        lastRenderedKey = renderKey;
        statusMsg.textContent = "Ketuk potongan kata dari kanan ke kiri:";
        document.getElementById("btn-submit-puzzle").disabled = false;
        state.puzzleSelection = [];
        renderPuzzleUI(q.shuffledWords || []);
      }
    }
  });
}

// ==========================================
// 4. RENDER KLASEMEN KELOMPOK
// ==========================================
function renderLeaderboard(elementId, playersObj, isAdmin) {
  const listEl = document.getElementById(elementId);
  listEl.innerHTML = "";
  const players = playersObj ? Object.values(playersObj) : [];

  players
    .sort((a, b) => b.score - a.score)
    .forEach((p, idx) => {
      const displayName = p.teamName || p.className || "Kelompok";
      const targetId = p.teamId || sanitizeTeamId(displayName);

      const li = document.createElement("li");

      const leftDiv = document.createElement("div");
      leftDiv.className = "rank-item-left";
      leftDiv.innerHTML = `
        <div class="rank-icon-box">#${idx + 1}</div>
        <div>
          <div class="rank-class-title">${displayName}</div>
          <div class="rank-score-sub">${p.score} Poin</div>
        </div>
      `;
      li.appendChild(leftDiv);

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
          btn.onclick = () => updateTeamScore(state.pin, targetId, adj.val);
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
    const displayName = p.teamName || p.className || "Kelompok";
    const rank = idx + 1;
    const medal = rank === 1 ? "🥇" : rank === 2 ? "🥈" : "🥉";
    const card = document.createElement("div");
    card.className = `podium-card rank-${rank}`;
    card.innerHTML = `
      <div class="podium-rank">${medal} #${rank}</div>
      <div class="podium-class">${displayName}</div>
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

  const colors = ["#0B1E3D", "#E2B463", "#15803D", "#C69542", "#153263"];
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
