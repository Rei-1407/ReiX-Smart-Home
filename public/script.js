// ===== MQTT CONFIG =====
const mqtt_host = "broker.emqx.io";
const mqtt_port = 8083; // ws
const topic_sub = "ptit/iot/monitor";
const topic_pub = "ptit/iot/control";

const client = new Paho.MQTT.Client(
  mqtt_host,
  mqtt_port,
  "web_reix_" + Math.random().toString(16).slice(2),
);

const fmt2 = (x) => {
  const n = Number(x);
  if (Number.isFinite(n)) return n.toFixed(2);
  return "--";
};

const shortId = (id) => {
  const s = String(id || "");
  const t = s.replace(/[^a-zA-Z0-9]/g, "");
  return t.length >= 8 ? t.slice(-8).toUpperCase() : t.toUpperCase();
};

// ===== CHART =====
const ctx = document.getElementById("iotChart").getContext("2d");

const iotChart = new Chart(ctx, {
  type: "line",
  data: {
    labels: [],
    datasets: [
      // Temp = ĐỎ
      {
        label: "Nhiệt độ (°C)",
        data: [],
        borderColor: "#ff3b30",
        backgroundColor: "rgba(255, 59, 48, 0.12)",
        borderWidth: 2,
        pointRadius: 2,
        pointHoverRadius: 4,
        tension: 0.35,
        fill: true,
        yAxisID: "y",
      },
      // Hum = XANH
      {
        label: "Độ ẩm (%)",
        data: [],
        borderColor: "#007aff",
        backgroundColor: "rgba(0, 122, 255, 0.10)",
        borderWidth: 2,
        pointRadius: 2,
        pointHoverRadius: 4,
        tension: 0.35,
        fill: true,
        yAxisID: "y",
      },
      // Lux = CAM (trục riêng)
      {
        label: "Ánh sáng (Lux)",
        data: [],
        borderColor: "#ff9500",
        backgroundColor: "rgba(255, 149, 0, 0.10)",
        borderWidth: 2,
        pointRadius: 2,
        pointHoverRadius: 4,
        tension: 0.25,
        fill: false,
        yAxisID: "yLux",
      },
    ],
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { labels: { boxWidth: 18, boxHeight: 8 } },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const v = ctx.parsed.y;
            return `${ctx.dataset.label}: ${Number.isFinite(v) ? v.toFixed(2) : v}`;
          },
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { maxRotation: 35, minRotation: 35 },
      },
      y: {
        position: "left",
        suggestedMin: 0,
        suggestedMax: 100,
        grid: { color: "rgba(0,0,0,0.06)" },
        ticks: { callback: (v) => v },
      },
      yLux: {
        position: "right",
        grid: { drawOnChartArea: false },
        suggestedMin: 0,
        suggestedMax: 500,
      },
    },
  },
});

// ===== UI HELPERS =====
function setModeUI(isAuto) {
  const modeLabel = document.getElementById("mode-label");
  const modeStatus = document.getElementById("mode-status");
  const modeSwitch = document.getElementById("modeSwitch");

  modeSwitch.checked = !!isAuto;
  modeLabel.innerText = isAuto ? "AUTO" : "MANUAL";
  modeStatus.innerText = isAuto ? "Đang chạy tự động" : "Điều khiển thủ công";

  document.querySelectorAll(".control-scroller input").forEach((input) => {
    if (input.id === "modeSwitch") return;

    input.disabled = !!isAuto;

    const group = input.closest(".switch-group");
    if (group) {
      group.style.opacity = isAuto ? "0.55" : "1";
      group.style.pointerEvents = isAuto ? "none" : "auto";
    }
  });
}

function setFanRadio(level) {
  const id = `fan-${level}`;
  document.getElementById(id)?.setAttribute("checked", "checked");
  const el = document.getElementById(id);
  if (el) el.checked = true;
}

function setAcRadioByPWM(pwm) {
  let acId = "ac-0";
  if (pwm > 200) acId = "ac-255";
  else if (pwm > 100) acId = "ac-150";
  else if (pwm > 0) acId = "ac-80";
  const el = document.getElementById(acId);
  if (el) el.checked = true;
}

// ===== EFFECTS =====
function applyEffects({ st_fire, st_light, st_fan, st_ac }) {
  const iconFire = document.getElementById("icon-fire");
  const iconLight = document.getElementById("icon-light");
  const iconFan = document.getElementById("icon-fan");
  const iconAC = document.getElementById("icon-ac");

  if (iconFire) iconFire.classList.toggle("fire-alert", st_fire === 1);
  if (iconLight) iconLight.classList.toggle("light-glow", st_light === 1);

  if (iconFan) {
    iconFan.classList.remove("fan-spin", "fan-spin-fast");
    if (st_fan >= 1) iconFan.classList.add("fan-spin");
    if (st_fan >= 2) iconFan.classList.add("fan-spin-fast");
  }

  if (iconAC) iconAC.classList.toggle("ac-active", (st_ac || 0) > 0);
}

// ===== MAIN UI UPDATE =====
function updateUIFromMonitor(data) {
  // update device name if broker sends it
  if (data.device)
    document.getElementById("device-name").innerText = data.device;

  document.getElementById("val-temp").innerText = `${fmt2(data.temp)} °C`;
  document.getElementById("val-hum").innerText = `${fmt2(data.hum)} %`;
  document.getElementById("val-lux").innerText = `${fmt2(data.lux)} Lux`;

  document.getElementById("last-update").innerText =
    new Date().toLocaleTimeString("vi-VN");

  if (typeof data.auto !== "undefined") setModeUI(!!data.auto);

  const st_fire = Number(data.st_fire || 0);
  const st_light = Number(data.st_light || 0);
  const st_fan = Number(data.st_fan || 0);
  const st_ac = Number(data.st_ac || 0);

  const btnFire = document.getElementById("btn-fire");
  const btnLight = document.getElementById("btn-light");
  if (btnFire) btnFire.checked = st_fire === 1;
  if (btnLight) btnLight.checked = st_light === 1;

  setFanRadio(st_fan);
  setAcRadioByPWM(st_ac);
  applyEffects({ st_fire, st_light, st_fan, st_ac });

  // chart
  const timeNow = new Date().toLocaleTimeString("vi-VN");
  const maxPoints = 18;

  if (iotChart.data.labels.length >= maxPoints) {
    iotChart.data.labels.shift();
    iotChart.data.datasets.forEach((d) => d.data.shift());
  }

  iotChart.data.labels.push(timeNow);
  iotChart.data.datasets[0].data.push(Number(fmt2(data.temp)));
  iotChart.data.datasets[1].data.push(Number(fmt2(data.hum)));
  iotChart.data.datasets[2].data.push(Number(fmt2(data.lux)));
  iotChart.update();
}

// ===== MQTT CONNECT =====
function connectMQTT() {
  client.onConnectionLost = () => {
    document.getElementById("status").innerText = "Offline";
    document.getElementById("status").className = "badge bg-danger";
    setTimeout(connectMQTT, 1500);
  };

  client.onMessageArrived = (message) => {
    try {
      const data = JSON.parse(message.payloadString);
      updateUIFromMonitor(data);
    } catch (e) {
      console.error("Bad JSON monitor:", e);
    }
  };

  client.connect({
    useSSL: false,
    timeout: 5,
    onSuccess: () => {
      document.getElementById("status").innerText = "Online";
      document.getElementById("status").className = "badge bg-success";
      client.subscribe(topic_sub);
    },
    onFailure: () => {
      document.getElementById("status").innerText = "Retry...";
      document.getElementById("status").className =
        "badge bg-warning text-dark";
      setTimeout(connectMQTT, 1500);
    },
  });
}

// ===== SEND MQTT =====
function sendMQTT(json) {
  if (!client.isConnected()) {
    alert("Chưa kết nối MQTT! Kiểm tra mạng / broker.");
    return;
  }
  const msg = new Paho.MQTT.Message(JSON.stringify(json));
  msg.destinationName = topic_pub;
  client.send(msg);
}

function controlDevice(device, value) {
  if (device === "light") {
    document
      .getElementById("icon-light")
      ?.classList.toggle("light-glow", value === 1);
  }
  sendMQTT({ cmd: device, val: value });
}

function toggleMode() {
  const isAuto = document.getElementById("modeSwitch").checked;
  setModeUI(isAuto);
  sendMQTT({ cmd: "mode", val: isAuto ? "auto" : "manual" });
}

// ===== NAV TABS =====
function switchTab(tabId) {
  document
    .querySelectorAll(".tab-content")
    .forEach((t) => t.classList.remove("active"));
  document.getElementById(tabId).classList.add("active");

  document
    .querySelectorAll(".nav-menu li")
    .forEach((l) => l.classList.remove("active"));
  document
    .querySelector(`.nav-menu li[data-tab="${tabId}"]`)
    ?.classList.add("active");

  if (tabId === "sensors") fetchData("sensors");
  if (tabId === "history") fetchData("history");
}

document.querySelectorAll(".nav-menu li").forEach((li) => {
  li.addEventListener("click", () => switchTab(li.dataset.tab));
});

// ===== API TABLES =====
async function fetchData(type) {
  const filterVal = document.getElementById(`${type}-filter`).value;
  const sortVal = document.getElementById(`${type}-sort`).value;
  const searchVal = document.getElementById(`${type}-search`).value;

  try {
    const res = await fetch(
      `/api/data?type=${type}&filter=${encodeURIComponent(filterVal)}&sort=${encodeURIComponent(sortVal)}&search=${encodeURIComponent(searchVal)}`,
    );
    const data = await res.json();
    const tbody = document.getElementById(`table-${type}`);
    tbody.innerHTML = "";

    data.forEach((item) => {
      if (type === "sensors") {
        // ID khác nhau, hiển thị 8 ký tự cuối
        tbody.innerHTML += `<tr>
          <td><small class="text-muted">#${shortId(item.id)}</small></td>
          <td class="fw-bold text-primary">${item.name}</td>
          <td class="fw-bold">${item.value}</td>
          <td>${item.time}</td>
        </tr>`;
      } else {
        let badgeClass = "bg-secondary";
        if (item.status === "Bật") badgeClass = "bg-success";
        if (item.status === "Tắt") badgeClass = "bg-dark";
        if (item.status === "Chờ") badgeClass = "bg-warning text-dark";

        tbody.innerHTML += `<tr>
          <td><small class="text-muted">#${shortId(item.id)}</small></td>
          <td class="fw-bold">${item.device}</td>
          <td>${item.action}</td>
          <td><span class="badge ${badgeClass}">${item.status}</span></td>
          <td>${item.time}</td>
        </tr>`;
      }
    });
  } catch (e) {
    console.error(e);
  }
}

// ===== CLOCK + AUTO REFRESH TABLES =====
setInterval(() => {
  document.getElementById("time").innerText = new Date().toLocaleTimeString(
    "vi-VN",
  );

  if (document.getElementById("sensors").classList.contains("active"))
    fetchData("sensors");
  if (document.getElementById("history").classList.contains("active"))
    fetchData("history");
}, 2000);

// start
setModeUI(true);
connectMQTT();
