const SYNC_ENDPOINT = "https://script.google.com/macros/s/AKfycbw0NQ16LHofsWVd2NYDX9lTmSrOZ6AHv7qqCbMoB35wfLSeu7YYfHKcSQezOl0QGhpBwg/exec";

// Baris awal Form Cek Alat
const DEFAULT_ALAT = [
  { jenis_alat: "GPS Geodetic", merk: "", kode_alat: "", no_seri: "G1/SN1826723", jumlah: "1", kelengkapan: "", keterangan: "" },
  { jenis_alat: "Tripod", merk: "", kode_alat: "", no_seri: "", jumlah: "1", kelengkapan: "", keterangan: "" },
  { jenis_alat: "Bipod", merk: "", kode_alat: "", no_seri: "", jumlah: "1", kelengkapan: "", keterangan: "" }
];

// IndexedDB Setup
const DB_NAME = "QuickLogDB";
const DB_VERSION = 1;
const STORE_NAME = "sesi_pengukuran";

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "sesi_id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSesi(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllSesi() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const rows = req.result || [];
      rows.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

// Kompresi Foto
function compressImage(file, maxWidth = 1400, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// UI & State
const loginSection = document.getElementById("loginSection");
const formSection = document.getElementById("formSection");
const kruInput = document.getElementById("kruInput");
const pinInput = document.getElementById("pinInput");
const btnLogin = document.getElementById("btnLogin");
const kruInfo = document.getElementById("kruInfo");
const btnLogout = document.getElementById("btnLogout");
const netBadge = document.getElementById("netBadge");
const titikContainer = document.getElementById("titikContainer");
const queueList = document.getElementById("queueList");
const btnSync = document.getElementById("btnSync");
const syncSpinner = document.getElementById("syncSpinner");

const alatLookupStatus = document.getElementById("alatLookupStatus");
const scannerModal = document.getElementById("scannerModal");
const btnScanAlat = document.getElementById("btnScanAlat");
const btnTutupScanner = document.getElementById("btnTutupScanner");

const dailyFotoInput = document.getElementById("dailyFoto");
const dailyFotoPreview = document.getElementById("dailyFotoPreview");
const dailyFotoMeta = document.getElementById("dailyFotoMeta");
const dailyFotoWarn = document.getElementById("dailyFotoWarn");

let activeKru = null;
let titikCounter = 0;
let isSyncing = false;
let isLoggingIn = false;
let dailyFotoBase64 = "";
let dailyFotoLastModifiedStr = "";

let html5QrScanner = null;
let scannerTargetRow = null;
let isScanningBusy = false;

function getTodayStr() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getCurrentTimeStr() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatDateFromMs(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function updateNetworkBadge() {
  const online = navigator.onLine;
  netBadge.textContent = online ? "Online" : "Offline";
  netBadge.className = `badge ${online ? "online" : "offline"}`;
}

function switchTab(tabName) {
  document.getElementById("tabPengukuran").classList.toggle("active", tabName === "pengukuran");
  document.getElementById("tabCekAlat").classList.toggle("active", tabName === "alat");
  document.getElementById("tabDailyReport").classList.toggle("active", tabName === "daily");

  document.getElementById("panelPengukuran").classList.toggle("hidden", tabName !== "pengukuran");
  document.getElementById("panelCekAlat").classList.toggle("hidden", tabName !== "alat");
  document.getElementById("panelDailyReport").classList.toggle("hidden", tabName !== "daily");

  if (tabName !== "alat") {
    closeScannerModal();
  }
}

function setActiveKru(kru) {
  activeKru = kru;
  if (kru) {
    localStorage.setItem("active_kru", JSON.stringify(kru));
    kruInfo.textContent = `${kru.kru_id} (${kru.nama})`;
    btnLogout.classList.remove("hidden");
    loginSection.classList.add("hidden");
    formSection.classList.remove("hidden");

    const today = getTodayStr();
    if (!document.getElementById("tanggal").value) {
      document.getElementById("tanggal").value = today;
    }
    if (!document.getElementById("alatTanggal").value) {
      document.getElementById("alatTanggal").value = today;
    }
    document.getElementById("alatNama").value = kru.nama;

    if (!document.getElementById("dailyTanggal").value) {
      document.getElementById("dailyTanggal").value = today;
    }
    if (!document.getElementById("dailyJam").value) {
      document.getElementById("dailyJam").value = getCurrentTimeStr();
    }

    if (titikContainer.children.length === 0) {
      addTitikRow();
    }
    if (document.getElementById("alatTableBody").children.length === 0) {
      renderDefaultAlatRows();
    }
    renderQueue();
  } else {
    closeScannerModal();
    localStorage.removeItem("active_kru");
    kruInfo.textContent = "Belum login";
    btnLogout.classList.add("hidden");
    loginSection.classList.remove("hidden");
    formSection.classList.add("hidden");
  }
}

function addTitikRow() {
  titikCounter += 1;
  const idx = titikCounter;
  const div = document.createElement("div");
  div.className = "titik-box";
  div.dataset.titikId = idx;
  div.innerHTML = `
    <div class="titik-head">
      <strong>Titik #${idx}</strong>
      <button type="button" class="btn btn-danger btn-remove-titik">Hapus</button>
    </div>
    <div class="grid-2">
      <div>
        <label>Nama Titik</label>
        <input type="text" class="t-nama" placeholder="Contoh: BM-01 / CP-A" required />
      </div>
      <div>
        <label>Metode</label>
        <select class="t-metode">
          <option value="RTK">RTK</option>
          <option value="Statik">Statik</option>
          <option value="GPS Handheld">GPS Handheld</option>
        </select>
      </div>
    </div>
    <div class="grid-3" style="margin-top: 8px;">
      <div>
        <label>Jarak</label>
        <input type="text" inputmode="decimal" class="t-jarak" placeholder="m" />
      </div>
      <div>
        <label>Sudut</label>
        <input type="text" inputmode="decimal" class="t-sudut" placeholder="deg / gon" />
      </div>
      <div>
        <label>TP</label>
        <input type="text" inputmode="decimal" class="t-tp" placeholder="Target/Prism" />
      </div>
    </div>
    <div class="grid-2" style="margin-top: 8px;">
      <div>
        <label>Easting (m)</label>
        <input type="text" inputmode="decimal" class="t-easting" placeholder="Koordinat X" />
      </div>
      <div>
        <label>Northing (m)</label>
        <input type="text" inputmode="decimal" class="t-northing" placeholder="Koordinat Y" />
      </div>
    </div>
    <div style="margin-top: 8px;">
      <label>Foto Per Titik</label>
      <input type="file" accept="image/*" capture="environment" class="t-foto" />
      <img class="preview-img hidden" alt="Preview foto titik" />
    </div>
    <div style="margin-top: 8px;">
      <label>Keterangan</label>
      <input type="text" class="t-ket" placeholder="Catatan kondisi patok/lokasi" />
    </div>
  `;

  const fileInput = div.querySelector(".t-foto");
  const imgPreview = div.querySelector(".preview-img");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) {
      div.dataset.fotoBase64 = "";
      imgPreview.classList.add("hidden");
      return;
    }
    const compressed = await compressImage(file, 1280, 0.72);
    div.dataset.fotoBase64 = compressed;
    imgPreview.src = compressed;
    imgPreview.classList.remove("hidden");
  });

  div.querySelector(".btn-remove-titik").addEventListener("click", () => {
    if (titikContainer.children.length > 1) {
      div.remove();
    } else {
      alert("Minimal harus ada 1 baris titik.");
    }
  });

  titikContainer.appendChild(div);
}

function renderDefaultAlatRows() {
  const tbody = document.getElementById("alatTableBody");
  tbody.innerHTML = "";
  DEFAULT_ALAT.forEach((item) => addAlatRow(item));
}

function addAlatRow(data = {}) {
  const tbody = document.getElementById("alatTableBody");
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td class="row-no" style="text-align:center;"></td>
    <td data-label="Jenis Alat"><input type="text" class="inp-jenis" value="${escapeAttr(data.jenis_alat || "")}" placeholder="Jenis alat" /></td>
    <td data-label="Merk"><input type="text" class="inp-merk" value="${escapeAttr(data.merk || "")}" placeholder="Merk / tipe" /></td>
    <td data-label="Kode Alat"><input type="text" class="inp-kode" value="${escapeAttr(data.kode_alat || "")}" placeholder="Contoh: R1" /></td>
    <td data-label="No. Seri"><input type="text" class="inp-seri" value="${escapeAttr(data.no_seri || data.serial_number || "")}" placeholder="No. Seri" /></td>
    <td data-label="Jumlah"><input type="number" min="1" class="inp-jumlah" value="${escapeAttr(data.jumlah || "1")}" /></td>
    <td data-label="Kelengkapan"><input type="text" class="inp-kelengkapan" value="${escapeAttr(data.kelengkapan || "")}" placeholder="Kelengkapan" /></td>
    <td data-label="Keterangan"><input type="text" class="inp-keterangan" value="${escapeAttr(data.keterangan || "")}" placeholder="Keterangan" /></td>
    <td class="cell-aksi" style="text-align:center;">
      <div class="cell-aksi-wrap">
        <button type="button" class="btn btn-scan-sm btn-scan-row" title="Scan untuk baris ini">Scan</button>
        <button type="button" class="btn btn-danger btn-del-row">Hapus</button>
      </div>
    </td>
  `;

  const kodeInput = tr.querySelector(".inp-kode");
  const seriInput = tr.querySelector(".inp-seri");

  kodeInput.addEventListener("change", () => {
    const val = kodeInput.value.trim();
    if (val) applyMasterLookupToRow(tr, val, { overwriteExisting: false });
  });

  seriInput.addEventListener("change", () => {
    const val = seriInput.value.trim();
    if (val && !kodeInput.value.trim()) {
      applyMasterLookupToRow(tr, val, { overwriteExisting: false });
    }
  });

  tr.querySelector(".btn-scan-row").addEventListener("click", () => {
    openScannerModal(tr);
  });

  tr.querySelector(".btn-del-row").addEventListener("click", () => {
    tr.remove();
    refreshAlatRowNumbers();
  });

  tbody.appendChild(tr);
  refreshAlatRowNumbers();
  return tr;
}

async function applyMasterLookupToRow(tr, kode, { overwriteExisting = false } = {}) {
  const cleanKode = String(kode || "").trim();
  if (!cleanKode || !tr) return;

  const jenisEl = tr.querySelector(".inp-jenis");
  const merkEl = tr.querySelector(".inp-merk");
  const kodeEl = tr.querySelector(".inp-kode");
  const seriEl = tr.querySelector(".inp-seri");
  const kelengkapanEl = tr.querySelector(".inp-kelengkapan");

  if (overwriteExisting || !kodeEl.value.trim()) {
    kodeEl.value = cleanKode;
  }

  if (!navigator.onLine) {
    if (alatLookupStatus) {
      alatLookupStatus.textContent = `Offline: kode "${cleanKode}" terisi, silakan lengkapi manual.`;
    }
    return;
  }

  try {
    if (alatLookupStatus) {
      alatLookupStatus.textContent = `Mencari "${cleanKode}" di Master Alat...`;
    }
    const result = await fetchMasterAlat(cleanKode);
    if (result && result.ok && result.found) {
      const kodeHasil = result.id_alat || result.kode_alat || cleanKode;
      const seriHasil = result.no_seri || result.serial_number || "";

      if (kodeHasil && (overwriteExisting || !kodeEl.value.trim())) {
        kodeEl.value = kodeHasil;
      }
      if (seriHasil && (overwriteExisting || !seriEl.value.trim())) {
        seriEl.value = seriHasil;
      }
      if (result.jenis_alat && (overwriteExisting || !jenisEl.value.trim())) {
        jenisEl.value = result.jenis_alat;
      }
      if (result.merk && (overwriteExisting || !merkEl.value.trim())) {
        merkEl.value = result.merk;
      }
      if (result.kelengkapan && (overwriteExisting || !kelengkapanEl.value.trim())) {
        kelengkapanEl.value = result.kelengkapan;
      }
      if (alatLookupStatus) {
        alatLookupStatus.textContent = `Auto-fill sukses: ${result.jenis_alat || "-"} | ${result.merk || "-"} | Kode: ${kodeEl.value} | No. Seri: ${seriEl.value || "-"}`;
      }
    } else if (alatLookupStatus) {
      alatLookupStatus.textContent = `Kode "${cleanKode}" belum terdaftar di Master Alat. Silakan lengkapi manual.`;
    }
  } catch (err) {
    console.warn("Lookup master alat gagal:", err);
    if (alatLookupStatus) {
      alatLookupStatus.textContent = `Gagal cek Master Alat untuk "${cleanKode}". Tetap bisa diisi manual.`;
    }
  }
}

function refreshAlatRowNumbers() {
  const rows = document.querySelectorAll("#alatTableBody tr");
  rows.forEach((tr, idx) => {
    tr.querySelector(".row-no").textContent = String(idx + 1);
  });
}

async function fetchMasterAlat(kode) {
  if (!SYNC_ENDPOINT || !navigator.onLine) {
    return { ok: false, found: false, offline: !navigator.onLine };
  }
  const res = await fetch(SYNC_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({
      action: "lookup_alat",
      kode: String(kode || "").trim()
    })
  });
  return res.json();
}

async function applyMasterLookupToRow(tr, kode, { overwriteExisting = false } = {}) {
  const cleanKode = String(kode || "").trim();
  if (!cleanKode || !tr) return;

  const jenisEl = tr.querySelector(".inp-jenis");
  const merkEl = tr.querySelector(".inp-merk");
  const kodeEl = tr.querySelector(".inp-kode");
  const kelengkapanEl = tr.querySelector(".inp-kelengkapan");

  if (overwriteExisting || !kodeEl.value.trim()) {
    kodeEl.value = cleanKode;
  }

  if (!navigator.onLine) {
    if (alatLookupStatus) {
      alatLookupStatus.textContent = `Offline: kode "${cleanKode}" tersimpan di form, silakan isi Jenis/Merk/Kelengkapan manual.`;
    }
    return;
  }

  try {
    if (alatLookupStatus) {
      alatLookupStatus.textContent = `Mencari kode "${cleanKode}" di Master Alat...`;
    }
    const result = await fetchMasterAlat(cleanKode);
    if (result && result.ok && result.found) {
      if (result.kode_alat || result.no_seri) {
        kodeEl.value = result.kode_alat || result.no_seri;
      }
      if (result.jenis_alat && (overwriteExisting || !jenisEl.value.trim())) {
        jenisEl.value = result.jenis_alat;
      }
      if (result.merk && (overwriteExisting || !merkEl.value.trim())) {
        merkEl.value = result.merk;
      }
      if (result.kelengkapan && (overwriteExisting || !kelengkapanEl.value.trim())) {
        kelengkapanEl.value = result.kelengkapan;
      }
      if (alatLookupStatus) {
        alatLookupStatus.textContent = `Ditemukan di Master Alat: ${result.jenis_alat || ""} ${result.merk ? "(" + result.merk + ")" : ""} — ${kodeEl.value}`;
      }
    } else if (alatLookupStatus) {
      alatLookupStatus.textContent = `Kode "${cleanKode}" belum terdaftar di Master Alat. Silakan lengkapi manual.`;
    }
  } catch (err) {
    console.warn("Lookup master alat gagal:", err);
    if (alatLookupStatus) {
      alatLookupStatus.textContent = `Gagal cek Master Alat untuk "${cleanKode}". Tetap bisa diisi manual.`;
    }
  }
}

function findReusableAlatRow() {
  const rows = [...document.querySelectorAll("#alatTableBody tr")];
  return rows.find((tr) => {
    const jenis = tr.querySelector(".inp-jenis").value.trim();
    const merk = tr.querySelector(".inp-merk").value.trim();
    const kode = tr.querySelector(".inp-kode").value.trim();
    const kelengkapan = tr.querySelector(".inp-kelengkapan").value.trim();
    const ket = tr.querySelector(".inp-keterangan").value.trim();
    return !jenis && !merk && !kode && !kelengkapan && !ket;
  }) || null;
}

async function openScannerModal(targetRow = null) {
  if (typeof Html5Qrcode === "undefined") {
    alert("Library scanner belum termuat. Silakan isi No. Seri / Kode Alat secara manual.");
    return;
  }

  await closeScannerModal();
  scannerTargetRow = targetRow;
  isScanningBusy = false;
  scannerModal.classList.remove("hidden");

  try {
    const formats = typeof Html5QrcodeSupportedFormats !== "undefined"
      ? [Html5QrcodeSupportedFormats.QR_CODE, Html5QrcodeSupportedFormats.CODE_128, Html5QrcodeSupportedFormats.CODE_39]
      : undefined;

    html5QrScanner = new Html5Qrcode(
      "qrReader",
      formats ? { formatsToSupport: formats, verbose: false } : { verbose: false }
    );

    await html5QrScanner.start(
      { facingMode: { ideal: "environment" } },
      {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
          const boxSize = Math.max(220, Math.min(340, Math.floor(minEdge * 0.82)));
          return { width: boxSize, height: boxSize };
        },
        videoConstraints: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      },
      async (decodedText) => {
        if (isScanningBusy) return;
        isScanningBusy = true;
        const scannedCode = String(decodedText || "").trim();
        await closeScannerModal();
        if (!scannedCode) return;

        const row = scannerTargetRow || findReusableAlatRow() || addAlatRow({ jumlah: "1" });
        await applyMasterLookupToRow(row, scannedCode, { overwriteExisting: true });
      },
      () => {}
    );
  } catch (err) {
    console.error("Scanner error:", err);
    await closeScannerModal();
    alert("Kamera tidak dapat diakses atau izin ditolak. Anda tetap bisa mengisi data secara manual.");
  }
}

async function closeScannerModal() {
  scannerModal.classList.add("hidden");
  scannerTargetRow = null;
  if (html5QrScanner) {
    try {
      await html5QrScanner.stop();
      await html5QrScanner.clear();
    } catch (e) {
      // Abaikan jika scanner sudah berhenti
    }
    html5QrScanner = null;
  }
}

btnScanAlat.addEventListener("click", () => openScannerModal(null));
btnTutupScanner.addEventListener("click", closeScannerModal);
scannerModal.addEventListener("click", (e) => {
  if (e.target === scannerModal) {
    closeScannerModal();
  }
});

function checkDailyFotoDateWarning(fileDateStr, reportDateStr) {
  if (!fileDateStr || !reportDateStr) {
    dailyFotoWarn.classList.add("hidden");
    dailyFotoWarn.textContent = "";
    return;
  }
  const fileDay = fileDateStr.slice(0, 10);
  if (fileDay !== reportDateStr) {
    dailyFotoWarn.textContent = `Perhatian: Tanggal file foto (${fileDay}) berbeda dengan tanggal laporan (${reportDateStr}).`;
    dailyFotoWarn.classList.remove("hidden");
  } else {
    dailyFotoWarn.classList.add("hidden");
    dailyFotoWarn.textContent = "";
  }
}

dailyFotoInput.addEventListener("change", async () => {
  const file = dailyFotoInput.files[0];
  if (!file) {
    dailyFotoBase64 = "";
    dailyFotoLastModifiedStr = "";
    dailyFotoPreview.classList.add("hidden");
    dailyFotoMeta.textContent = "Pilih foto hasil aplikasi geotagging dari galeri HP.";
    dailyFotoWarn.classList.add("hidden");
    return;
  }

  dailyFotoLastModifiedStr = formatDateFromMs(file.lastModified);
  dailyFotoMeta.textContent = `File: ${file.name} | Waktu file: ${dailyFotoLastModifiedStr || "-"}`;
  checkDailyFotoDateWarning(dailyFotoLastModifiedStr, document.getElementById("dailyTanggal").value);

  const compressed = await compressImage(file, 1400, 0.78);
  dailyFotoBase64 = compressed;
  dailyFotoPreview.src = compressed;
  dailyFotoPreview.classList.remove("hidden");
});

document.getElementById("dailyTanggal").addEventListener("change", (e) => {
  checkDailyFotoDateWarning(dailyFotoLastModifiedStr, e.target.value);
});

// Login via Input Manual Username (kru_id) + PIN ke Server
async function handleLogin() {
  if (isLoggingIn) return;

  const username = kruInput.value.trim();
  const pin = pinInput.value.trim();
  if (!username || !pin) {
    alert("Masukkan Username dan PIN.");
    return;
  }

  if (!navigator.onLine) {
    alert("Login pertama kali membutuhkan koneksi internet untuk verifikasi Username & PIN.");
    return;
  }

  isLoggingIn = true;
  btnLogin.disabled = true;
  btnLogin.textContent = "Memverifikasi...";

  try {
    const res = await fetch(SYNC_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "login",
        kru_id: username,
        pin: pin
      })
    });
    const result = await res.json();
    if (!result || !result.ok || !result.kru) {
      alert((result && result.error) || "Username atau PIN salah.");
      return;
    }

    pinInput.value = "";
    setActiveKru(result.kru);
  } catch (err) {
    console.error("Login error:", err);
    alert("Gagal terhubung ke server verifikasi. Periksa koneksi internet.");
  } finally {
    isLoggingIn = false;
    btnLogin.disabled = false;
    btnLogin.textContent = "Login";
  }
}

btnLogin.addEventListener("click", handleLogin);
pinInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    handleLogin();
  }
});

btnLogout.addEventListener("click", async () => {
  const items = await getAllSesi();
  const pendingCount = items.filter((i) => i.status_sync !== "SYNCED").length;
  if (pendingCount > 0) {
    const lanjut = confirm(`Masih ada ${pendingCount} data PENDING di antrean. Tetap logout? Data antrean tetap tersimpan di perangkat.`);
    if (!lanjut) return;
  }
  setActiveKru(null);
});

document.getElementById("tabPengukuran").addEventListener("click", () => switchTab("pengukuran"));
document.getElementById("tabCekAlat").addEventListener("click", () => switchTab("alat"));
document.getElementById("tabDailyReport").addEventListener("click", () => switchTab("daily"));
document.getElementById("btnAddTitik").addEventListener("click", addTitikRow);
document.getElementById("btnTambahAlat").addEventListener("click", () => addAlatRow());

document.getElementById("surveyForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeKru) return;

  const titikRows = [...titikContainer.querySelectorAll(".titik-box")].map((box, index) => ({
    no: index + 1,
    nama_titik: box.querySelector(".t-nama").value.trim(),
    metode: box.querySelector(".t-metode").value,
    jarak: box.querySelector(".t-jarak").value.trim(),
    sudut: box.querySelector(".t-sudut").value.trim(),
    tp: box.querySelector(".t-tp").value.trim(),
    easting: box.querySelector(".t-easting").value.trim(),
    northing: box.querySelector(".t-northing").value.trim(),
    foto_base64: box.dataset.fotoBase64 || "",
    keterangan: box.querySelector(".t-ket").value.trim()
  }));

  const nowIso = new Date().toISOString();
  const record = {
    sesi_id: `SESI-${Date.now()}-${activeKru.kru_id}`,
    jenis_form: "quick_log",
    kru_id: activeKru.kru_id,
    nama_kru: activeKru.nama,
    tanggal: document.getElementById("tanggal").value,
    site: document.getElementById("site").value.trim(),
    hill: document.getElementById("hill").value.trim(),
    tp_dh: document.getElementById("tpDh").value.trim(),
    base_kode: document.getElementById("baseKode").value.trim(),
    ta: document.getElementById("ta").value.trim(),
    ti: document.getElementById("ti").value.trim(),
    titik: titikRows,
    status_sync: "PENDING",
    created_at: nowIso,
    synced_at: null
  };

  await saveSesi(record);
  titikContainer.innerHTML = "";
  titikCounter = 0;
  addTitikRow();
  alert("Data tersimpan di perangkat (siap di-sync saat ada koneksi).");
  renderQueue();
});

document.getElementById("btnSimpanAlat").addEventListener("click", async () => {
  if (!activeKru) return;

  const nama = document.getElementById("alatNama").value.trim();
  const tanggal = document.getElementById("alatTanggal").value;
  const lokasiPekerjaan = document.getElementById("alatLokasi").value.trim();
  const status = document.getElementById("alatStatus").value;

 const alatList = [...document.querySelectorAll("#alatTableBody tr")]
    .map((tr, idx) => {
      const jenisAlat = tr.querySelector(".inp-jenis").value.trim();
      const merk = tr.querySelector(".inp-merk").value.trim();
      const kodeAlat = tr.querySelector(".inp-kode").value.trim();
      const noSeri = tr.querySelector(".inp-seri").value.trim();

      return {
        no: idx + 1,
        jenis_alat: jenisAlat,
        merk,
        kode_alat: kodeAlat,
        id_alat: kodeAlat,
        no_seri: noSeri,
        serial_number: noSeri,
        jumlah: tr.querySelector(".inp-jumlah").value.trim(),
        kelengkapan: tr.querySelector(".inp-kelengkapan").value.trim(),
        keterangan: tr.querySelector(".inp-keterangan").value.trim()
      };
    })
    .filter((item) => item.jenis_alat || item.merk || item.kode_alat || item.no_seri || item.kelengkapan || item.keterangan);;

  if (alatList.length === 0) {
    alert("Isi minimal satu baris alat.");
    return;
  }

  const nowIso = new Date().toISOString();
  const record = {
    sesi_id: `ALAT-${Date.now()}-${activeKru.kru_id}`,
    jenis_form: "cek_alat",
    kru_id: activeKru.kru_id,
    nama: nama || activeKru.nama,
    nama_kru: activeKru.nama,
    tanggal,
    lokasi_pekerjaan: lokasiPekerjaan,
    status,
    alat: alatList,
    status_sync: "PENDING",
    created_at: nowIso,
    synced_at: null
  };

  await saveSesi(record);
  renderDefaultAlatRows();
  if (alatLookupStatus) {
    alatLookupStatus.textContent = "Bisa scan QR/barcode atau ketik No. Seri / Kode Alat lalu isi manual/otomatis.";
  }
  alert("Data pengecekan alat tersimpan di perangkat.");
  renderQueue();
});

document.getElementById("dailyReportForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeKru) return;

  const tanggal = document.getElementById("dailyTanggal").value;
  const jamClockIn = document.getElementById("dailyJam").value;
  const lokasiKerja = document.getElementById("dailyLokasi").value.trim();
  const pekerjaan = document.getElementById("dailyPekerjaan").value.trim();
  const keterangan = document.getElementById("dailyKeterangan").value.trim();

  if (!dailyFotoBase64) {
    alert("Pilih 1 foto kegiatan geotagging dari galeri terlebih dahulu.");
    return;
  }

  const nowIso = new Date().toISOString();
  const record = {
    sesi_id: `DAILY-${Date.now()}-${activeKru.kru_id}`,
    jenis_form: "daily_report",
    kru_id: activeKru.kru_id,
    nama_kru: activeKru.nama,
    tanggal,
    jam_clock_in: jamClockIn,
    lokasi_kerja: lokasiKerja,
    pekerjaan,
    keterangan,
    tanggal_file_foto: dailyFotoLastModifiedStr,
    foto_base64: dailyFotoBase64,
    status_sync: "PENDING",
    created_at: nowIso,
    synced_at: null
  };

  await saveSesi(record);
  document.getElementById("dailyLokasi").value = "";
  document.getElementById("dailyPekerjaan").value = "";
  document.getElementById("dailyKeterangan").value = "";
  document.getElementById("dailyJam").value = getCurrentTimeStr();
  dailyFotoInput.value = "";
  dailyFotoBase64 = "";
  dailyFotoLastModifiedStr = "";
  dailyFotoPreview.classList.add("hidden");
  dailyFotoMeta.textContent = "Pilih foto hasil aplikasi geotagging dari galeri HP.";
  dailyFotoWarn.classList.add("hidden");

  alert("Daily report tersimpan di perangkat (siap di-sync saat ada koneksi).");
  renderQueue();
});

async function renderQueue() {
  const items = await getAllSesi();
  if (items.length === 0) {
    queueList.innerHTML = `<p style="color:#94a3b8; margin:0;">Belum ada data tersimpan.</p>`;
    return;
  }

  queueList.innerHTML = items
    .map((it) => {
      const statusCls = it.status_sync === "SYNCED" ? "status-synced" : "status-pending";

      if (it.jenis_form === "daily_report") {
        return `
          <div class="queue-item">
            <div>
              <div><strong>${escapeHtml(it.tanggal || "-")}</strong> (${escapeHtml(it.jam_clock_in || "-")}) • Daily Report • ${escapeHtml(it.lokasi_kerja || "-")}</div>
              <div style="color:#94a3b8; font-size:12px;">
                ${escapeHtml(it.kru_id || "")} (${escapeHtml(it.nama_kru || "")}) | ${escapeHtml(it.pekerjaan || "")}
              </div>
            </div>
            <span class="${statusCls}">${escapeHtml(it.status_sync)}</span>
          </div>
        `;
      }

      if (it.jenis_form === "cek_alat") {
        const jmlAlat = Array.isArray(it.alat) ? it.alat.length : 0;
        return `
          <div class="queue-item">
            <div>
              <div><strong>${escapeHtml(it.tanggal || "-")}</strong> • Cek Alat: <strong>${escapeHtml(it.status || "-")}</strong> • ${escapeHtml(it.lokasi_pekerjaan || "Site Sandai")}</div>
              <div style="color:#94a3b8; font-size:12px;">
                ${escapeHtml(it.kru_id || "")} (${escapeHtml(it.nama || it.nama_kru || "")}) | ${jmlAlat} item alat
              </div>
            </div>
            <span class="${statusCls}">${escapeHtml(it.status_sync)}</span>
          </div>
        `;
      }

      const fotoCount = Array.isArray(it.titik) ? it.titik.filter((t) => t.foto_base64).length : 0;
      const titikCount = Array.isArray(it.titik) ? it.titik.length : 0;
      return `
        <div class="queue-item">
          <div>
            <div><strong>${escapeHtml(it.tanggal || "-")}</strong> • ${escapeHtml(it.site || "-")} • Hill: ${escapeHtml(it.hill || "-")}</div>
            <div style="color:#94a3b8; font-size:12px;">
              ${escapeHtml(it.kru_id || "")} (${escapeHtml(it.nama_kru || "")}) | Base: ${escapeHtml(it.base_kode || "-")} | ${titikCount} titik (${fotoCount} foto)
            </div>
          </div>
          <span class="${statusCls}">${escapeHtml(it.status_sync)}</span>
        </div>
      `;
    })
    .join("");
}

btnSync.addEventListener("click", async () => {
  if (isSyncing) return;

  if (!navigator.onLine) {
    alert("Masih offline. Sambungkan ke internet/Wi-Fi dulu untuk sync.");
    return;
  }
  if (!SYNC_ENDPOINT) {
    alert("SYNC_ENDPOINT belum diisi. Sementara data aman di IndexedDB dan bisa di-Export JSON.");
    return;
  }

  isSyncing = true;
  btnSync.disabled = true;
  if (syncSpinner) syncSpinner.style.display = "inline-block";

  try {
    const items = await getAllSesi();
    const pending = items.filter((i) => i.status_sync !== "SYNCED");
    if (pending.length === 0) {
      alert("Semua data sudah tersinkronisasi.");
      return;
    }

    for (const item of pending) {
      const res = await fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(item)
      });
      if (res.ok) {
        item.status_sync = "SYNCED";
        item.synced_at = new Date().toISOString();
        await saveSesi(item);
      }
    }
    await renderQueue();
    alert("Proses sync selesai.");
  } catch (err) {
    console.error("Sync error:", err);
    alert("Terjadi kendala saat sync. Coba lagi saat koneksi stabil.");
  } finally {
    isSyncing = false;
    btnSync.disabled = false;
    if (syncSpinner) syncSpinner.style.display = "none";
  }
});

document.getElementById("btnExportJson").addEventListener("click", async () => {
  const items = await getAllSesi();
  const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `integrated-monitoring-survey-${getTodayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return escapeHtml(str);
}

// Init
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
window.addEventListener("online", updateNetworkBadge);
window.addEventListener("offline", updateNetworkBadge);
updateNetworkBadge();

const savedKru = localStorage.getItem("active_kru");
if (savedKru) {
  try {
    setActiveKru(JSON.parse(savedKru));
  } catch (e) {
    localStorage.removeItem("active_kru");
  }
}
