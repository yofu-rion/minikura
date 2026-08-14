import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {DOOR_COUNT, LIMIT_PINS, RESULT_LABEL} from '../ble/constants';
import {ConnectionStatus, isLimitOn} from '../ble/types';
import {useMinikuraBle} from '../ble/useMinikuraBle';

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  idle: '待機中',
  watching: '接近検知中…',
  connecting: '接続中…',
  connected: '接続済み',
  error: 'エラー',
};

const HERO_STYLE: Record<ConnectionStatus, object> = {
  idle: {},
  watching: {backgroundColor: '#fff8e6'},
  connecting: {backgroundColor: '#fff0e0'},
  connected: {backgroundColor: '#e8f5e9'},
  error: {backgroundColor: '#ffebee'},
};

export function HomeScreen() {
  const {
    status,
    battery,
    doorStatus,
    errorMessage,
    deviceName,
    rssi,
    rescan,
    disconnect,
    openDoor,
    connectThreshold,
    disconnectThreshold,
    holdSamples,
    setConnectThreshold,
    setDisconnectThreshold,
    setHoldSamples,
    resetRssiSettings,
  } = useMinikuraBle();

  const connected = status === 'connected';

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Minikura</Text>
      <Text style={styles.subtitle}>接近で自動接続 → タップで扉を開く</Text>

      <View style={[styles.hero, HERO_STYLE[status]]}>
        <View style={styles.heroDot} />
        <Text style={styles.heroLabel}>{STATUS_LABEL[status]}</Text>
        {deviceName ? (
          <Text style={styles.heroDevice}>({deviceName})</Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        {connected ? (
          <Pressable style={styles.btnSecondary} onPress={disconnect}>
            <Text style={styles.btnSecondaryText}>切断</Text>
          </Pressable>
        ) : (
          <Pressable style={styles.btn} onPress={rescan}>
            <Text style={styles.btnText}>再スキャン</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>バッテリー</Text>
        <Text style={styles.panelValue}>
          {battery !== null ? `${battery}%` : '--%'}
        </Text>
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>扉</Text>
        {Array.from({length: DOOR_COUNT}, (_, i) => {
          const swOn = doorStatus
            ? isLimitOn(doorStatus.limitSwitchMask, i)
            : false;
          const angle = doorStatus?.angles[i];
          const opening = connected && !swOn;
          return (
            <Pressable
              key={i}
              style={[styles.doorBtn, opening && styles.doorBtnDisabled]}
              disabled={!connected || !swOn}
              onPress={() => openDoor(i)}>
              <Text style={styles.doorBtnTitle}>扉 {i + 1}</Text>
              <Text style={styles.doorBtnMeta}>
                SW P{LIMIT_PINS[i]}: {swOn ? 'ON' : 'off'}
                {angle !== undefined ? ` / ${angle}°` : ''}
              </Text>
            </Pressable>
          );
        })}
        {!connected && (
          <Text style={styles.hint}>接続後に扉ボタンが有効になります</Text>
        )}
      </View>

      {doorStatus && (
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>最終操作</Text>
          <Text style={styles.panelValue}>
            扉 {doorStatus.lastDoorIndex + 1}:{' '}
            {RESULT_LABEL[doorStatus.lastResult] ?? doorStatus.lastResult}
          </Text>
        </View>
      )}

      {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}

      <View style={styles.log}>
        <Text style={styles.logRow}>
          RSSI: {rssi !== null ? `${rssi} dBm` : '-'} (接続 ≥ {connectThreshold}{' '}
          / 切断 &lt; {disconnectThreshold})
        </Text>
        {(status === 'watching' || status === 'connecting') && (
          <ActivityIndicator style={styles.spinner} color="#c45c26" />
        )}
      </View>

      <View style={styles.panel}>
        <View style={styles.debugHeader}>
          <Text style={styles.panelTitle}>デバッグ: BLE自動接続閾値</Text>
          <Pressable onPress={resetRssiSettings}>
            <Text style={styles.debugReset}>初期値に戻す</Text>
          </Pressable>
        </View>

        <Stepper
          label="接続閾値 (dBm)"
          value={connectThreshold}
          onChange={setConnectThreshold}
        />
        <Stepper
          label="切断閾値 (dBm)"
          value={disconnectThreshold}
          onChange={setDisconnectThreshold}
        />
        <Stepper
          label="切断保持サンプル数"
          value={holdSamples}
          onChange={setHoldSamples}
          min={1}
        />
      </View>
    </ScrollView>
  );
}

function Stepper({
  label,
  value,
  onChange,
  min,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
}) {
  const clamp = (next: number) =>
    min !== undefined ? Math.max(min, next) : next;

  return (
    <View style={styles.stepperRow}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperControls}>
        <Pressable
          style={styles.stepperBtn}
          onPress={() => onChange(clamp(value - 1))}>
          <Text style={styles.stepperBtnText}>−</Text>
        </Pressable>
        <Text style={styles.stepperValue}>{value}</Text>
        <Pressable
          style={styles.stepperBtn}
          onPress={() => onChange(clamp(value + 1))}>
          <Text style={styles.stepperBtnText}>＋</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    paddingBottom: 40,
    backgroundColor: '#faf6f0',
    flexGrow: 1,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#2c1810',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    color: '#6b5344',
    marginBottom: 20,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 14,
    borderRadius: 12,
    marginBottom: 16,
    backgroundColor: '#fff',
  },
  heroDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#c45c26',
  },
  heroLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: '#2c1810',
  },
  heroDevice: {
    fontSize: 14,
    color: '#6b5344',
  },
  actions: {
    marginBottom: 16,
  },
  btn: {
    backgroundColor: '#c45c26',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  btnSecondary: {
    backgroundColor: '#e8dfd4',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnSecondaryText: {
    color: '#2c1810',
    fontSize: 16,
    fontWeight: '600',
  },
  panel: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  panelTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6b5344',
    marginBottom: 8,
  },
  panelValue: {
    fontSize: 18,
    color: '#2c1810',
  },
  doorBtn: {
    backgroundColor: '#c45c26',
    borderRadius: 10,
    padding: 14,
    marginBottom: 8,
  },
  doorBtnDisabled: {
    backgroundColor: '#d4c4b8',
  },
  doorBtnTitle: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  doorBtnMeta: {
    color: '#ffe8d9',
    fontSize: 13,
    marginTop: 4,
  },
  hint: {
    fontSize: 13,
    color: '#6b5344',
    marginTop: 4,
  },
  error: {
    color: '#b00020',
    marginBottom: 12,
  },
  log: {
    marginTop: 8,
  },
  logRow: {
    fontSize: 12,
    color: '#6b5344',
  },
  spinner: {
    marginTop: 12,
  },
  debugHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  debugReset: {
    fontSize: 12,
    color: '#c45c26',
    fontWeight: '600',
  },
  stepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  stepperLabel: {
    fontSize: 14,
    color: '#2c1810',
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepperBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#e8dfd4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2c1810',
  },
  stepperValue: {
    fontSize: 15,
    fontWeight: '600',
    color: '#2c1810',
    minWidth: 32,
    textAlign: 'center',
  },
});
