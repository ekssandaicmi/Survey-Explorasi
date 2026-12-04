const SYNC_ENDPOINT = "https://script.google.com/macros/s/AKfycbw0NQ16LHofsWVd2NYDX9lTmSrOZ6AHv7qqCbMoB35wfLSeu7YYfHKcSQezOl0QGhpBwg/exec";

// 1. Konfigurasi 6 Kru (silakan sesuaikan ID, Nama, dan PIN)
const KRU_LIST = [
  { kru_id: "Jeri", nama: "Jeri", pin: "0057" },
  { kru_id: "Herliansyah", nama: "Herli", pin: "0194" },
  { kru_id: "Hariyadi", nama: "Hariyadi", pin: "0213" },
  { kru_id: "Asram", nama: "Asram", pin: "0212" },
  { kru_id: "Dimas", nama: "Dimas", pin: "1057" },
  { kru_id: "KRU-06", nama: "Kru 6", pin: "1006" }
];

const DEFAULT_ALAT = [
  { jenis_alat: "GPS Geodetic", kode_alat: "G1/SN1826723", jumlah: "1", kelengkapan: "", keterangan: "" },
  { jenis_alat: "Tripod", kode_alat: "", jumlah: "1", kelengkapan: "", keterangan: "" },
  { jenis_alat: "Bipod", kode_alat: "", jumlah: "1", kelengkapan: "", keterangan: "" }
];

let activeKru = null;
let isSyncing = false;
let db = null;

document.addEventListener("DOMContentLoaded", async () => {
  db = await bukaDb();
  initKruSelect();
  setDefaultAlatDate();
  renderDefaultAlatRows();
  bindEvents();
  updateNetBadge();
  restoreSession();
  await renderQueue();
});

function bukaDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("QuickLogDB", 1);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains("antrean")) {
        database.createObjectStore("antrean", { keyPath: "id_sesi" });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

function initKruSelect() {
  const sel = document.getElementById("selectKru");
  sel.innerHTML = KRU_LIST.map(
    (k) => `<option value="${k.kru_id}">${k.kru_id} — ${k.nama}</option>`
  ).join("");
}

function setDefaultAlatDate() {
  const tglInput = document.getElementById("alatTanggal");
  if (tglInput && !tglInput.value) {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, "0");
    const dd = String(today.getDate()).padStart(2, "0");
    tglInput.value = `${yyyy}-${mm}-${dd}`;
  }
}

function bindEvents() {
  document.getElementById("btnLogin").addEventListener("click", handleLogin);
  document.getElementById("btnGantiKru").addEventListener("click", handleLogout);

  document.getElementById("tabPengukuran").addEventListener("click", () => switchTab("pengukuran"));
  document.getElementById("tabCekAlat").addEventListener("click", () => switchTab("alat"));

  document.getElementById("btnTambahAlat").addEventListener("click", () => addAlatRow());
  document.getElementById("btnSimpanAlat").addEventListener("click", handleSimpanCekAlat);
  document.getElementById("btnSync").addEventListener("click", jalankanSyncAntrean);

  window.addEventListener("online", updateNetBadge);
  window.addEventListener("offline", updateNetBadge);
}

function updateNetBadge() {
  const badge = document.getElementById("netBadge");
  if (!badge) return;
  if (navigator.onLine) {
    badge.textContent = "Online";
    badge.style.background = "#dcfce7";
    badge.style.color = "#166534";
  } else {
    badge.textContent = "Offline";
    badge.style.background = "#fef3c7";
    badge.style.color = "#92400e";
  }
}

function handleLogin() {
  const kruId = document.getElementById("selectKru").value;
  const pin = document.getElementById("inputPin").value.trim();
  const found = KRU_LIST.find((k) => k.kru_id === kruId && k.pin === pin);

  if (!found) {
    alert("PIN kru salah.");
    return;
  }

  activeKru = found;
  sessionStorage.setItem("activeKru", JSON.stringify(found));
  document.getElementById("alatNama").value = found.nama;
  showLoggedInUI();
}

function restoreSession() {
  const saved = sessionStorage.getItem("activeKru");
  if (!saved) return;
  try {
    activeKru = JSON.parse(saved);
    if (activeKru && activeKru.kru_id) {
      document.getElementById("alatNama").value = activeKru.nama || "";
      showLoggedInUI();
    }
  } catch (e) {
    activeKru = null;
  }
}

function handleLogout() {
  activeKru = null;
  sessionStorage.removeItem("activeKru");
  document.getElementById("inputPin").value = "";
  document.getElementById("loginSection").style.display = "block";
  document.getElementById("appSection").style.display = "none";
  document.getElementById("btnGantiKru").style.display = "none";
  document.getElementById("kruBadge").textContent = "Belum login";
}

function showLoggedInUI() {
  document.getElementById("loginSection").style.display = "none";
  document.getElementById("appSection").style.display = "block";
  document.getElementById("btnGantiKru").style.display = "inline-block";
  document.getElementById("kruBadge").textContent = `${activeKru.kru_id} (${activeKru.nama})`;
}

function switchTab(tabName) {
  const isAlat = tabName === "alat";
  document.getElementById("tabPengukuran").classList.toggle("active", !isAlat);
  document.getElementById("tabCekAlat").classList.toggle("active", isAlat);
  document.getElementById("panelPengukuran").style.display = isAlat ? "none" : "block";
  document.getElementById("panelCekAlat").style.display = isAlat ? "block" : "none";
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
    <td><input type="text" class="inp-jenis" value="${escapeAttr(data.jenis_alat || "")}" placeholder="Jenis alat" /></td>
    <td><input type="text" class="inp-kode" value="${escapeAttr(data.kode_alat || "")}" placeholder="No. Seri / Kode" /></td>
    <td><input type="number" min="1" class="inp-jumlah" value="${escapeAttr(data.jumlah || "1")}" /></td>
    <td><input type="text" class="inp-kelengkapan" value="${escapeAttr(data.kelengkapan || "")}" placeholder="Kelengkapan" /></td>
    <td><input type="text" class="inp-keterangan" value="${escapeAttr(data.keterangan || "")}" placeholder="Keterangan" /></td>
    <td style="text-align:center;"><button type="button" class="btn-danger btn-del-row">X</button></td>
  `;
  tr.querySelector(".btn-del-row").addEventListener("click", () => {
    tr.remove();
    refreshRowNumbers();
  });
  tbody.appendChild(tr);
  refreshRowNumbers();
}

function refreshRowNumbers() {
  const rows = document.querySelectorAll("#alatTableBody tr");
  rows.forEach((tr, idx) => {
    tr.querySelector(".row-no").textContent = String(idx + 1);
  });
}

async function handleSimpanCekAlat() {
  if (!activeKru) return;

  const nama = document.getElementById("alatNama").value.trim();
  const tanggal = document.getElementById("alatTanggal").value;
  const lokasiPekerjaan = document.getElementById("alatLokasi").value.trim();
  const status = document.getElementById("alatStatus").value;

  const rows = Array.from(document.querySelectorAll("#alatTableBody tr"));
  const alatList = rows
    .map((tr, idx) => ({
      no: idx + 1,
      jenis_alat: tr.querySelector(".inp-jenis").value.trim(),
      kode_alat: tr.querySelector(".inp-kode").value.trim(),
      jumlah: tr.querySelector(".inp-jumlah").value.trim(),
      kelengkapan: tr.querySelector(".inp-kelengkapan").value.trim(),
      keterangan: tr.querySelector(".inp-keterangan").value.trim()
    }))
    .filter((item) => item.jenis_alat || item.kode_alat || item.kelengkapan || item.keterangan);

  if (alatList.length === 0) {
    alert("Isi minimal satu baris alat.");
    return;
  }

  const record = {
    id_sesi: "ALAT-" + Date.now(),
    jenis_form: "cek_alat",
    kru_id: activeKru.kru_id,
    nama: nama || activeKru.nama,
    tanggal,
    lokasi_pekerjaan: lokasiPekerjaan,
    status,
    alat: alatList,
    sync_status: "PENDING"
  };

  await simpanKeAntrean(record);
  renderDefaultAlatRows();
  await renderQueue();
}

function simpanKeAntrean(record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("antrean", "readwrite");
    tx.objectStore("antrean").put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

function ambilSemuaAntrean() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("antrean", "readonly");
    const req = tx.objectStore("antrean").getAll();
    req.onsuccess = (e) => resolve(e.target.result || []);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function renderQueue() {
  const listEl = document.getElementById("queueList");
  const items = await ambilSemuaAntrean();
  items.sort((a, b) => String(b.id_sesi).localeCompare(String(a.id_sesi)));

  if (items.length === 0) {
    listEl.innerHTML = `<div style="color:#64748b; font-size:13px;">Belum ada data antrean.</div>`;
    return;
  }

  listEl.innerHTML = items
    .map((item) => {
      const isAlat = item.jenis_form === "cek_alat";
      const judul = isAlat
        ? `${escapeHtml(item.tanggal || "")} • ${escapeHtml(item.lokasi_pekerjaan || "Site Sandai")} • <strong>${escapeHtml(item.status || "")}</strong>`
        : `${escapeHtml(item.id_sesi)} • Pengukuran`;
      const sub = isAlat
        ? `${escapeHtml(item.kru_id || "")} (${escapeHtml(item.nama || "")}) | ${item.alat ? item.alat.length : 0} item alat`
        : escapeHtml(item.kru_id || "");
      const badgeClass = item.sync_status === "SYNCED" ? "status-synced" : "status-pending";
      const badgeText = item.sync_status === "SYNCED" ? "SYNCED" : "PENDING";

      return `
        <div class="queue-item">
          <div>
            <div style="font-size:14px;">${judul}</div>
            <div style="font-size:12px; color:#475569;">${sub}</div>
          </div>
          <span class="${badgeClass}">${badgeText}</span>
        </div>
      `;
    })
    .join("");
}

async function jalankanSyncAntrean() {
  if (isSyncing) return;
  if (!navigator.onLine) {
    alert("Tidak ada koneksi internet.");
    return;
  }

  isSyncing = true;
  const btnSync = document.getElementById("btnSync");
  const spinner = document.getElementById("syncSpinner");
  if (btnSync) btnSync.disabled = true;
  if (spinner) spinner.style.display = "inline-block";

  try {
    const items = await ambilSemuaAntrean();
    const pendingItems = items.filter((item) => item.sync_status !== "SYNCED");

    for (const item of pendingItems) {
      const resp = await fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(item)
      });
      const result = await resp.json();
      if (result && result.ok) {
        item.sync_status = "SYNCED";
        if (result.pdf_url) item.pdf_url = result.pdf_url;
        await simpanKeAntrean(item);
      }
    }
    await renderQueue();
  } catch (err) {
    console.error("Sync error:", err);
  } finally {
    isSyncing = false;
    if (btnSync) btnSync.disabled = false;
    if (spinner) spinner.style.display = "none";
  }
}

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
