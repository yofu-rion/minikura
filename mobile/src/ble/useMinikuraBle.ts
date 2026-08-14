import {useCallback, useEffect, useRef, useState} from 'react';
import {PermissionsAndroid, Platform} from 'react-native';
import {BleManager, Device, Subscription} from 'react-native-ble-plx';
import {
  BAT_CHAR_UUID,
  DEFAULT_CONNECT_RSSI_THRESHOLD,
  DEFAULT_DISCONNECT_HOLD_SAMPLES,
  DEFAULT_DISCONNECT_RSSI_THRESHOLD,
  DEVICE_NAME_PREFIX,
  DOOR_ACTION_OPEN,
  DOOR_CMD_UUID,
  RSSI_POLL_INTERVAL_MS,
  SERVICE_UUID,
  STATUS_CHAR_UUID,
} from './constants';
import {ConnectionStatus, DoorStatus, UseMinikuraBleResult, parseStatusPacket} from './types';
import {bytesToBase64, base64ToBytes} from './base64';

const bleManager = new BleManager();

async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  const apiLevel = Platform.Version;
  if (typeof apiLevel === 'number' && apiLevel >= 31) {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
    return (
      result[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] ===
        PermissionsAndroid.RESULTS.GRANTED &&
      result[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] ===
        PermissionsAndroid.RESULTS.GRANTED
    );
  }
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

function encodeDoorCommand(doorIndex: number): string {
  return bytesToBase64(new Uint8Array([doorIndex, DOOR_ACTION_OPEN]));
}

export function useMinikuraBle(): UseMinikuraBleResult {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [battery, setBattery] = useState<number | null>(null);
  const [doorStatus, setDoorStatus] = useState<DoorStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [rssi, setRssi] = useState<number | null>(null);
  const [connectThreshold, setConnectThresholdState] = useState(
    DEFAULT_CONNECT_RSSI_THRESHOLD,
  );
  const [disconnectThreshold, setDisconnectThresholdState] = useState(
    DEFAULT_DISCONNECT_RSSI_THRESHOLD,
  );
  const [holdSamples, setHoldSamplesState] = useState(
    DEFAULT_DISCONNECT_HOLD_SAMPLES,
  );

  const connectThresholdRef = useRef(connectThreshold);
  const disconnectThresholdRef = useRef(disconnectThreshold);
  const holdSamplesRef = useRef(holdSamples);

  const setConnectThreshold = useCallback((value: number) => {
    connectThresholdRef.current = value;
    setConnectThresholdState(value);
  }, []);
  const setDisconnectThreshold = useCallback((value: number) => {
    disconnectThresholdRef.current = value;
    setDisconnectThresholdState(value);
  }, []);
  const setHoldSamples = useCallback((value: number) => {
    holdSamplesRef.current = value;
    setHoldSamplesState(value);
  }, []);
  const resetRssiSettings = useCallback(() => {
    setConnectThreshold(DEFAULT_CONNECT_RSSI_THRESHOLD);
    setDisconnectThreshold(DEFAULT_DISCONNECT_RSSI_THRESHOLD);
    setHoldSamples(DEFAULT_DISCONNECT_HOLD_SAMPLES);
  }, [setConnectThreshold, setDisconnectThreshold, setHoldSamples]);

  const connectedIdRef = useRef<string | null>(null);
  const scanningRef = useRef(false);
  const shutdownRef = useRef(false);
  const rssiTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const farSamplesRef = useRef(0);
  const statusSubRef = useRef<Subscription | null>(null);
  const batterySubRef = useRef<Subscription | null>(null);
  const disconnectSubRef = useRef<Subscription | null>(null);

  const stopRssiPoll = useCallback(() => {
    if (rssiTimerRef.current !== null) {
      clearInterval(rssiTimerRef.current);
      rssiTimerRef.current = null;
    }
    farSamplesRef.current = 0;
  }, []);

  const stopScan = useCallback(async () => {
    if (!scanningRef.current) {
      return;
    }
    scanningRef.current = false;
    try {
      bleManager.stopDeviceScan();
    } catch {
      // ignore
    }
  }, []);

  const cleanupSubscriptions = useCallback(() => {
    statusSubRef.current?.remove();
    statusSubRef.current = null;
    batterySubRef.current?.remove();
    batterySubRef.current = null;
    disconnectSubRef.current?.remove();
    disconnectSubRef.current = null;
  }, []);

  const startScanRef = useRef<(() => Promise<void>) | null>(null);

  const handleDisconnected = useCallback(() => {
    connectedIdRef.current = null;
    cleanupSubscriptions();
    stopRssiPoll();
    setBattery(null);
    setDoorStatus(null);
    setRssi(null);
    setStatus('idle');
    if (!shutdownRef.current) {
      void startScanRef.current?.();
    }
  }, [cleanupSubscriptions, stopRssiPoll]);

  const startRssiPoll = useCallback(
    (deviceId: string) => {
      stopRssiPoll();
      rssiTimerRef.current = setInterval(async () => {
        if (connectedIdRef.current !== deviceId) {
          stopRssiPoll();
          return;
        }
        try {
          const device = await bleManager.readRSSIForDevice(deviceId);
          const value = device.rssi ?? null;
          if (value !== null) {
            setRssi(value);
            if (value < disconnectThresholdRef.current) {
              farSamplesRef.current += 1;
              if (farSamplesRef.current >= holdSamplesRef.current) {
                farSamplesRef.current = 0;
                await bleManager.cancelDeviceConnection(deviceId);
              }
            } else {
              farSamplesRef.current = 0;
            }
          }
        } catch {
          // ignore transient errors
        }
      }, RSSI_POLL_INTERVAL_MS);
    },
    [stopRssiPoll],
  );

  const connectToDevice = useCallback(
    async (device: Device) => {
      setStatus('connecting');
      setDeviceName(device.name ?? device.localName ?? DEVICE_NAME_PREFIX);
      setErrorMessage(null);

      try {
        await stopScan();
        const connected = await device.connect({autoConnect: false});
        await connected.discoverAllServicesAndCharacteristics();

        connectedIdRef.current = connected.id;

        disconnectSubRef.current = bleManager.onDeviceDisconnected(
          connected.id,
          () => handleDisconnected(),
        );

        try {
          const batChar = await connected.readCharacteristicForService(
            SERVICE_UUID,
            BAT_CHAR_UUID,
          );
          if (batChar.value) {
            const raw = base64ToBytes(batChar.value);
            if (raw.length >= 1) {
              setBattery(raw[0]);
            }
          }
        } catch {
          // non-fatal
        }

        try {
          const statusChar = await connected.readCharacteristicForService(
            SERVICE_UUID,
            STATUS_CHAR_UUID,
          );
          if (statusChar.value) {
            const parsed = parseStatusPacket(statusChar.value);
            if (parsed) {
              setDoorStatus(parsed);
            }
          }
        } catch {
          // non-fatal
        }

        batterySubRef.current = bleManager.monitorCharacteristicForDevice(
          connected.id,
          SERVICE_UUID,
          BAT_CHAR_UUID,
          (error, characteristic) => {
            if (error || !characteristic?.value) {
              return;
            }
            const raw = base64ToBytes(characteristic.value);
            if (raw.length >= 1) {
              setBattery(raw[0]);
            }
          },
        );

        statusSubRef.current = bleManager.monitorCharacteristicForDevice(
          connected.id,
          SERVICE_UUID,
          STATUS_CHAR_UUID,
          (error, characteristic) => {
            if (error || !characteristic?.value) {
              return;
            }
            const parsed = parseStatusPacket(characteristic.value);
            if (parsed) {
              setDoorStatus(parsed);
            }
          },
        );

        setStatus('connected');
        startRssiPoll(connected.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '接続に失敗しました';
        setErrorMessage(msg);
        setStatus('idle');
        connectedIdRef.current = null;
        if (!shutdownRef.current) {
          void startScanRef.current?.();
        }
      }
    },
    [handleDisconnected, startRssiPoll, stopScan],
  );

  const startScan = useCallback(async () => {
    if (shutdownRef.current || connectedIdRef.current || scanningRef.current) {
      return;
    }

    const granted = await requestBlePermissions();
    if (!granted) {
      setErrorMessage('Bluetooth の権限が必要です');
      setStatus('error');
      return;
    }

    setErrorMessage(null);
    scanningRef.current = true;
    setStatus('watching');

    bleManager.startDeviceScan(
      [SERVICE_UUID],
      {allowDuplicates: true},
      (error, device) => {
        if (shutdownRef.current || !scanningRef.current) {
          return;
        }
        if (error) {
          setErrorMessage(error.message);
          scanningRef.current = false;
          setStatus('error');
          return;
        }
        if (!device) {
          return;
        }

        const name = device.name ?? device.localName ?? '';
        if (name && !name.startsWith(DEVICE_NAME_PREFIX)) {
          return;
        }

        if (typeof device.rssi === 'number') {
          setRssi(device.rssi);
          if (device.rssi < connectThresholdRef.current) {
            return;
          }
        }

        void connectToDevice(device);
      },
    );
  }, [connectToDevice]);

  useEffect(() => {
    startScanRef.current = startScan;
  }, [startScan]);

  useEffect(() => {
    shutdownRef.current = false;
    void startScan();

    return () => {
      shutdownRef.current = true;
      stopRssiPoll();
      void stopScan();
      cleanupSubscriptions();
      const id = connectedIdRef.current;
      if (id) {
        void bleManager.cancelDeviceConnection(id);
        connectedIdRef.current = null;
      }
    };
  }, [cleanupSubscriptions, startScan, stopRssiPoll, stopScan]);

  const rescan = useCallback(() => {
    void (async () => {
      await stopScan();
      stopRssiPoll();
      cleanupSubscriptions();
      const id = connectedIdRef.current;
      if (id) {
        try {
          await bleManager.cancelDeviceConnection(id);
        } catch {
          // ignore
        }
        connectedIdRef.current = null;
      }
      setBattery(null);
      setDoorStatus(null);
      setRssi(null);
      setStatus('idle');
      await startScan();
    })();
  }, [cleanupSubscriptions, startScan, stopRssiPoll, stopScan]);

  const disconnect = useCallback(() => {
    void (async () => {
      await stopScan();
      stopRssiPoll();
      cleanupSubscriptions();
      const id = connectedIdRef.current;
      if (id) {
        try {
          await bleManager.cancelDeviceConnection(id);
        } catch {
          // ignore
        }
        connectedIdRef.current = null;
      }
      setBattery(null);
      setDoorStatus(null);
      setRssi(null);
      setStatus('idle');
    })();
  }, [cleanupSubscriptions, stopRssiPoll, stopScan]);

  const openDoor = useCallback(async (doorIndex: number) => {
    const id = connectedIdRef.current;
    if (!id) {
      setErrorMessage('接続されていません');
      return;
    }
    try {
      await bleManager.writeCharacteristicWithResponseForDevice(
        id,
        SERVICE_UUID,
        DOOR_CMD_UUID,
        encodeDoorCommand(doorIndex),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '扉の操作に失敗しました';
      setErrorMessage(msg);
    }
  }, []);

  return {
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
  };
}
