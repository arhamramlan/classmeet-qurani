// Pada event ganti mode:
document.getElementById("admin-switch-mode").addEventListener("change", async (e) => {
  state.mode = e.target.value;
  autoRevealLockRound = null;
  await update(ref(db, `rooms/${state.pin}`), {
    mode: state.mode,
    status: "waiting",
    buzzerWinner: null,
    currentQuestion: null
  });
  document.getElementById("host-ayah-text").textContent = "Mode permainan diganti. Klik 'Soal Berikutnya'!";
  document.getElementById("host-ayah-meta").textContent = "";
});

// Pada listenRoomAsHost:
function listenRoomAsHost() {
  unsubscribeRoom = onValue(ref(db, `rooms/${state.pin}`), async (snapshot) => {
    const data = snapshot.val();
    if (!data) return;

    state.currentRound = data.currentRound || 0;

    if (data.status === "finished") {
      showWinnerScreen(data.players);
      return;
    }

    if (data.status !== "playing") {
      autoRevealLockRound = null;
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

    const buzzerBox = document.getElementById("buzzer-winner-box");
    if (data.buzzerWinner) {
      buzzerBox.classList.remove("hidden");
      document.getElementById("winner-class-name").textContent = data.buzzerWinner;
    } else {
      buzzerBox.classList.add("hidden");
    }

    const subCard = document.getElementById("host-submissions-card");
    if (data.mode === "tebak_surah" && data.currentRound > 0 && (data.status === "playing" || data.status === "revealed")) {
      subCard.classList.remove("hidden");
      const playersMap = data.players || {};
      const answeredMap = data.answeredBy || {};
      const teamIds = Object.keys(playersMap);
      const answeredCount = teamIds.filter((id) => Boolean(answeredMap[id])).length;

      document.getElementById("host-submission-count").textContent = `${answeredCount}/${teamIds.length} Tim Menjawab`;
      renderSubmissionsList(playersMap, answeredMap, data.status === "revealed");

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
