import { NativeModules, NativeEventEmitter } from 'react-native';
import { ScanCallback, ConnectionCallback, NotifyCallback, ServiceDiscoveredCallback, SensorReading } from './BleService';

const { MinewBleModule } = NativeModules;
const emitter = new NativeEventEmitter(MinewBleModule);

class BleService {
  private scanSub: any = null;
  private connSub: any = null;
  private notifySub: any = null;
  private servicesSub: any = null;

  startScan(callback: ScanCallback) {
    this.scanSub?.remove();
    this.scanSub = emitter.addListener(
      'onDevicesUpdated',
      (devices: SensorReading[]) => callback(devices)
    );
    MinewBleModule.startScan();
  }

  stopScan() {
    MinewBleModule.stopScan();
    this.scanSub?.remove();
    this.scanSub = null;
  }

  onConnectionChange(callback: ConnectionCallback) {
    this.connSub?.remove();
    this.connSub = emitter.addListener(
      'onConnectionChange',
      ({ mac, state }: { mac: string; state: string }) => callback(mac, state)
    );
  }

  connectToDevice(mac: string, secretKey: string) {
    MinewBleModule.connectToDevice(mac, secretKey);
  }

  disconnectDevice(mac: string) {
    MinewBleModule.disconnectDevice(mac);
  }

  onNotifyData(callback: NotifyCallback) {
    this.notifySub?.remove();
    this.notifySub = emitter.addListener(
      'onNotifyData',
      ({ mac, uuid, data }: { mac: string; uuid: string; data: string }) => callback(mac, uuid, data)
    );
  }

  onServicesDiscovered(callback: ServiceDiscoveredCallback) {
    this.servicesSub?.remove();
    this.servicesSub = emitter.addListener(
      'onServicesDiscovered',
      ({ mac }: { mac: string }) => callback(mac)
    );
  }

  onHistoryDataReceived(callback: (mac: string, data: any[]) => void) {
    emitter.addListener(
      'onHistoryDataReceived',
      ({ mac, history }: { mac: string; history: any[] }) => callback(mac, history)
    );
  }

  onConfigResult(callback: (mac: string, success: boolean, type: string) => void) {
    emitter.addListener(
      'onConfigResult',
      ({ mac, success, type }: { mac: string; success: boolean; type: string }) => callback(mac, success, type)
    );
  }

  readHistoryData(mac: string) {
    MinewBleModule.readHistoryData(mac);
  }

  setTemperatureUnit(mac: string, isCelsius: boolean) {
    MinewBleModule.setTemperatureUnit(mac, isCelsius);
  }

  async setOpenHistoryDataStore(mac: string, isOpen: boolean): Promise<boolean> {
    return await MinewBleModule.setOpenHistoryDataStore(mac, isOpen);
  }

  sendCommand(mac: string, serviceUuid: string, charUuid: string, hexData: string) {
    MinewBleModule.sendCommand(mac, serviceUuid, charUuid, hexData);
  }

  removeAllListeners() {
    emitter.removeAllListeners('onDevicesUpdated');
    emitter.removeAllListeners('onConnectionChange');
    emitter.removeAllListeners('onNotifyData');
    emitter.removeAllListeners('onServicesDiscovered');
    emitter.removeAllListeners('onHistoryDataReceived');
    emitter.removeAllListeners('onConfigResult');
  }
}

export const bleService = new BleService();
