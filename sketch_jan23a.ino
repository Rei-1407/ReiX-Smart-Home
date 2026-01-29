#include <WiFi.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <ArduinoJson.h>

// ===== WIFI / MQTT =====
const char* ssid = "Rei";
const char* password = "12345678";

const char* mqtt_server = "broker.emqx.io";
const int   mqtt_port   = 1883;

const char* topic_monitor = "ptit/iot/monitor";
const char* topic_control = "ptit/iot/control";

WiFiClient espClient;
PubSubClient client(espClient);

// ===== PINOUT =====
const int LED_FIRE  = 23; // Báo cháy
const int LED_AC    = 19; // Điều hòa (PWM)
const int LED_LIGHT = 18; // Đèn ngủ
const int LED_FAN1  = 15; // Quạt 1
const int LED_FAN2  = 2;  // Quạt 2
const int LED_FAN3  = 4;  // Quạt 3

// ===== I2C =====
#define ADDR_SHT31  0x44
#define ADDR_BH1750 0x23

// ===== STATE =====
bool  isAutoMode = true;
float temp = 0.0f, hum = 0.0f, lux = 0.0f;

unsigned long lastMsg = 0;

// PWM
const int CH_AC = 0;

// Manual desired states
int manualFanLevel = 0;   // 0..3
int manualAcPWM    = 0;   // 0..255
int manualLight    = 0;   // 0/1
int manualFire     = 0;   // 0/1

static float round2(float x) {
  return ((int)(x * 100.0f + (x >= 0 ? 0.5f : -0.5f))) / 100.0f;
}

static int readFanLevelFromPins() {
  if (digitalRead(LED_FAN3)) return 3;
  if (digitalRead(LED_FAN2)) return 2;
  if (digitalRead(LED_FAN1)) return 1;
  return 0;
}

static void applyFanLevel(int level) {
  level = constrain(level, 0, 3);
  digitalWrite(LED_FAN1, level >= 1 ? HIGH : LOW);
  digitalWrite(LED_FAN2, level >= 2 ? HIGH : LOW);
  digitalWrite(LED_FAN3, level >= 3 ? HIGH : LOW);
}

static void applyManualStates() {
  digitalWrite(LED_FIRE,  manualFire ? HIGH : LOW);
  digitalWrite(LED_LIGHT, manualLight ? HIGH : LOW);
  applyFanLevel(manualFanLevel);
  ledcWrite(CH_AC, manualAcPWM);
}

static void snapshotCurrentToManual() {
  manualFire     = digitalRead(LED_FIRE) ? 1 : 0;
  manualLight    = digitalRead(LED_LIGHT) ? 1 : 0;
  manualFanLevel = readFanLevelFromPins();
  manualAcPWM    = ledcRead(CH_AC);
}

static void publishMonitorNow() {
  StaticJsonDocument<384> doc;

  doc["device"] = "Esp 32";
  doc["temp"] = round2(temp);
  doc["hum"]  = round2(hum);
  doc["lux"]  = round2(lux);
  doc["auto"] = isAutoMode;

  doc["st_fire"]  = digitalRead(LED_FIRE) ? 1 : 0;
  doc["st_ac"]    = ledcRead(CH_AC);
  doc["st_light"] = digitalRead(LED_LIGHT) ? 1 : 0;
  doc["st_fan"]   = readFanLevelFromPins();

  char buffer[512];
  size_t n = serializeJson(doc, buffer);
  client.publish(topic_monitor, buffer, n);
}

// ===== WIFI/MQTT =====
void setup_wifi() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true);
  delay(200);

  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWiFi Connected!");
}

void reconnect() {
  while (!client.connected()) {
    String clientId = "ESP32-ReiX-" + String((uint32_t)ESP.getEfuseMac(), HEX);
    if (client.connect(clientId.c_str())) {
      client.subscribe(topic_control);
    } else {
      delay(1500);
    }
  }
}

void callback(char* topic, byte* payload, unsigned int length) {
  String message;
  message.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) message += (char)payload[i];

  StaticJsonDocument<256> doc;
  if (deserializeJson(doc, message)) return;

  const char* cmd = doc["cmd"] | "";
  if (!cmd[0]) return;

  if (strcmp(cmd, "mode") == 0) {
    const char* val = doc["val"] | "auto";
    bool nextAuto = (String(val) == "auto");

    if (isAutoMode && !nextAuto) {
      snapshotCurrentToManual();
      applyManualStates();
    }
    isAutoMode = nextAuto;

    publishMonitorNow();
    return;
  }

  if (!isAutoMode) {
    if (strcmp(cmd, "fan") == 0) {
      manualFanLevel = doc["val"] | 0;
      applyFanLevel(manualFanLevel);
    } else if (strcmp(cmd, "ac") == 0) {
      manualAcPWM = constrain((int)(doc["val"] | 0), 0, 255);
      ledcWrite(CH_AC, manualAcPWM);
    } else if (strcmp(cmd, "light") == 0) {
      manualLight = doc["val"] | 0;
      digitalWrite(LED_LIGHT, manualLight ? HIGH : LOW);
    } else if (strcmp(cmd, "fire") == 0) {
      manualFire = doc["val"] | 0;
      digitalWrite(LED_FIRE, manualFire ? HIGH : LOW);
    }
    publishMonitorNow();
  }
}

void readSensors() {
  // SHT31
  Wire.beginTransmission(ADDR_SHT31);
  Wire.write(0x2C); Wire.write(0x06);
  Wire.endTransmission();
  delay(50);

  if (Wire.requestFrom(ADDR_SHT31, 6) == 6) {
    uint16_t t = (Wire.read() << 8) | Wire.read(); Wire.read();
    uint16_t h = (Wire.read() << 8) | Wire.read(); Wire.read();
    temp = -45.0f + 175.0f * ((float)t / 65535.0f);
    hum  = 100.0f * ((float)h / 65535.0f);
  }

  // BH1750
  if (Wire.requestFrom(ADDR_BH1750, 2) == 2) {
    uint16_t l = (Wire.read() << 8) | Wire.read();
    lux = (float)l / 1.2f;
  }
}

void autoControl() {
  if (!isAutoMode) return;

  digitalWrite(LED_FIRE, (temp > 50.0f) ? HIGH : LOW);

  int fanLvl = 0;
  if (temp >= 31.0f) fanLvl = 3;
  else if (temp >= 28.0f) fanLvl = 2;
  else if (temp >= 25.0f) fanLvl = 1;
  applyFanLevel(fanLvl);

  int acPWM = 0;
  if (temp > 32.0f) acPWM = 255;
  else if (hum > 80.0f) acPWM = 150;
  else if (temp > 28.0f) acPWM = 80;
  ledcWrite(CH_AC, acPWM);

  digitalWrite(LED_LIGHT, (lux < 100.0f) ? HIGH : LOW);
}

void setup() {
  Serial.begin(115200);
  Wire.begin();

  pinMode(LED_FIRE, OUTPUT);
  pinMode(LED_LIGHT, OUTPUT);
  pinMode(LED_FAN1, OUTPUT);
  pinMode(LED_FAN2, OUTPUT);
  pinMode(LED_FAN3, OUTPUT);

  ledcSetup(CH_AC, 5000, 8);
  ledcAttachPin(LED_AC, CH_AC);

  Wire.beginTransmission(ADDR_BH1750);
  Wire.write(0x10);
  Wire.endTransmission();

  setup_wifi();
  client.setServer(mqtt_server, mqtt_port);
  client.setCallback(callback);
}

void loop() {
  if (!client.connected()) reconnect();
  client.loop();

  readSensors();
  autoControl();

  unsigned long now = millis();
  if (now - lastMsg > 2000) {
    lastMsg = now;
    publishMonitorNow();
  }
}
