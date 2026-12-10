const BASE_URL = "https://api.alquran.cloud/v1";
const BISMILLAH_PREFIX = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ ";

export async function fetchJuzData(juzNumber) {
  try {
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

    return textAyahs.map((ayah, index) => {
      let cleanText = ayah.text;

      // 1. Bersihkan prefix Basmalah pada ayat ke-1 selain Al-Fatihah (1) & At-Taubah (9)
      if (ayah.numberInSurah === 1 && ayah.surah.number !== 1 && ayah.surah.number !== 9) {
        cleanText = cleanText.replace(BISMILLAH_PREFIX, "").trim();
      }

      // 2. Bersihkan karakter dekoratif mushaf (Rub' el Hizb ۞ dan Sajdah ۩) agar puzzle kata akurat
      cleanText = cleanText.replace(/[۞۩]/g, "").replace(/\s+/g, " ").trim();

      return {
        number: ayah.number,
        numberInSurah: ayah.numberInSurah,
        text: cleanText,
        surahName: ayah.surah.englishName,
        surahArabic: ayah.surah.name,
        surahNumber: ayah.surah.number,
        audioUrl: audioAyahs[index]?.audio || ""
      };
    });
  } catch (error) {
    console.error("Quran API Error:", error);
    alert("Gagal mengambil data ayat. Periksa koneksi internet Anda.");
    return [];
  }
}
