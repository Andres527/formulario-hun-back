const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = 3001;
const DB_PATH = path.join(__dirname, "inventory.json");

app.use(cors());
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage() });

// Load or init inventory
function loadInventory() {
  if (fs.existsSync(DB_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
    } catch {
      return [];
    }
  }
  return [];
}

function saveInventory(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// Fix encoding issues (Latin-1 read as UTF-8)
function fixEncoding(text) {
  return text
    .replace(/Ã³/g, "ó").replace(/Ã±/g, "ñ").replace(/Ã©/g, "é")
    .replace(/Ã\x81/g, "Á").replace(/Ã\x89/g, "É").replace(/Ã\x8D/g, "Í")
    .replace(/Ã\x93/g, "Ó").replace(/Ã\x9A/g, "Ú").replace(/Ãº/g, "ú")
    .replace(/Ã­/g, "í").replace(/Ã¡/g, "á").replace(/Ã©/g, "é")
    .replace(/Ã\x80/g, "À").replace(/Ã\x88/g, "È").replace(/Ã\xB3/g, "ó")
    .replace(/Ã¼/g, "ü").replace(/Ã¤/g, "ä").replace(/Ã¶/g, "ö")
    .replace(/\u00c3\u00b3/g, "ó").replace(/\u00c3\u00b1/g, "ñ");
}

// Parse the .txt file
function parseTxt(content) {
  const fixed = fixEncoding(content);
  const lines = fixed.split(/\r?\n/);

  const get = (label) => {
    const line = lines.find(l => l.trim().startsWith(label + ":"));
    if (!line) return "";
    return line.split(":").slice(1).join(":").trim();
  };

  // Discos
  const diskLines = lines.filter(l => l.trim().startsWith("- Modelo:") && l.includes("Serial:") && l.includes("Tamaño:"));
  const discos = diskLines.map(l => {
    const modelo = (l.match(/Modelo:\s*([^;]+)/) || [])[1]?.trim() || "";
    const serial = (l.match(/Serial:\s*([^;]+)/) || [])[1]?.trim() || "";
    const tam = (l.match(/Tamaño:\s*([^;]+)/) || [])[1]?.trim() || "";
    const interfaz = (l.match(/Interfaz:\s*([^;]+)/) || [])[1]?.trim() || "";
    return { modelo, serial, tam, interfaz };
  });

  // RAM
  const ramLines = lines.filter(l => l.trim().match(/^-\s*\d+\s*GB.*MHz/));
  const memorias = ramLines.map(l => {
    const cap = (l.match(/(\d+\s*GB)/) || [])[1] || "";
    const vel = (l.match(/(\d+\s*MHz)/) || [])[1] || "";
    const fab = (l.match(/Fab:\s*([^;]+)/) || [])[1]?.trim() || "";
    const parte = (l.match(/Parte:\s*([^;]+)/) || [])[1]?.trim() || "";
    const zocalo = (l.match(/Zócalo:\s*([^;]+)/) || [])[1]?.trim() || (l.match(/Z.calo:\s*([^;]+)/) || [])[1]?.trim() || "";
    return { cap, vel, fab, parte, zocalo };
  });

  // Network adapters
  const netAdapters = [];
  let inNet = false, current = null;
  for (const line of lines) {
    if (line.includes("ADAPTADORES DE RED")) { inNet = true; continue; }
    if (inNet && line.startsWith("==")) { inNet = false; if (current) netAdapters.push(current); current = null; continue; }
    if (inNet) {
      if (line.trim().startsWith("- Adaptador:")) {
        if (current) netAdapters.push(current);
        current = { adaptador: line.split(":").slice(1).join(":").trim(), mac: "", ipv4: "", gateway: "", dns: "" };
      } else if (current) {
        if (line.includes("MAC:")) current.mac = line.split("MAC:")[1].trim();
        if (line.includes("IPv4:")) current.ipv4 = line.split("IPv4:")[1].trim();
        if (line.includes("Gateway:")) current.gateway = line.split("Gateway:")[1].trim();
        if (line.includes("DNS:")) current.dns = line.split("DNS:")[1].trim();
      }
    }
  }
  if (current) netAdapters.push(current);

  // Apps
  const appStart = lines.findIndex(l => l.includes("APLICACIONES INSTALADAS"));
  const apps = [];
  if (appStart !== -1) {
    for (let i = appStart + 1; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith("- ") && l.includes("|")) {
        const parts = l.substring(2).split("|");
        const name = parts[0]?.trim() || "";
        const version = (parts[1] || "").replace("Versión:", "").replace("Version:", "").trim();
        const editor = (parts[2] || "").replace("Editor:", "").trim();
        if (name) apps.push({ name, version, editor });
      }
    }
  }

  // Monitor
  const monitorLine = lines.find(l => l.trim().startsWith("- Marca:") && l.includes("Modelo:") && l.includes("Serial:"));
  const monitor = monitorLine ? {
    marca: (monitorLine.match(/Marca:\s*([^;]+)/) || [])[1]?.trim() || "",
    modelo: (monitorLine.match(/Modelo:\s*([^;]+)/) || [])[1]?.trim() || "",
    serial: (monitorLine.match(/Serial:\s*([^;]+)/) || [])[1]?.trim() || "",
  } : null;

  return {
    fecha: get("Fecha"),
    equipo: get("Equipo"),
    usuario: get("Usuario"),
    dominio: get("Dominio/Grupo"),
    nombreRed: get("Nombre de red"),
    ssid: get("SSID Wi-Fi"),
    so: get("SO"),
    cpu: get("CPU"),
    coresHilos: get("Cores/Hilos"),
    marca: get("Equipo Marca"),
    modelo: get("Equipo Modelo"),
    serial: get("Serial (BIOS)"),
    memoria: get("Memoria total"),
    discos,
    memorias,
    netAdapters,
    monitor,
    apps,
  };
}

// GET all inventory
app.get("/api/inventory", (req, res) => {
  res.json(loadInventory());
});

// POST parse .txt
app.post("/api/parse", upload.single("file"), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file" });
    const content = req.file.buffer.toString("utf-8");
    const parsed = parseTxt(content);
    res.json(parsed);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST save record
app.post("/api/inventory", (req, res) => {
  const inv = loadInventory();
  const nextId = inv.length > 0 ? Math.max(...inv.map(r => r.id)) + 1 : 1;
  const record = { ...req.body, id: nextId };
  inv.push(record);
  saveInventory(inv);
  res.json(record);
});

// PUT update record
app.put("/api/inventory/:id", (req, res) => {
  let inv = loadInventory();
  const idx = inv.findIndex(r => String(r.id) === String(req.params.id));
  if (idx === -1) return res.status(404).json({ error: "Not found" });
  inv[idx] = { ...inv[idx], ...req.body };
  saveInventory(inv);
  res.json(inv[idx]);
});

// DELETE record
app.delete("/api/inventory/:id", (req, res) => {
  let inv = loadInventory();
  inv = inv.filter(r => String(r.id) !== String(req.params.id));
  saveInventory(inv);
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`✅ Backend corriendo en http://localhost:${PORT}`));
