import { NativeModules, NativeEventEmitter } from 'react-native';

const { MinewBleModule } = NativeModules;
const bleEvents = new NativeEventEmitter(MinewBleModule);

// Start scanning for devices
export const startScan = () => {
  MinewBleModule.startScan();
};

// Stop scanning
export const stopScan = () => {
  MinewBleModule.stopScan();
};

// Connect to a device
export const connect = (macAddress: string) => {
  MinewBleModule.connect(macAddress);
};

// Disconnect from a device
export const disConnect = (macAddress: string) => {
  MinewBleModule.disConnect(macAddress);
};

// Send password to device
export const sendPassword = (macAddress: string, password: string) => {
  MinewBleModule.sendPassword(macAddress, password);
};

// Read historical data (temperature/humidity)
export const readThHistoryData = (macAddress: string) => {
  MinewBleModule.readThHistoryData(macAddress);
};

// Read historical data (door sensor)
export const readDoorHistoryData = (macAddress: string) => {
  MinewBleModule.readDoorHistoryData(macAddress);
};

// Listen for scan results
export const onScanResult = (callback: (devices: any[]) => void) => {
  return bleEvents.addListener('onScanSensorResult', callback);
};

// Listen for connection state changes
export const onConnState = (callback: (event: any) => void) => {
  return bleEvents.addListener('onConnState', callback);
};

// Listen for historical data
export const onThHistoryData = (callback: (data: any[]) => void) => {
  return bleEvents.addListener('onThHistoryData', callback);
};

export const onDoorHistoryData = (callback: (data: any[]) => void) => {
  return bleEvents.addListener('onDoorHistoryData', callback);
};
