import { db, ref, set, get, update, runTransaction, serverTimestamp } from "./firebase-config.js";

export function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export async function createRoomInDB(pin, juz, mode) {
  const roomRef = ref(db, `rooms/${pin}`);
  await set(roomRef, {
    juz: Number(juz),
    mode: mode,
    status: "waiting",
    currentQuestion: null,
    buzzerWinner: null,
    players: {},
    createdAt: serverTimestamp()
  });
}

export async function joinRoomInDB(pin, className) {
  const playerRef = ref(db, `rooms/${pin}/players/${className}`);
  const snapshot = await get(playerRef);

  // Jika kelas sudah bergabung sebelumnya (misal HP ter-refresh), jangan reset skor
  if (!snapshot.exists()) {
    await set(playerRef, {
      className: className,
      score: 0,
      joinedAt: serverTimestamp()
    });
  }
}

export async function publishQuestionToDB(pin, ayahObj, allSurahsInJuz, mode) {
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
