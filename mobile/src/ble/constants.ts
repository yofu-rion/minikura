export const SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const DOOR_CMD_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
export const BAT_CHAR_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
export const STATUS_CHAR_UUID = '6e400004-b5a3-f393-e0a9-e50e24dcca9e';

export const DEVICE_NAME_PREFIX = 'Minikura';

/** Runtime-adjustable in the app's debug panel; these are just the starting values. */
export const DEFAULT_CONNECT_RSSI_THRESHOLD = -35;
export const DEFAULT_DISCONNECT_RSSI_THRESHOLD = -45;
export const DEFAULT_DISCONNECT_HOLD_SAMPLES = 3;
export const RSSI_POLL_INTERVAL_MS = 1500;

export const DOOR_COUNT = 4;
export const DOOR_ACTION_OPEN = 0x01;

/** PCF8575 pin for each door's limit switch */
export const LIMIT_PINS = [0, 4, 5, 7] as const;

export const RESULT_OK = 0;
export const RESULT_SW_OFF = 1;
export const RESULT_COOLDOWN = 2;
export const RESULT_INVALID = 3;

export const RESULT_LABEL: Record<number, string> = {
  [RESULT_OK]: 'OK',
  [RESULT_SW_OFF]: 'SW OFF',
  [RESULT_COOLDOWN]: 'クールダウン',
  [RESULT_INVALID]: '無効',
};
