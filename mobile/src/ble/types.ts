import {LIMIT_PINS} from './constants';
import {base64ToBytes} from './base64';

export type ConnectionStatus =
  | 'idle'
  | 'watching'
  | 'connecting'
  | 'connected'
  | 'error';

export interface DoorStatus {
  limitSwitchMask: number;
  angles: number[];
  lastResult: number;
  lastDoorIndex: number;
}

export interface UseMinikuraBleResult {
  status: ConnectionStatus;
  battery: number | null;
  doorStatus: DoorStatus | null;
  errorMessage: string | null;
  deviceName: string | null;
  rssi: number | null;
  rescan: () => void;
  disconnect: () => void;
  openDoor: (doorIndex: number) => Promise<void>;
  connectThreshold: number;
  disconnectThreshold: number;
  holdSamples: number;
  setConnectThreshold: (value: number) => void;
  setDisconnectThreshold: (value: number) => void;
  setHoldSamples: (value: number) => void;
  resetRssiSettings: () => void;
}

export function parseStatusPacket(base64: string): DoorStatus | null {
  const bytes = base64ToBytes(base64);
  if (bytes.length < 7) {
    return null;
  }
  return {
    limitSwitchMask: bytes[0],
    angles: [bytes[1], bytes[2], bytes[3], bytes[4]],
    lastResult: bytes[5],
    lastDoorIndex: bytes[6],
  };
}

export function isLimitOn(mask: number, doorIndex: number): boolean {
  const pin = LIMIT_PINS[doorIndex];
  return (mask & (1 << pin)) !== 0;
}
