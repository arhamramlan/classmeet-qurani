import { db, ref, get, update, onValue } from "./firebase-config.js";
import { fetchJuzData } from "./quran-api.js";
import {
  generatePin,
  createRoomInDB,
  joinRoomInDB,
  publishQuestionToDB,
  pressBuzzer,
  updateClassScore
} from "./game-logic.js";

// State Lokal Aplikasi
let state = {
  role: null, // 'host' | 'player'
  pin: null,
  className: null,
  mode: null,
  juzAyahs: [],
  uniqueSurahs: [],
  currentAyah: null,
  puzzleSelection: []
};

// Elemen DOM
const views = {
  lobby: document.getElementById("view-lobby"),
  host: document.getElementById("view-host"),
  player: document.getElementById("view-player")
};

function switchView(viewName) {
  Object.values(views).forEach((el) => el.classList.add("hidden"));
  views[viewName].classList.remove("hidden");
  document.getElementById("room-info-header").classList.remove("hidden");
  document.getElementById("display-pin").textContent = state.pin;
}

// ==========================================
// 1. INISIALISASI HOST (PANITIA & PROYEKTOR)
// ==========================================
document.getElementById("btn-create-room").addEventListener("click", async () => {
  const juz = document.getElementById("select-juz").value;
  const mode = document.getElementById("select-mode").value;
  const btn = document.getElementById("btn-create-room");

  btn.disabled = true;
  btn.textContent = "Memuat Ayat dari API...";

  // Pre-fetch ayat quran-uthmani & audio ar.alafasy
  const ayahs = await fetchJuzData(juz);
  if (ayahs.length === 0) {
    btn.disabled = false;
    btn.textContent = "Buat Room Pertandingan";
    return;
  }

  state.role = "host";
  state.pin = generatePin();
  state.mode = mode;
  // Filter ayat yang panjangnya ideal (4 - 18 kata) agar nyaman dimainkan
  state.juzAyahs = ayahs.filter((a) => {
    const len = a.text.split(" ").length;
    return len >= 4 && len <= 18;
  });
  state.uniqueSurahs = [...new Set(ayahs.map((a) => a.surahName))];

  await createRoomInDB(state.pin, juz, mode);

  document.getElementById("host-mode-badge").textContent = `Mode: ${mode.replace("_", " ").toUpperCase()}`;
  document.getElementById("host-juz-badge").textContent = `Juz ${juz}`;
  switchView("host");
  listenRoomAsHost();
});

// Soal Berikutnya (Admin)
document.getElementById("btn-next-question").addEventListener("click", async () => {
  const randomIndex = Math.floor(Math.random() * state.juzAyahs.length);
  const selectedAyah = state.juzAyahs[randomIndex];
  state.currentAyah = selectedAyah;

  await publishQuestionToDB(state.pin, selectedAyah, state.uniqueSurahs, state.mode);
});

// Reset Buzzer (Jika lempar soal)
document.getElementById("btn-reset-buzzer").addEventListener("click", async () => {
  await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null });
});

// Penilaian Juri (Benar / Salah)
document.getElementById("btn-score-correct").addEventListener("click", async () => {
  const winner = document.getElementById("winner-class-name").textContent;
  if (winner && winner !== "-") {
    await updateClassScore(state.pin, winner, 100);
    await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null, status: "waiting" });
  }
});

document.getElementById("btn-score-wrong").addEventListener("click", async () => {
  const winner = document.getElementById("winner-class-name").textContent;
  if (winner && winner !== "-") {
    await updateClassScore(state.pin, winner, -50);
    // Buka kembali buzzer agar kelas lain bisa merebut soal
    await update(ref(db, `rooms/${state.pin}`), { buzzerWinner: null });
  }
});

function listenRoomAsHost() {
  const roomRef = ref(db, `rooms/${state.pin}`);
  onValue(roomRef, (snapshot) => {
    const data = snapshot.val();
    if (!data) return;

    // 1. Update Tampilan Soal di Proyektor
    if (data.currentQuestion) {
      const q = data.currentQuestion;
      const ayahTextEl = document.getElementById("host-ayah-text");
      const metaEl = document.getElementById("host-ayah-meta");
      const audioEl = document.getElementById("murottal-player");

      if (data.mode === "sambung_ayat") {
        // Tampilkan 4 kata pertama sebagai pancingan sambung ayat
        const preview = q.text.split(" ").slice(0, 4).join(" ") + " ...";
        ayahTextEl.textContent = preview;
        metaEl.textContent = `QS. ${q.surahName} : Ayat ${q.numberInSurah}`;
      } else if (data.mode === "tebak_surah") {
        ayahTextEl.textContent = q.text;
        metaEl.textContent = "Tebak: Surah apakah ayat di atas?";
      } else if (data.mode === "susun_ayat") {
        ayahTextEl.textContent = "Susun potongan ayat di layar HP masing-masing!";
        metaEl.textContent = `Petunjuk: QS. ${q.surahName}`;
      }

      if (q.audioUrl && audioEl.src !== q.audioUrl) {
        audioEl.src = q.audioUrl;
      }
    }

    // 2. Update Status Buzzer Tercepat
    const buzzerBox = document.getElementById("buzzer-winner-box");
    if (data.buzzerWinner) {
      buzzerBox.classList.remove("hidden");
      document.getElementById("winner-class-name").textContent = data.buzzerWinner;
    } else {
      buzzerBox.classList.add("hidden");
    }

    // 3. Render Live Leaderboard
    const listEl = document.getElementById("leaderboard-list");
    listEl.innerHTML = "";
    const players = data.players ? Object.values(data.players) : [];
    players
      .sort((a, b) => b.score - a.score)
      .forEach((p, idx) => {
        const li = document.createElement("li");
        li.innerHTML = `<span>#${idx + 1} Kelas ${p.className}</span><span>${p.score} pts</span>`;
        listEl.appendChild(li);
      });
  });
}

// ==========================================
// 2. INISIALISASI PLAYER (HP PERWAKILAN KELAS)
// ==========================================
document.getElementById("btn-join-room").addEventListener("click", async () => {
  const pin = document.getElementById("input-pin").value.trim();
  const className = document.getElementById("select-class").value;

  if (pin.length !== 6) {
    alert("Masukkan 6 digit PIN Room yang valid!");
    return;
  }

  const roomSnap = await get(ref(db, `rooms/${pin}`));
  if (!roomSnap.exists()) {
    alert("Room tidak ditemukan! Periksa kembali PIN dari panitia.");
    return;
  }

  state.role = "player";
  state.pin = pin;
  state.className = className;

  await joinRoomInDB(pin, className);
  document.getElementById("player-class-badge").textContent = `Kelas ${className}`;
  switchView("player");
  listenRoomAsPlayer();
});

// Tekan Buzzer
document.getElementById("btn-buzzer").addEventListener("click", async () => {
  await pressBuzzer(state.pin, state.className);
});

// Kirim Jawaban Susun Ayat (Puzzle)
document.getElementById("btn-submit-puzzle").addEventListener("click", async () => {
  if (!state.currentAyah) return;
  const userAnswer = state.puzzleSelection.join(" ").trim();
  const correctAnswer = state.currentAyah.text.trim();

  if (userAnswer === correctAnswer) {
    alert("MasyaAllah! Susunan ayat BENAR (+100 poin)");
    await updateClassScore(state.pin, state.className, 100);
  } else {
    alert("Kurang tepat, coba perhatikan urutan katanya lagi!");
  }
  document.getElementById("player-mode-puzzle").classList.add("hidden");
});

let lastQuestionTimestamp = null;

function listenRoomAsPlayer() {
  const roomRef = ref(db, `rooms/${state.pin}`);
  onValue(roomRef, (snapshot) => {
    const data = snapshot.val();
    if (!data) return;

    // Update Skor Pribadi Kelas
    const myData = data.players?.[state.className];
    if (myData) {
      document.getElementById("player-score").textContent = myData.score;
    }

    const statusMsg = document.getElementById("player-status-msg");
    const boxBuzzer = document.getElementById("player-mode-buzzer");
    const boxMcq = document.getElementById("player-mode-mcq");
    const boxPuzzle = document.getElementById("player-mode-puzzle");

    if (data.status !== "playing" || !data.currentQuestion) {
      statusMsg.textContent = "Menunggu panitia memulai soal berikutnya...";
      boxBuzzer.classList.add("hidden");
      boxMcq.classList.add("hidden");
      boxPuzzle.classList.add("hidden");
      return;
    }

    const q = data.currentQuestion;
    state.currentAyah = q;

    // Mode 1: Sambung Ayat (Buzzer)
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
    }

    // Render ulang opsi soal hanya jika soal baru muncul
    if (q.timestamp !== lastQuestionTimestamp) {
      lastQuestionTimestamp = q.timestamp;

      // Mode 2: Tebak Surah (Pilihan Ganda)
      if (data.mode === "tebak_surah") {
        statusMsg.textContent = "Pilih nama surah yang tepat!";
        boxMcq.classList.remove("hidden");
        boxMcq.innerHTML = "";

        q.options.forEach((surahOption) => {
          const btn = document.createElement("button");
          btn.className = "btn btn-primary";
          btn.textContent = surahOption;
          btn.onclick = async () => {
            boxMcq.classList.add("hidden");
            if (surahOption === q.surahName) {
              statusMsg.textContent = "✅ Jawaban Benar! (+100 poin)";
              await updateClassScore(state.pin, state.className, 100);
            } else {
              statusMsg.textContent = `❌ Salah! Jawaban yang benar: ${q.surahName}`;
            }
          };
          boxMcq.appendChild(btn);
        });
      }

      // Mode 3: Susun Potongan Ayat (Puzzle RTL)
      if (data.mode === "susun_ayat") {
        statusMsg.textContent = "Ketuk potongan kata di bawah secara berurutan!";
        boxPuzzle.classList.remove("hidden");
        state.puzzleSelection = [];
        renderPuzzleUI(q.shuffledWords);
      }
    }
  });
}

function renderPuzzleUI(words) {
  const answerBox = document.getElementById("puzzle-answer-box");
  const poolBox = document.getElementById("puzzle-choices-box");
  answerBox.innerHTML = "";
  poolBox.innerHTML = "";

  words.forEach((word) => {
    const chip = document.createElement("button");
    chip.className = "word-chip";
    chip.textContent = word;
    chip.onclick = () => {
      if (chip.parentElement === poolBox) {
        answerBox.appendChild(chip);
        state.puzzleSelection.push(word);
      } else {
        poolBox.appendChild(chip);
        const idx = state.puzzleSelection.indexOf(word);
        if (idx > -1) state.puzzleSelection.splice(idx, 1);
      }
    };
    poolBox.appendChild(chip);
  });
}
