// Minikura firmware — M5StickC Plus2
// BLE (NimBLE) + PCA9685 servos + PCF8575 limit switches
//
// GATT:
//   Service:     6e400001-b5a3-f393-e0a9-e50e24dcca9e
//   Door Command 6e400002-...  Write  [doorIndex][action]  action: 0x01=OPEN
//   Battery      6e400003-...  Read/Notify  uint8 %
//   Door Status  6e400004-...  Read/Notify  7 bytes

#include <Arduino.h>
#include <Wire.h>
#include <M5Unified.h>
#include <NimBLEDevice.h>
#include <Adafruit_PWMServoDriver.h>
#include <PCF8575.h>

static const char *DEVICE_NAME = "Minikura";
static const char *SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
static const char *DOOR_CMD_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
static const char *BAT_CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
static const char *STATUS_CHAR_UUID = "6e400004-b5a3-f393-e0a9-e50e24dcca9e";

static constexpr int I2C_SDA = 26;
static constexpr int I2C_SCL = 0;
static constexpr uint8_t PCA9685_ADDR = 0x40;
static constexpr uint8_t SERVO_CHANNELS[] = {0, 3, 4, 7};
static constexpr uint8_t LIMIT_PINS[] = {0, 4, 5, 7};
static constexpr size_t SERVO_COUNT = sizeof(SERVO_CHANNELS) / sizeof(SERVO_CHANNELS[0]);
static constexpr size_t PCF_PIN_COUNT = 8;

static constexpr float SERVO_PWM_FREQ = 50.0f;
static constexpr uint16_t SERVO_US_MIN = 600;
static constexpr uint16_t SERVO_US_MAX = 2400;
static constexpr bool LIMIT_PRESSED_IS_LOW = true;
static constexpr uint8_t SERVO_ANGLE_MOVE = 165;
static constexpr uint8_t SERVO_ANGLE_CENTER = 90;
static constexpr uint32_t AUTO_RETURN_HOLD_MS = 2000;
static constexpr uint32_t AUTO_RETURN_OFF_HOLD_MS = 1000;
static constexpr uint32_t A_COOLDOWN_MS = 10000;
static constexpr uint8_t DOOR_ACTION_OPEN = 0x01;

static constexpr uint8_t RESULT_OK = 0;
static constexpr uint8_t RESULT_SW_OFF = 1;
static constexpr uint8_t RESULT_COOLDOWN = 2;
static constexpr uint8_t RESULT_INVALID = 3;

static constexpr unsigned long BATTERY_INTERVAL_MS = 10000;
static constexpr unsigned long STATUS_POLL_MS = 200;
static constexpr size_t STATUS_PACKET_LEN = 7;

static Adafruit_PWMServoDriver pwm(PCA9685_ADDR);
static PCF8575 *pcf = nullptr;
static uint8_t pcfAddr = 0;

static NimBLEServer *bleServer = nullptr;
static NimBLECharacteristic *batteryChar = nullptr;
static NimBLECharacteristic *doorCmdChar = nullptr;
static NimBLECharacteristic *statusChar = nullptr;

static volatile bool clientConnected = false;
static volatile bool headerDirty = true;
static volatile bool bodyDirty = true;

static uint8_t angles[SERVO_COUNT] = {90, 90, 90, 90};
static uint32_t aPressTime[SERVO_COUNT] = {};
static uint32_t onStateSince[SERVO_COUNT] = {};
static uint32_t offStateSince[SERVO_COUNT] = {};
static bool returnArmed[SERVO_COUNT] = {};
static uint8_t lastResult = RESULT_OK;
static uint8_t lastDoorIndex = 0;
static uint8_t limitSwitchMask = 0;
static uint8_t lastStatusPacket[STATUS_PACKET_LEN] = {};
static unsigned long lastBatteryNotify = 0;
static unsigned long lastStatusPoll = 0;
static int lastBatteryLevel = -1;
static bool i2cReady = false;
static size_t localSelectedIndex = 0;

static int sdaPin() { return I2C_SDA; }
static int sclPin() { return I2C_SCL; }

static bool probeI2c(uint8_t addr) {
    Wire.beginTransmission(addr);
    return Wire.endTransmission() == 0;
}

static uint8_t findPcf8575Address() {
    for (uint8_t addr = 0x20; addr <= 0x27; addr++) {
        if (probeI2c(addr)) {
            return addr;
        }
    }
    return 0;
}

static bool initI2cDevices() {
    Wire.begin(sdaPin(), sclPin());
    Wire.setClock(100000);
    delay(50);

    if (!probeI2c(PCA9685_ADDR) || !pwm.begin()) {
        return false;
    }

    pwm.setOscillatorFrequency(27000000);
    pwm.setPWMFreq(SERVO_PWM_FREQ);
    delay(10);

    pcfAddr = findPcf8575Address();
    if (pcfAddr == 0) {
        return false;
    }

    delete pcf;
    pcf = new PCF8575(&Wire, pcfAddr, sdaPin(), sclPin());
    pcf->begin();

    for (uint8_t pin = 0; pin < PCF_PIN_COUNT; pin++) {
        pcf->pinMode(pin, INPUT_PULLUP);
    }

    Wire.beginTransmission(pcfAddr);
    Wire.write((uint8_t)0xFF);
    Wire.write((uint8_t)0xFF);
    Wire.endTransmission();

    return probeI2c(pcfAddr) && probeI2c(PCA9685_ADDR);
}

static uint16_t readPcfRaw() {
    Wire.requestFrom(pcfAddr, (uint8_t)2);
    if (Wire.available() < 2) {
        return 0xFFFF;
    }
    uint16_t value = Wire.read();
    value |= (uint16_t)Wire.read() << 8;
    return value;
}

static bool isPinPressed(uint16_t raw, uint8_t pin) {
    const bool isLow = (raw & (1u << pin)) == 0;
    return LIMIT_PRESSED_IS_LOW ? isLow : !isLow;
}

static void readLimitStates(uint16_t raw, bool *pressed) {
    for (size_t i = 0; i < SERVO_COUNT; i++) {
        pressed[i] = isPinPressed(raw, LIMIT_PINS[i]);
    }
}

static uint8_t buildLimitMask(uint16_t raw) {
    uint8_t mask = 0;
    for (uint8_t pin = 0; pin < PCF_PIN_COUNT; pin++) {
        if (isPinPressed(raw, pin)) {
            mask |= (1u << pin);
        }
    }
    return mask;
}

static uint16_t angleToMicroseconds(uint8_t angle) {
    return map(angle, 0, 180, SERVO_US_MIN, SERVO_US_MAX);
}

static void setServoAngle(uint8_t channel, uint8_t angle) {
    pwm.writeMicroseconds(channel, angleToMicroseconds(angle));
}

static void centerAllServos() {
    for (size_t i = 0; i < SERVO_COUNT; i++) {
        angles[i] = SERVO_ANGLE_CENTER;
        setServoAngle(SERVO_CHANNELS[i], SERVO_ANGLE_CENTER);
    }
}

static bool isInCooldown(size_t index) {
    if (aPressTime[index] == 0) {
        return false;
    }
    if (angles[index] != SERVO_ANGLE_MOVE) {
        return false;
    }
    return !returnArmed[index];
}

static bool openDoor(size_t index, const bool *limitPressed) {
    if (index >= SERVO_COUNT) {
        lastResult = RESULT_INVALID;
        lastDoorIndex = (uint8_t)index;
        return false;
    }

    if (isInCooldown(index)) {
        lastResult = RESULT_COOLDOWN;
        lastDoorIndex = (uint8_t)index;
        return false;
    }

    if (!limitPressed[index]) {
        lastResult = RESULT_SW_OFF;
        lastDoorIndex = (uint8_t)index;
        return false;
    }

    angles[index] = SERVO_ANGLE_MOVE;
    setServoAngle(SERVO_CHANNELS[index], SERVO_ANGLE_MOVE);
    aPressTime[index] = millis();
    returnArmed[index] = false;
    lastResult = RESULT_OK;
    lastDoorIndex = (uint8_t)index;
    Serial.printf("[Door] OPEN index=%u ch=%u\n", (unsigned)index, SERVO_CHANNELS[index]);
    return true;
}

static void updateAutoReturn(const bool *limitPressed) {
    const uint32_t now = millis();

    for (size_t i = 0; i < SERVO_COUNT; i++) {
        if (angles[i] != SERVO_ANGLE_MOVE) {
            onStateSince[i] = 0;
            offStateSince[i] = 0;
            returnArmed[i] = false;
            continue;
        }

        if (aPressTime[i] != 0) {
            if ((now - aPressTime[i]) >= A_COOLDOWN_MS) {
                returnArmed[i] = true;
            }

            if (!limitPressed[i]) {
                if (offStateSince[i] == 0) {
                    offStateSince[i] = now;
                } else if ((now - offStateSince[i]) >= AUTO_RETURN_OFF_HOLD_MS) {
                    returnArmed[i] = true;
                }
            } else {
                offStateSince[i] = 0;
            }
        }

        if (!returnArmed[i]) {
            onStateSince[i] = 0;
            continue;
        }

        if (limitPressed[i]) {
            if (onStateSince[i] == 0) {
                onStateSince[i] = now;
            } else if ((now - onStateSince[i]) >= AUTO_RETURN_HOLD_MS) {
                angles[i] = SERVO_ANGLE_CENTER;
                setServoAngle(SERVO_CHANNELS[i], SERVO_ANGLE_CENTER);
                onStateSince[i] = 0;
                offStateSince[i] = 0;
                returnArmed[i] = false;
                bodyDirty = true;
                Serial.printf("[Door] AUTO CLOSE index=%u\n", (unsigned)i);
            }
        } else {
            onStateSince[i] = 0;
        }
    }
}

static void buildStatusPacket(uint8_t *out, uint16_t raw) {
    out[0] = buildLimitMask(raw);
    for (size_t i = 0; i < SERVO_COUNT; i++) {
        out[1 + i] = angles[i];
    }
    out[5] = lastResult;
    out[6] = lastDoorIndex;
}

static void notifyStatusIfChanged(uint16_t raw) {
    uint8_t packet[STATUS_PACKET_LEN];
    buildStatusPacket(packet, raw);

    bool changed = false;
    for (size_t i = 0; i < STATUS_PACKET_LEN; i++) {
        if (packet[i] != lastStatusPacket[i]) {
            changed = true;
            break;
        }
    }

    if (!changed && !bodyDirty) {
        return;
    }

    memcpy(lastStatusPacket, packet, STATUS_PACKET_LEN);
    limitSwitchMask = packet[0];
    statusChar->setValue(packet, STATUS_PACKET_LEN);

    if (clientConnected) {
        statusChar->notify();
    }
    bodyDirty = false;
}

static void drawHeader() {
    const int w = M5.Display.width();
    M5.Display.fillRect(0, 0, w, 22, TFT_BLACK);
    M5.Display.drawFastHLine(0, 22, w, TFT_DARKGREY);
    M5.Display.setFont(&fonts::Font2);
    M5.Display.setTextDatum(top_left);
    M5.Display.setTextColor(clientConnected ? TFT_GREEN : TFT_YELLOW, TFT_BLACK);
    M5.Display.setCursor(4, 2);
    M5.Display.print(clientConnected ? "Connected" : "Advertising");
    M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
    M5.Display.setCursor(w - 56, 2);
    M5.Display.printf("%3d%%", lastBatteryLevel < 0 ? 0 : lastBatteryLevel);
}

static void drawBody() {
    const int w = M5.Display.width();
    const int h = M5.Display.height();
    M5.Display.fillRect(0, 24, w, h - 24, TFT_BLACK);
    M5.Display.setFont(&fonts::Font2);
    M5.Display.setTextDatum(top_left);
    M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
    M5.Display.setCursor(4, 28);
    M5.Display.println("Minikura");

    for (size_t i = 0; i < SERVO_COUNT; i++) {
        const bool swOn = (limitSwitchMask & (1u << LIMIT_PINS[i])) != 0;
        M5.Display.printf("D%u ch%u %3u SW:%s\n",
                          (unsigned)i,
                          SERVO_CHANNELS[i],
                          angles[i],
                          swOn ? "ON" : "off");
    }

    M5.Display.setCursor(4, h - 18);
    M5.Display.printf("Last D%u r=%u", lastDoorIndex, lastResult);
}

static void showBootError(const char *what) {
    M5.Display.fillScreen(TFT_RED);
    M5.Display.setTextSize(1);
    M5.Display.setTextColor(TFT_WHITE, TFT_RED);
    M5.Display.setCursor(2, 2);
    M5.Display.printf("%s not found\n", what);
    M5.Display.printf("SDA=G%d SCL=G%d\n", sdaPin(), sclPin());
}

class ServerCallbacks : public NimBLEServerCallbacks {
    void onConnect(NimBLEServer * /*server*/) override {
        clientConnected = true;
        headerDirty = true;
        bodyDirty = true;
        Serial.println("[BLE] Connected");
    }

    void onDisconnect(NimBLEServer * /*server*/) override {
        clientConnected = false;
        headerDirty = true;
        Serial.println("[BLE] Disconnected");
        NimBLEDevice::startAdvertising();
    }
};

class DoorCommandCallbacks : public NimBLECharacteristicCallbacks {
    void onWrite(NimBLECharacteristic *characteristic) override {
        std::string value = characteristic->getValue();
        if (value.size() < 2) {
            lastResult = RESULT_INVALID;
            bodyDirty = true;
            return;
        }

        const uint8_t doorIndex = (uint8_t)value[0];
        const uint8_t action = (uint8_t)value[1];

        if (action != DOOR_ACTION_OPEN) {
            lastResult = RESULT_INVALID;
            bodyDirty = true;
            return;
        }

        if (!i2cReady) {
            lastResult = RESULT_INVALID;
            bodyDirty = true;
            return;
        }

        const uint16_t raw = readPcfRaw();
        bool limits[SERVO_COUNT] = {};
        readLimitStates(raw, limits);

        if (openDoor(doorIndex, limits)) {
            bodyDirty = true;
        } else {
            bodyDirty = true;
        }

        notifyStatusIfChanged(raw);
    }
};

static void initBle() {
    NimBLEDevice::init(DEVICE_NAME);
    NimBLEDevice::setPower(ESP_PWR_LVL_P9);
    NimBLEDevice::setMTU(247);

    bleServer = NimBLEDevice::createServer();
    bleServer->setCallbacks(new ServerCallbacks());

    NimBLEService *service = bleServer->createService(SERVICE_UUID);

    doorCmdChar = service->createCharacteristic(
        DOOR_CMD_UUID,
        NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
    doorCmdChar->setCallbacks(new DoorCommandCallbacks());

    batteryChar = service->createCharacteristic(
        BAT_CHAR_UUID,
        NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
    lastBatteryLevel = constrain(M5.Power.getBatteryLevel(), 0, 100);
    uint8_t initialBat = (uint8_t)lastBatteryLevel;
    batteryChar->setValue(&initialBat, 1);

    statusChar = service->createCharacteristic(
        STATUS_CHAR_UUID,
        NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
    uint8_t initialStatus[STATUS_PACKET_LEN] = {};
    buildStatusPacket(initialStatus, 0xFFFF);
    memcpy(lastStatusPacket, initialStatus, STATUS_PACKET_LEN);
    statusChar->setValue(initialStatus, STATUS_PACKET_LEN);

    service->start();

    NimBLEAdvertising *adv = NimBLEDevice::getAdvertising();
    adv->addServiceUUID(SERVICE_UUID);
    adv->setScanResponse(true);
    adv->setMinPreferred(0x06);
    adv->setMaxPreferred(0x12);
    NimBLEDevice::startAdvertising();

    Serial.printf("[BLE] Advertising as \"%s\"\n", DEVICE_NAME);
}

void setup() {
    auto cfg = M5.config();
    cfg.internal_mic = false;
    M5.begin(cfg);
    Serial.begin(115200);
    delay(150);

    M5.Display.setRotation(3);
    M5.Display.fillScreen(TFT_BLACK);
    M5.Display.setFont(&fonts::Font2);
    M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
    M5.Display.setCursor(4, 4);
    M5.Display.print("Booting...");

    i2cReady = initI2cDevices();
    if (!i2cReady) {
        const char *what = probeI2c(PCA9685_ADDR) ? "PCF8575" : "PCA9685";
        showBootError(what);
        while (true) {
            delay(1000);
        }
    }

    centerAllServos();
    Serial.printf("I2C ready PCF8575=0x%02X\n", pcfAddr);

    initBle();
    headerDirty = true;
    bodyDirty = true;
}

void loop() {
    M5.update();
    const unsigned long now = millis();

    bool limits[SERVO_COUNT] = {};
    uint16_t raw = 0xFFFF;
    if (i2cReady) {
        raw = readPcfRaw();
        readLimitStates(raw, limits);
        updateAutoReturn(limits);
    }

    if (M5.BtnA.wasPressed() && i2cReady) {
        if (openDoor(localSelectedIndex, limits)) {
            bodyDirty = true;
        }
        notifyStatusIfChanged(raw);
    }

    if (M5.BtnB.wasPressed() && i2cReady) {
        localSelectedIndex = (localSelectedIndex + 1) % SERVO_COUNT;
        bodyDirty = true;
    }

    if (now - lastBatteryNotify >= BATTERY_INTERVAL_MS || lastBatteryNotify == 0) {
        lastBatteryNotify = now;
        int level = constrain(M5.Power.getBatteryLevel(), 0, 100);
        if (level != lastBatteryLevel) {
            lastBatteryLevel = level;
            headerDirty = true;
        }
        uint8_t value = (uint8_t)level;
        batteryChar->setValue(&value, 1);
        if (clientConnected) {
            batteryChar->notify();
        }
    }

    if (i2cReady && (now - lastStatusPoll >= STATUS_POLL_MS || bodyDirty)) {
        lastStatusPoll = now;
        notifyStatusIfChanged(raw);
    }

    if (headerDirty) {
        headerDirty = false;
        drawHeader();
    }
    if (bodyDirty) {
        bodyDirty = false;
        drawBody();
    }

    delay(20);
}
