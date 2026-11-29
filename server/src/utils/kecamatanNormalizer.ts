export interface CanonicalKecamatan {
  namobj: string;
  displayName: string;
}

export const KECAMATAN_LIST: CanonicalKecamatan[] = [
  { namobj: "BUMIWARAS", displayName: "Bumi Waras" },
  { namobj: "ENGGAL", displayName: "Enggal" },
  { namobj: "KEDAMAIAN", displayName: "Kedamaian" },
  { namobj: "KEDATON", displayName: "Kedaton" },
  { namobj: "KEMILING", displayName: "Kemiling" },
  { namobj: "LABUHANRATU", displayName: "Labuhan Ratu" },
  { namobj: "LANGKAPURA", displayName: "Langkapura" },
  { namobj: "PANJANG", displayName: "Panjang" },
  { namobj: "RAJABASA", displayName: "Rajabasa" },
  { namobj: "SUKABUMI", displayName: "Sukabumi" },
  { namobj: "SUKARAME", displayName: "Sukarame" },
  { namobj: "TANJUNGKARANG BARAT", displayName: "Tanjung Karang Barat" },
  { namobj: "TANJUNGKARANG PUSAT", displayName: "Tanjung Karang Pusat" },
  { namobj: "TANJUNGKARANG TIMUR", displayName: "Tanjung Karang Timur" },
  { namobj: "TANJUNGSENANG", displayName: "Tanjung Senang" },
  { namobj: "TELUKBETUNG BARAT", displayName: "Teluk Betung Barat" },
  { namobj: "TELUKBETUNG SELATAN", displayName: "Teluk Betung Selatan" },
  { namobj: "TELUKBETUNG TIMUR", displayName: "Teluk Betung Timur" },
  { namobj: "TELUKBETUNG UTARA", displayName: "Teluk Betung Utara" },
  { namobj: "WAYHALIM", displayName: "Way Halim" },
];

const COMPACT_LOOKUP = new Map<string, CanonicalKecamatan>();
for (const item of KECAMATAN_LIST) {
  const compact = item.namobj.replace(/\s+/g, "").toUpperCase();
  COMPACT_LOOKUP.set(compact, item);
  COMPACT_LOOKUP.set(item.namobj.toUpperCase(), item);
  COMPACT_LOOKUP.set(item.displayName.toUpperCase(), item);
}

/**
 * Normalize kecamatan text (e.g. "Kec. Teluk Betung Utara", "TELUKBETUNG UTARA", "Bumiwaras")
 * into canonical NAMOBJ & displayName, or return null if unrecognized.
 */
export function normalizeKecamatan(raw: string | undefined | null): CanonicalKecamatan | null {
  if (!raw) return null;
  let cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^KEC\.?\s+/i, "")
    .replace(/^KECAMATAN\s+/i, "")
    .replace(/[^A-Z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (COMPACT_LOOKUP.has(cleaned)) {
    return COMPACT_LOOKUP.get(cleaned)!;
  }
  const compact = cleaned.replace(/\s+/g, "");
  return COMPACT_LOOKUP.get(compact) ?? null;
}

export const NAMA_BULAN = [
  "",
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];
