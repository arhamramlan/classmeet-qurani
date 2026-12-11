import { db, ref, set, get, update, runTransaction, serverTimestamp } from "./firebase-config.js";

export function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export function sanitizeTeamId(teamName) {
  return teamName
    .trim()
    .toLowerCase()
    .replace(/[.#$\[\]\/]/g, "")
    .replace(/\s+/g, "_");
}

/**
 * Normalisasi nama surah yang toleran terhadap variasi ejaan Latin Indonesia
 * (misal: Al-Qari'ah / Al Qoriah, Al-Ma'un / Al Maun, An-Naba' / An Naba, Al-Ikhlas / Ikhlas)
 */
export function normalizeSurahName(str) {
  return (str || "")
    .toLowerCase()
    .replace(/['’`\-]/g, "")
    .replace(/^q\.?s\.?\s*/i, "")
    .replace(/^surah\s+/i, "")
    .replace(/^surat\s+/i, "")
    .trim()
    .replace(/^(al|an|as|ash|at|ath|ad|adh|ar|az)\s*/i, "")
    .replace(/aa/g, "a")
    .replace(/ii/g, "i")
    .replace(/uu/g, "u")
    .replace(/oo/g, "u")
    .replace(/o/g, "a")
    .replace(/sh/g, "s")
    .replace(/ts/g, "s")
    .replace(/dz/g, "z")
    .replace(/kh/g, "h")
    .replace(/[^a-z]/g, "");
}

export function isSurahGuessCorrect(userGuess, actualSurahName) {
  const normGuess = normalizeSurahName(userGuess);
  const normActual = normalizeSurahName(actualSurahName);
  if (!normGuess || normGuess.length < 2) return false;
  return normGuess === normActual;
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
  let shuffledWords = [];

  if (mode === "susun_ayat") {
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

export async function submitPlayerAnswer(pin, teamId, isCorrect, points = 100, answerText = "") {
  const answeredRef = ref(db, `rooms/${pin}/answeredBy/${teamId}`);
  const snap = await get(answeredRef);
  if (snap.exists()) return false;

  await set(answeredRef, {
    isCorrect,
    answerText: answerText.trim(),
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
