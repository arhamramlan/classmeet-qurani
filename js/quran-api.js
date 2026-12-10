const BASE_URL = "https://api.alquran.cloud/v1";

/**
 * Mengambil seluruh ayat dalam satu Juz beserta audio ar.alafasy
 * @param {number|string} juzNumber - Nomor Juz (1 - 30)
 */
export async function fetchJuzData(juzNumber) {
  try {
    // Mengambil teks Rasm Utsmani dan audio Alafasy secara paralel
    const [textRes, audioRes] = await Promise.all([
      fetch(`${BASE_URL}/juz/${juzNumber}/quran-uthmani`),
      fetch(`${BASE_URL}/juz/${juzNumber}/ar.alafasy`)
    ]);

    const textJson = await textRes.json();
    const audioJson = await audioRes.json();

    if (textJson.code !== 200 || audioJson.code !== 200) {
      throw new Error("Gagal memuat data dari Al-Qur'an Cloud API");
    }

    const textAyahs = textJson.data.ayahs;
    const audioAyahs = audioJson.data.ayahs;

    // Gabungkan teks Utsmani, nama surah, nomor ayat, dan URL audio MP3
    return textAyahs.map((ayah, index) => ({
      number: ayah.number,
      numberInSurah: ayah.numberInSurah,
      text: ayah.text,
      surahName: ayah.surah.englishName,
      surahArabic: ayah.surah.name,
      surahNumber: ayah.surah.number,
      audioUrl: audioAyahs[index]?.audio || ""
    }));
  } catch (error) {
    console.error("Quran API Error:", error);
    alert("Gagal mengambil data ayat. Periksa koneksi internet Anda.");
    return [];
  }
}

/**
 * Memecah ayat menjadi potongan kata acak untuk mode Susun Ayat (Puzzle)
 */
export function createShuffledWords(ayahText) {
  // Bersihkan spasi berlebih dan pecah berdasarkan spasi
  const words = ayahText.trim().split(/\s+/);
  // Acak urutan array (Fisher-Yates Shuffle)
  const shuffled = [...words];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return { originalWords: words, shuffledWords: shuffled };
}
