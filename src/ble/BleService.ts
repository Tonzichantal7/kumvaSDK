export type SensorReading = {
  mac:           string;
  identifier:    string;
  name:          string;
  temperature:   number;
  humidity:      number;
  battery:       number;
  rssi:          number;
  warningStatus: 'Normal' | 'AbNormal';
  firmVersion:   string;
};

export type ScanCallback       = (devices: SensorReading[]) => void;
export type ConnectionCallback = (mac: string, state: string) => void;
export type NotifyCallback     = (mac: string, uuid: string, data: string) => void;
export type ServiceDiscoveredCallback = (mac: string) => void;
export type HistoryCallback    = (mac: string, data: { temperature: number; humidity: number; timestamp: number }[]) => void;
export type ConfigCallback     = (mac: string, success: boolean, type: string) => void;

export interface BleService {
  startScan(callback: ScanCallback): void;
  stopScan(): void;
  connectToDevice(mac: string, key?: string): void;
  disconnectDevice(mac: string): void;
  onConnectionChange(callback: ConnectionCallback): void;
  onServicesDiscovered(callback: ServiceDiscoveredCallback): void;
  onNotifyData(callback: NotifyCallback): void;
  onHistoryDataReceived(callback: HistoryCallback): void;
  onConfigResult(callback: ConfigCallback): void;
  readHistoryData(mac: string): void;
  setTemperatureUnit(mac: string, isCelsius: boolean): void;
  sendCommand(mac: string, service: string, characteristic: string, data: string): void;
}
