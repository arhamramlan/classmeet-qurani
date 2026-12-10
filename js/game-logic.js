import { db, ref, set, update, runTransaction, serverTimestamp } from "./firebase-config.js";

export function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

/**
 * Membuat room baru di Firebase Realtime Database
 */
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

/**
 * Mendaftarkan perwakilan kelas ke dalam room
 */
export async function joinRoomInDB(pin, className) {
  const playerRef = ref(db, `rooms/${pin}/players/${className}`);
  await update(playerRef, {
    className: className,
    score: 0,
    joinedAt: serverTimestamp()
  });
}

/**
 * Mengirim soal baru ke layar proyektor & HP pemain
 */
export async function publishQuestionToDB(pin, ayahObj, allSurahsInJuz, mode) {
  let options = [];
  let shuffledWords = [];

  if (mode === "tebak_surah") {
    // Buat 4 opsi nama surah (1 benar + 3 pengecoh)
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

/**
 * Mekanisme Buzzer Anti-Bentrok menggunakan Firebase Transaction
 * Hanya kelas pertama yang menekan yang akan tercatat sebagai buzzerWinner
 */
export async function pressBuzzer(pin, className) {
  const buzzerRef = ref(db, `rooms/${pin}/buzzerWinner`);
  await runTransaction(buzzerRef, (currentWinner) => {
    if (currentWinner === null) {
      return className; // Kunci untuk penekan pertama
    }
    return; // Batalkan jika sudah ada yang menekan duluan
  });
}

/**
 * Menambah atau mengurangi skor kelas
 */
export async function updateClassScore(pin, className, deltaPoints) {
  const scoreRef = ref(db, `rooms/${pin}/players/${className}/score`);
  await runTransaction(scoreRef, (currentScore) => {
    return (currentScore || 0) + deltaPoints;
  });
}
