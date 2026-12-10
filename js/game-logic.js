import { db, ref, set, get, update, runTransaction, serverTimestamp } from "./firebase-config.js";

export function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

/**
 * Mengubah nama kelompok menjadi ID aman untuk key Firebase (misal: "Al-Fatih 8A" -> "al_fatih_8a")
 */
export function sanitizeTeamId(teamName) {
  return teamName
    .trim()
    .toLowerCase()
    .replace(/[.#$\[\]\/]/g, "")
    .replace(/\s+/g, "_");
}

export async function createRoomInDB(pin, juz, mode, maxRounds) {
  const roomRef = ref(db, `rooms/${pin}`);
  await set(roomRef, {
    juz: Number(juz),
    mode: mode,
    maxRounds: Number(maxRounds),
    currentRound: 0,
    status: "waiting",
    currentQuestion: null,
    buzzerWinner: null,
    answeredBy: {},
    players: {},
    createdAt: serverTimestamp()
  });
}

export async function joinRoomInDB(pin, teamName) {
  const teamId = sanitizeTeamId(teamName);
  const playerRef = ref(db, `rooms/${pin}/players/${teamId}`);
  const snapshot = await get(playerRef);

  if (!snapshot.exists()) {
    await set(playerRef, {
      teamId: teamId,
      teamName: teamName.trim(),
      score: 0,
      joinedAt: serverTimestamp()
    });
  }
  return teamId;
}

export async function publishQuestionToDB(pin, ayahObj, allSurahsInJuz, mode, nextRoundNumber) {
  let options = [];
  let shuffledWords = [];

  if (mode === "tebak_surah") {
    const wrongSurahs = allSurahsInJuz
      .filter((s) => s !== ayahObj.surahName)
      .sort(() => 0.5 - Math.random())
      .slice(0, 3);
    options = [ayahObj.surahName, ...wrongSurahs].sort(() => 0.5 - Math.random());
  } else if (mode === "susun_ayat") {
    const words = ayahObj.text.trim().split(/\s+/);
    shuffledWords = [...words].sort(() => 0.5 - Math.random());
  }

  await update(ref(db, `rooms/${pin}`), {
    status: "playing",
    currentRound: nextRoundNumber,
    buzzerWinner: null,
    answeredBy: {},
    currentQuestion: {
      ...ayahObj,
      options,
      shuffledWords,
      timestamp: Date.now()
    }
  });
}

export async function pressBuzzer(pin, teamName) {
  const buzzerRef = ref(db, `rooms/${pin}/buzzerWinner`);
  await runTransaction(buzzerRef, (currentWinner) => {
    if (currentWinner === null) {
      return teamName;
    }
    return;
  });
}

export async function submitPlayerAnswer(pin, teamId, isCorrect, points = 100) {
  const answeredRef = ref(db, `rooms/${pin}/answeredBy/${teamId}`);
  const snap = await get(answeredRef);
  if (snap.exists()) return false;

  await set(answeredRef, {
    isCorrect,
    answeredAt: serverTimestamp()
  });

  if (isCorrect) {
    await updateTeamScore(pin, teamId, points);
  }
  return true;
}

export async function updateTeamScore(pin, teamId, deltaPoints) {
  const scoreRef = ref(db, `rooms/${pin}/players/${teamId}/score`);
  await runTransaction(scoreRef, (currentScore) => {
    return (currentScore || 0) + deltaPoints;
  });
}

export async function endGameInDB(pin) {
  await update(ref(db, `rooms/${pin}`), {
    status: "finished",
    buzzerWinner: null
  });
}
