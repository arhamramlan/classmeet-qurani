import { db, ref, set, get, update, runTransaction, serverTimestamp } from "./firebase-config.js";

export function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export async function createRoomInDB(pin, juz, mode, maxRounds) {
  const roomRef = ref(db, `rooms/${pin}`);
  await set(roomRef, {
    juz: Number(juz),
    mode: mode,
    maxRounds: Number(maxRounds),
    currentRound: 0,
    status: "waiting", // 'waiting' | 'playing' | 'finished'
    currentQuestion: null,
    buzzerWinner: null,
    players: {},
    createdAt: serverTimestamp()
  });
}

export async function joinRoomInDB(pin, className) {
  const playerRef = ref(db, `rooms/${pin}/players/${className}`);
  const snapshot = await get(playerRef);

  if (!snapshot.exists()) {
    await set(playerRef, {
      className: className,
      score: 0,
      joinedAt: serverTimestamp()
    });
  }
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
    currentQuestion: {
      ...ayahObj,
      options,
      shuffledWords,
      timestamp: Date.now()
    }
  });
}

export async function pressBuzzer(pin, className) {
  const buzzerRef = ref(db, `rooms/${pin}/buzzerWinner`);
  await runTransaction(buzzerRef, (currentWinner) => {
    if (currentWinner === null) {
      return className;
    }
    return;
  });
}

export async function updateClassScore(pin, className, deltaPoints) {
  const scoreRef = ref(db, `rooms/${pin}/players/${className}/score`);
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
