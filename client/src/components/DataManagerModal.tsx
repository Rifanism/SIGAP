import { useEffect, useState } from "react";
import { CheckCircle2, MapPin, Plus, Trash2, X } from "lucide-react";
import * as turf from "@turf/turf";
import { api } from "../api";
import { findKecamatanAtPoint } from "../utils/boundary";
import type {
  KecamatanGeoJSON,
  KejadianKebakaran,
  PickTarget,
  PosDamkar,
  SimulationStation,
} from "../types";

interface DataManagerModalProps {
  open: boolean;
  adminUsername?: string;
  onClose: () => void;
  kecamatanGeo: KecamatanGeoJSON | null;
  kejadianList: KejadianKebakaran[];
  posList: PosDamkar[];
  simulationStations: SimulationStation[];
  pickedCoord: { target: PickTarget; lat: number; lon: number } | null;
  onRequestPickCoord: (target: Exclude<PickTarget, null>) => void;
  onClearPickedCoord: () => void;
  onDataChanged: () => Promise<void>;
  onSaveSimStation: (sim: SimulationStation) => Promise<void>;
}

type TabId = "kejadian" | "pos" | "akun";

const INPUT_CLASS =
  "h-9 w-full rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--ground)] px-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)]/65 transition-colors hover:border-[var(--control)] focus:border-[var(--text)] focus:bg-[var(--surface)] focus:outline-none";

const SELECT_CLASS = `ui-select ${INPUT_CLASS}`;

const LABEL_CLASS = "mb-1 block text-[11.5px] font-medium text-[var(--muted)]";

export function DataManagerModal({
  open,
  adminUsername,
  onClose,
  kecamatanGeo,
  kejadianList,
  posList,
  simulationStations,
  pickedCoord,
  onRequestPickCoord,
  onClearPickedCoord,
  onDataChanged,
  onSaveSimStation,
}: DataManagerModalProps) {
  const [tab, setTab] = useState<TabId>("kejadian");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [pwdForm, setPwdForm] = useState({ current: "", next: "", confirm: "" });

  const kecamatanNames = (kecamatanGeo?.features ?? []).map((f) => f.properties.nama_kecamatan).sort();

  const [kejForm, setKejForm] = useState({
    tanggal: new Date().toISOString().slice(0, 10),
    kecamatan: "Tanjung Karang Pusat",
    kelurahan: "",
    alamat: "",
    lat: "",
    lon: "",
    penyebab: "Listrik",
    objek_terdampak: "Permukiman",
    korban_jiwa: "0",
    kerugian_juta: "0",
    sumber_tipe: "INPUT_WEB",
  });

  const [posForm, setPosForm] = useState({
    nama_pos: "",
    kecamatan: "Tanjung Karang Pusat",
    alamat: "",
    lat: "",
    lon: "",
    jumlah_armada: "1",
    kapasitas_air_liter: "5000",
  });

  // Close with Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Auto-apply picked coordinate and detect kecamatan
  useEffect(() => {
    if (!pickedCoord) return;
    let detectedKec = "";
    if (kecamatanGeo) {
      const pt = turf.point([pickedCoord.lon, pickedCoord.lat]);
      for (const f of kecamatanGeo.features) {
        if (turf.booleanPointInPolygon(pt, f)) {
          detectedKec = f.properties.nama_kecamatan;
          break;
        }
      }
    }
    if (pickedCoord.target === "kejadian") {
      setTab("kejadian");
      setKejForm((prev) => ({
        ...prev,
        lat: String(pickedCoord.lat),
        lon: String(pickedCoord.lon),
        kecamatan: detectedKec || prev.kecamatan,
      }));
    } else if (pickedCoord.target === "pos_damkar") {
      setTab("pos");
      setPosForm((prev) => ({
        ...prev,
        lat: String(pickedCoord.lat),
        lon: String(pickedCoord.lon),
        kecamatan: detectedKec || prev.kecamatan,
      }));
    }
    onClearPickedCoord();
  }, [pickedCoord, kecamatanGeo, onClearPickedCoord]);

  if (!open) return null;

  const notify = (msg: string) => {
    setErrorMsg(null);
    setStatusMsg(msg);
  };

  const fail = (err: unknown) => {
    setStatusMsg(null);
    setErrorMsg((err as Error).message);
  };

  async function handleCreateKejadian(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const latNum = Number(kejForm.lat);
      const lonNum = Number(kejForm.lon);
      if (!kejForm.lat.trim() || !kejForm.lon.trim() || !Number.isFinite(latNum) || !Number.isFinite(lonNum)) {
        fail(new Error("Koordinat lokasi (Latitude dan Longitude) wajib diisi dengan angka valid."));
        return;
      }
      const check = findKecamatanAtPoint(latNum, lonNum, kecamatanGeo);
      if (!check.valid) {
        fail(new Error(`Koordinat (${kejForm.lat}, ${kejForm.lon}) di luar batas Kota Bandar Lampung.`));
        return;
      }
      await api.createKejadian({
        ...kejForm,
        lat: latNum,
        lon: lonNum,
        korban_jiwa: Number(kejForm.korban_jiwa || 0),
        kerugian_juta: Number(kejForm.kerugian_juta || 0),
      });
      notify("Kejadian kebakaran berhasil disimpan.");
      setKejForm((p) => ({ ...p, alamat: "", kelurahan: "", lat: "", lon: "" }));
      await onDataChanged();
    } catch (err) {
      fail(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePos(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const latNum = Number(posForm.lat);
      const lonNum = Number(posForm.lon);
      const check = findKecamatanAtPoint(latNum, lonNum, kecamatanGeo);
      if (!check.valid) {
        fail(new Error(`Lokasi pos (${posForm.lat}, ${posForm.lon}) di luar batas Kota Bandar Lampung.`));
        return;
      }
      await api.createPosDamkar({
        ...posForm,
        lat: latNum,
        lon: lonNum,
        jumlah_armada: Number(posForm.jumlah_armada || 1),
        kapasitas_air_liter: Number(posForm.kapasitas_air_liter || 5000),
      });
      notify("Pos Damkar baru berhasil disimpan.");
      setPosForm((p) => ({ ...p, nama_pos: "", alamat: "", lat: "", lon: "" }));
      await onDataChanged();
    } catch (err) {
      fail(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteKejadian(id: number) {
    try {
      await api.deleteKejadian(id);
      setConfirmDeleteKey(null);
      notify("Kejadian dihapus.");
      await onDataChanged();
    } catch (err) {
      fail(err);
    }
  }

  async function handleDeletePos(id: number) {
    try {
      await api.deletePosDamkar(id);
      setConfirmDeleteKey(null);
      notify("Pos Damkar dihapus.");
      await onDataChanged();
    } catch (err) {
      fail(err);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-manager-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/30 p-3 sm:p-5"
    >
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--ground)] text-[var(--text)]">
        {/* Top L-frame header */}
        <div className="flex items-center justify-between px-5 pt-3.5 pb-1">
          <div>
            <h2 id="data-manager-title" className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--text)]">
              Kelola Data
            </h2>
            <p className="text-[12px] text-[var(--muted)]">
              Pembaruan langsung tersinkron dengan peta dan cakupan layanan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup kelola data"
            className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-[var(--muted)] transition-colors hover:bg-[var(--active)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Underline Tabs */}
        <div className="flex items-center gap-4 px-5">
          {(
            [
              ["kejadian", "Kejadian kebakaran", kejadianList.length],
              ["pos", "Pos damkar", posList.length],
              ["akun", "Akun admin", null],
            ] as [TabId, string, number | null][]
          ).map(([id, label, count]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setConfirmDeleteKey(null);
                  setStatusMsg(null);
                  setErrorMsg(null);
                }}
                className={`relative flex items-center gap-2 py-2.5 text-[13px] transition-colors ${
                  active ? "font-semibold text-[var(--text)]" : "font-medium text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <span>{label}</span>
                {count !== null && (
                  <span
                    className={`tabular-nums rounded-full px-1.5 py-px text-[11px] ${
                      active ? "bg-[var(--active)] text-[var(--text)]" : "bg-[var(--raised)] text-[var(--muted)]"
                    }`}
                  >
                    {count}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 bottom-0 h-[2px] rounded-full transition-[opacity,transform] duration-150 ${
                    active ? "scale-x-100 bg-[var(--accent)] opacity-100" : "scale-x-50 bg-transparent opacity-0"
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Main White Sheet Body */}
        <div className="mx-2 mb-2 flex-1 overflow-y-auto rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          {/* Status / Error feedback */}
          {(statusMsg || errorMsg) && (
            <div
              className={`mb-4 flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[12.5px] ${
                errorMsg
                  ? "border-[var(--accent)]/25 bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[#1e7b4f]/25 bg-[#ecfdf5] text-[#1e7b4f]"
              }`}
            >
              <div className="flex items-center gap-2">
                {!errorMsg && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                <span>{errorMsg || statusMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStatusMsg(null);
                  setErrorMsg(null);
                }}
                aria-label="Tutup notifikasi"
                className="rounded p-0.5 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {tab === "kejadian" && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Form Kejadian */}
              <form
                onSubmit={handleCreateKejadian}
                className="space-y-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4 lg:col-span-5"
              >
                <div className="border-b border-[var(--rule)] pb-2.5">
                  <h3 className="text-[13.5px] font-semibold text-[var(--text)]">Tambah kejadian</h3>
                  <p className="text-[11.5px] text-[var(--muted)]">
                    Koordinat lokasi wajib diisi atau pilih titik langsung pada peta.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="kej-tanggal" className={LABEL_CLASS}>
                      Tanggal
                    </label>
                    <input
                      id="kej-tanggal"
                      type="date"
                      required
                      value={kejForm.tanggal}
                      onChange={(e) => setKejForm({ ...kejForm, tanggal: e.target.value })}
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="kej-kecamatan" className={LABEL_CLASS}>
                      Kecamatan
                    </label>
                    <select
                      id="kej-kecamatan"
                      value={kejForm.kecamatan}
                      onChange={(e) => setKejForm({ ...kejForm, kecamatan: e.target.value })}
                      className={SELECT_CLASS}
                    >
                      {kecamatanNames.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="kej-kelurahan" className={LABEL_CLASS}>
                      Kelurahan
                    </label>
                    <input
                      id="kej-kelurahan"
                      type="text"
                      value={kejForm.kelurahan}
                      onChange={(e) => setKejForm({ ...kejForm, kelurahan: e.target.value })}
                      placeholder="Contoh: Pelita"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label htmlFor="kej-alamat" className={LABEL_CLASS}>
                      Alamat
                    </label>
                    <input
                      id="kej-alamat"
                      type="text"
                      value={kejForm.alamat}
                      onChange={(e) => setKejForm({ ...kejForm, alamat: e.target.value })}
                      placeholder="Jl. ..."
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="rounded-[8px] border border-[var(--border)] bg-[var(--ground)] p-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-[var(--text)]">Koordinat lokasi</span>
                    <button
                      type="button"
                      onClick={() => onRequestPickCoord("kejadian")}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[11.5px] font-medium text-[var(--text)] transition-colors hover:border-[var(--control)] hover:bg-[var(--raised)]"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Pilih di peta
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      aria-label="Latitude kejadian"
                      type="number"
                      step="any"
                      required
                      value={kejForm.lat}
                      onChange={(e) => setKejForm({ ...kejForm, lat: e.target.value })}
                      placeholder="Lat (-5.421)"
                      className="tabular-nums h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)]/60 focus:border-[var(--text)] focus:outline-none"
                    />
                    <input
                      aria-label="Longitude kejadian"
                      type="number"
                      step="any"
                      required
                      value={kejForm.lon}
                      onChange={(e) => setKejForm({ ...kejForm, lon: e.target.value })}
                      placeholder="Lon (105.264)"
                      className="tabular-nums h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)]/60 focus:border-[var(--text)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="kej-penyebab" className={LABEL_CLASS}>
                      Penyebab
                    </label>
                    <select
                      id="kej-penyebab"
                      value={kejForm.penyebab}
                      onChange={(e) => setKejForm({ ...kejForm, penyebab: e.target.value })}
                      className={SELECT_CLASS}
                    >
                      <option value="Listrik">Listrik</option>
                      <option value="Kompor">Kompor</option>
                      <option value="Lampu">Lampu</option>
                      <option value="Rokok">Rokok</option>
                      <option value="Lain-Lain">Lain-Lain</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kej-objek" className={LABEL_CLASS}>
                      Objek terdampak
                    </label>
                    <input
                      id="kej-objek"
                      type="text"
                      value={kejForm.objek_terdampak}
                      onChange={(e) => setKejForm({ ...kejForm, objek_terdampak: e.target.value })}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="kej-korban" className={LABEL_CLASS}>
                      Korban jiwa
                    </label>
                    <input
                      id="kej-korban"
                      type="number"
                      min={0}
                      value={kejForm.korban_jiwa}
                      onChange={(e) => setKejForm({ ...kejForm, korban_jiwa: e.target.value })}
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="kej-kerugian" className={LABEL_CLASS}>
                      Kerugian (Rp jt)
                    </label>
                    <input
                      id="kej-kerugian"
                      type="number"
                      min={0}
                      value={kejForm.kerugian_juta}
                      onChange={(e) => setKejForm({ ...kejForm, kerugian_juta: e.target.value })}
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--accent)] px-3 text-[13px] font-medium text-white transition-[opacity,transform] duration-150 hover:opacity-95 active:scale-[0.99] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4" />
                  Simpan kejadian
                </button>
              </form>

              {/* Tabel Kejadian */}
              <div className="flex flex-col lg:col-span-7">
                <div className="mb-2.5 flex items-baseline justify-between">
                  <h3 className="text-[13.5px] font-semibold text-[var(--text)]">Daftar kejadian</h3>
                  <span className="tabular-nums text-[12px] text-[var(--muted)]">{kejadianList.length} tercatat</span>
                </div>

                <div className="max-h-[450px] flex-1 overflow-y-auto rounded-[10px] border border-[var(--border)]">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead className="sticky top-0 bg-[var(--surface)]">
                      <tr className="border-b border-[var(--border)] text-left text-[11.5px] font-medium text-[var(--muted)]">
                        <th className="px-3 py-2.5">Tanggal</th>
                        <th className="px-3 py-2.5">Lokasi</th>
                        <th className="px-3 py-2.5">Penyebab</th>
                        <th className="px-3 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--rule)]">
                      {kejadianList.map((k) => {
                        const rowKey = `kej-${k.id}`;
                        const confirming = confirmDeleteKey === rowKey;
                        return (
                          <tr key={k.id} className="transition-colors hover:bg-[var(--ground)]/70">
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--muted)]">
                              {k.tanggal}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-[var(--text)]">{k.kecamatan}</div>
                              <div className="truncate max-w-[200px] text-[11.5px] text-[var(--muted)]">
                                {k.alamat || k.kelurahan || "-"}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-[var(--text)]">{k.penyebab}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right">
                              {confirming ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteKejadian(k.id)}
                                    className="rounded px-2 py-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                                  >
                                    Hapus
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(null)}
                                    className="rounded px-1.5 py-0.5 text-[11.5px] text-[var(--muted)] hover:bg-[var(--raised)]"
                                  >
                                    Batal
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(rowKey)}
                                  aria-label={`Hapus kejadian ${k.kecamatan}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {kejadianList.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-3 py-8 text-center text-[12.5px] text-[var(--muted)]">
                            Belum ada data kejadian pada filter aktif.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === "pos" && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Form Pos Damkar */}
              <form
                onSubmit={handleCreatePos}
                className="space-y-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4 lg:col-span-5"
              >
                <div className="border-b border-[var(--rule)] pb-2.5">
                  <h3 className="text-[13.5px] font-semibold text-[var(--text)]">Tambah pos damkar</h3>
                  <p className="text-[11.5px] text-[var(--muted)]">
                    Titik pos otomatis dihitung dalam jangkauan layanan.
                  </p>
                </div>

                <div>
                  <label htmlFor="pos-nama" className={LABEL_CLASS}>
                    Nama pos
                  </label>
                  <input
                    id="pos-nama"
                    type="text"
                    required
                    value={posForm.nama_pos}
                    onChange={(e) => setPosForm({ ...posForm, nama_pos: e.target.value })}
                    placeholder="Contoh: Posko Siaga Labuhan Ratu"
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label htmlFor="pos-kecamatan" className={LABEL_CLASS}>
                    Kecamatan
                  </label>
                  <select
                    id="pos-kecamatan"
                    value={posForm.kecamatan}
                    onChange={(e) => setPosForm({ ...posForm, kecamatan: e.target.value })}
                    className={SELECT_CLASS}
                  >
                    {kecamatanNames.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-[8px] border border-[var(--border)] bg-[var(--ground)] p-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-[var(--text)]">Koordinat lokasi pos</span>
                    <button
                      type="button"
                      onClick={() => onRequestPickCoord("pos_damkar")}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[11.5px] font-medium text-[var(--text)] transition-colors hover:border-[var(--control)] hover:bg-[var(--raised)]"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Pilih di peta
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      aria-label="Latitude pos damkar"
                      type="number"
                      step="any"
                      required
                      value={posForm.lat}
                      onChange={(e) => setPosForm({ ...posForm, lat: e.target.value })}
                      placeholder="Latitude"
                      className="tabular-nums h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)]/60 focus:border-[var(--text)] focus:outline-none"
                    />
                    <input
                      aria-label="Longitude pos damkar"
                      type="number"
                      step="any"
                      required
                      value={posForm.lon}
                      onChange={(e) => setPosForm({ ...posForm, lon: e.target.value })}
                      placeholder="Longitude"
                      className="tabular-nums h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)]/60 focus:border-[var(--text)] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="pos-alamat" className={LABEL_CLASS}>
                    Alamat lengkap
                  </label>
                  <input
                    id="pos-alamat"
                    type="text"
                    value={posForm.alamat}
                    onChange={(e) => setPosForm({ ...posForm, alamat: e.target.value })}
                    placeholder="Jl. ..."
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="pos-armada" className={LABEL_CLASS}>
                      Jumlah armada
                    </label>
                    <input
                      id="pos-armada"
                      type="number"
                      min={1}
                      value={posForm.jumlah_armada}
                      onChange={(e) => setPosForm({ ...posForm, jumlah_armada: e.target.value })}
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="pos-air" className={LABEL_CLASS}>
                      Kapasitas air (L)
                    </label>
                    <input
                      id="pos-air"
                      type="number"
                      min={1000}
                      step={500}
                      value={posForm.kapasitas_air_liter}
                      onChange={(e) => setPosForm({ ...posForm, kapasitas_air_liter: e.target.value })}
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--text)] px-3 text-[13px] font-medium text-white transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.99] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4" />
                  Simpan pos damkar
                </button>
              </form>

              {/* Tabel Pos Damkar */}
              <div className="flex flex-col space-y-3 lg:col-span-7">
                {simulationStations.length > 0 && (
                  <div className="rounded-[10px] border border-[#1b6c80]/30 bg-[#1b6c80]/5 p-3">
                    <div className="mb-2 text-[12px] font-semibold text-[#1b6c80]">
                      Pos simulasi aktif ({simulationStations.length})
                    </div>
                    <div className="space-y-1.5">
                      {simulationStations.map((sim) => (
                        <div
                          key={sim.id}
                          className="flex items-center justify-between gap-2 rounded-[7px] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[12px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[var(--text)]">{sim.nama_pos}</span>{" "}
                            <span className="tabular-nums text-[11px] text-[var(--muted)]">
                              ({sim.lat.toFixed(4)}, {sim.lon.toFixed(4)})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onSaveSimStation(sim)}
                            className="shrink-0 rounded-[6px] bg-[#1b6c80] px-2.5 py-1 text-[11.5px] font-medium text-white hover:opacity-90"
                          >
                            Simpan permanen
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-baseline justify-between">
                  <h3 className="text-[13.5px] font-semibold text-[var(--text)]">Daftar pos damkar</h3>
                  <span className="tabular-nums text-[12px] text-[var(--muted)]">{posList.length} pos</span>
                </div>

                <div className="max-h-[450px] flex-1 overflow-y-auto rounded-[10px] border border-[var(--border)]">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead className="sticky top-0 bg-[var(--surface)]">
                      <tr className="border-b border-[var(--border)] text-left text-[11.5px] font-medium text-[var(--muted)]">
                        <th className="px-3 py-2.5">Nama pos</th>
                        <th className="px-3 py-2.5">Kecamatan</th>
                        <th className="px-3 py-2.5 text-right">Armada</th>
                        <th className="px-3 py-2.5 text-center">Aktif</th>
                        <th className="px-3 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--rule)]">
                      {posList.map((p) => {
                        const rowKey = `pos-${p.id}`;
                        const confirming = confirmDeleteKey === rowKey;
                        const active = p.status_aktif === 1;
                        return (
                          <tr key={p.id} className="transition-colors hover:bg-[var(--ground)]/70">
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-[var(--text)]">{p.nama_pos}</div>
                              <div className="truncate max-w-[190px] text-[11.5px] text-[var(--muted)]">
                                {p.alamat || "-"}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-[var(--text)]">{p.kecamatan}</td>
                            <td className="tabular-nums px-3 py-2.5 text-right font-medium text-[var(--text)]">
                              {p.jumlah_armada}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={active}
                                aria-label={`Status aktif ${p.nama_pos}`}
                                onClick={async () => {
                                  await api.updatePosDamkar(p.id, { status_aktif: active ? 0 : 1 });
                                  await onDataChanged();
                                }}
                                className={`relative inline-flex h-[18px] w-[32px] items-center rounded-full transition-colors duration-150 ${
                                  active ? "bg-[var(--text)]" : "bg-[var(--control)]"
                                }`}
                              >
                                <span
                                  className={`inline-block h-[14px] w-[14px] rounded-full bg-[var(--surface)] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                    active ? "translate-x-[16px]" : "translate-x-[2px]"
                                  }`}
                                />
                              </button>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right">
                              {confirming ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePos(p.id)}
                                    className="rounded px-2 py-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                                  >
                                    Hapus
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(null)}
                                    className="rounded px-1.5 py-0.5 text-[11.5px] text-[var(--muted)] hover:bg-[var(--raised)]"
                                  >
                                    Batal
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(rowKey)}
                                  aria-label={`Hapus ${p.nama_pos}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {posList.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-3 py-8 text-center text-[12.5px] text-[var(--muted)]">
                            Belum ada data pos damkar.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === "akun" && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setStatusMsg(null);
                setErrorMsg(null);
                if (pwdForm.next.length < 6) {
                  setErrorMsg("Password baru minimal 6 karakter.");
                  return;
                }
                if (pwdForm.next !== pwdForm.confirm) {
                  setErrorMsg("Konfirmasi password baru tidak cocok.");
                  return;
                }
                setSubmitting(true);
                try {
                  await api.changePassword(pwdForm.current, pwdForm.next);
                  setPwdForm({ current: "", next: "", confirm: "" });
                  notify("Password admin berhasil diperbarui.");
                } catch (err) {
                  fail(err);
                } finally {
                  setSubmitting(false);
                }
              }}
              className="mx-auto max-w-md space-y-3 rounded-[10px] border border-[var(--border)] bg-[var(--ground)]/45 p-4"
            >
              <div>
                <h3 className="text-[13.5px] font-semibold text-[var(--text)]">Keamanan Akun Admin</h3>
                <p className="mt-0.5 text-[12px] text-[var(--muted)]">
                  Sedang masuk sebagai <strong className="text-[var(--text)]">{adminUsername || "admin"}</strong>.
                </p>
              </div>

              <div>
                <label htmlFor="pwd-current" className={LABEL_CLASS}>
                  Password saat ini
                </label>
                <input
                  id="pwd-current"
                  type="password"
                  required
                  value={pwdForm.current}
                  onChange={(e) => setPwdForm({ ...pwdForm, current: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label htmlFor="pwd-next" className={LABEL_CLASS}>
                  Password baru (min. 6 karakter)
                </label>
                <input
                  id="pwd-next"
                  type="password"
                  required
                  minLength={6}
                  value={pwdForm.next}
                  onChange={(e) => setPwdForm({ ...pwdForm, next: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label htmlFor="pwd-confirm" className={LABEL_CLASS}>
                  Ulangi password baru
                </label>
                <input
                  id="pwd-confirm"
                  type="password"
                  required
                  minLength={6}
                  value={pwdForm.confirm}
                  onChange={(e) => setPwdForm({ ...pwdForm, confirm: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-9 w-full items-center justify-center rounded-[var(--radius-control)] bg-[var(--accent)] px-3 text-[13px] font-medium text-white transition-[filter,transform] hover:brightness-95 active:scale-[0.99] disabled:opacity-55"
              >
                {submitting ? "Menyimpan..." : "Perbarui password"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
