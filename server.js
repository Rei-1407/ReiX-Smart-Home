const express = require("express");
const mqtt = require("mqtt");
const fs = require("fs");
const path = require("path");
const cors = require("cors");

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static("public"));

const DB_FILE = path.join(__dirname, "database.json");

function readDB() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    return {
      sensors: [],
      history: [],
      deviceState: { fire: 0, light: 0, fan: 0, ac: 0 },
    };
  }
}

function saveDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

const fmt2 = (x) => {
  const n = Number(x);
  if (!Number.isFinite(n)) return x;
  return n.toFixed(2);
};

const makeId = (ts) => `${ts}-${Math.random().toString(16).slice(2, 10)}`;

// ===== MQTT =====
const mqttClient = mqtt.connect("mqtt://broker.emqx.io");
const TOPIC_MONITOR = "ptit/iot/monitor";
const TOPIC_CONTROL = "ptit/iot/control";

mqttClient.on("connect", () => {
  console.log("✅ Backend Connected MQTT");
  mqttClient.subscribe(TOPIC_MONITOR);
  mqttClient.subscribe(TOPIC_CONTROL);
});

// helper: convert confirmed state from monitor to on/off
function confirmedOnOffFromMonitor(deviceKey, msgJson) {
  if (deviceKey === "fire") return Number(msgJson.st_fire || 0) ? 1 : 0;
  if (deviceKey === "light") return Number(msgJson.st_light || 0) ? 1 : 0;
  if (deviceKey === "fan") return Number(msgJson.st_fan || 0) > 0 ? 1 : 0; // level>0 => ON
  if (deviceKey === "ac") return Number(msgJson.st_ac || 0) > 0 ? 1 : 0; // pwm>0 => ON
  return 0;
}

function deviceNameFromKey(key) {
  if (key === "fan") return "Quạt gió";
  if (key === "ac") return "Điều hòa";
  if (key === "light") return "Đèn ngủ";
  if (key === "fire") return "Báo cháy";
  return key;
}

function keyFromCmd(cmd) {
  if (cmd === "fan") return "fan";
  if (cmd === "ac") return "ac";
  if (cmd === "light") return "light";
  if (cmd === "fire") return "fire";
  return null;
}

mqttClient.on("message", (topic, message) => {
  const db = readDB();

  let msgJson;
  try {
    msgJson = JSON.parse(message.toString());
  } catch {
    return;
  }

  const now = new Date();
  const ts = now.getTime();
  const timeStr =
    now.toLocaleTimeString("vi-VN") + " " + now.toLocaleDateString("vi-VN");

  // ===== MONITOR -> sensors + confirm states + resolve pending history =====
  if (topic === TOPIC_MONITOR) {
    // update confirmed device state snapshot
    db.deviceState = db.deviceState || { fire: 0, light: 0, fan: 0, ac: 0 };
    db.deviceState.fire = confirmedOnOffFromMonitor("fire", msgJson);
    db.deviceState.light = confirmedOnOffFromMonitor("light", msgJson);
    db.deviceState.fan = confirmedOnOffFromMonitor("fan", msgJson);
    db.deviceState.ac = confirmedOnOffFromMonitor("ac", msgJson);

    // add sensors records
    const sensors = [
      { name: "Nhiệt độ", val: fmt2(msgJson.temp), unit: "°C" },
      { name: "Độ ẩm", val: fmt2(msgJson.hum), unit: "%" },
      { name: "Ánh sáng", val: fmt2(msgJson.lux), unit: "Lux" },
    ];

    sensors.forEach((s) => {
      db.sensors.unshift({
        id: makeId(ts),
        ts,
        name: s.name,
        value: `${s.val} ${s.unit}`,
        time: timeStr,
      });
    });

    // resolve pending: if confirmed matches expected -> Bật/Tắt
    // if timeout 10s -> revert status to prev
    const history = db.history || [];
    for (const h of history) {
      if (h.status !== "Chờ") continue;

      const age = ts - (h.tsCreated || h.ts || ts);
      const key = h.deviceKey;
      const confirmed = db.deviceState[key];

      if (confirmed === h.expected) {
        h.status = h.expected === 1 ? "Bật" : "Tắt";
        h.tsResolved = ts;
      } else if (age >= 10000) {
        // timeout -> revert status to prev
        h.status = h.prev === 1 ? "Bật" : "Tắt";
        h.tsResolved = ts;
      }
    }
  }

  // ===== CONTROL -> history (NO "mode") =====
  if (topic === TOPIC_CONTROL) {
    // bỏ lịch sử chế độ
    if (msgJson.cmd === "mode") {
      saveDB(db);
      return;
    }

    const key = keyFromCmd(msgJson.cmd);
    if (!key) {
      saveDB(db);
      return;
    }

    const prev = Number(db.deviceState?.[key] || 0);
    const rawVal = Number(msgJson.val || 0);
    const expected = rawVal > 0 ? 1 : 0;

    // action chỉ Bật/Tắt
    const action = expected === 1 ? "Bật" : "Tắt";

    db.history = db.history || [];
    db.history.unshift({
      id: makeId(ts),
      ts,
      tsCreated: ts,
      deviceKey: key,
      device: deviceNameFromKey(key),
      action,
      status: "Chờ",
      expected,
      prev,
      time: timeStr,
    });
  }

  // cap db size
  if (db.sensors.length > 600) db.sensors = db.sensors.slice(0, 600);
  if (db.history.length > 600) db.history = db.history.slice(0, 600);

  saveDB(db);
});

// ===== API =====
app.get("/api/data", (req, res) => {
  const { type, filter, sort, search } = req.query;
  const db = readDB();

  let data = type === "sensors" ? db.sensors || [] : db.history || [];

  // search
  if (search) {
    const lower = String(search).toLowerCase();
    data = data.filter((item) =>
      Object.values(item).some((v) => String(v).toLowerCase().includes(lower)),
    );
  }

  // filter
  if (filter && filter !== "all") {
    if (type === "sensors") data = data.filter((x) => x.name === filter);
    else data = data.filter((x) => x.device === filter);
  }

  // sort by numeric ts
  if (sort === "time_asc")
    data = [...data].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  else data = [...data].sort((a, b) => (b.ts || 0) - (a.ts || 0));

  // history: không trả về deviceKey/expected/prev nếu bạn muốn “sạch”
  if (type === "history") {
    data = data.map(
      ({ deviceKey, expected, prev, tsCreated, tsResolved, ...rest }) => rest,
    );
  }

  res.json(data);
});

app.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
});
