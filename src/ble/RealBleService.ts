import { NativeModules, NativeEventEmitter, EmitterSubscription } from 'react-native';
import { ScanCallback, ConnectionCallback, NotifyCallback, ServiceDiscoveredCallback, SensorReading } from './BleService';

const { MinewBleModule } = NativeModules;
const emitter = new NativeEventEmitter(MinewBleModule);

class BleService {
  private scanSub: EmitterSubscription | null = null;
  private connSubs: EmitterSubscription[] = [];
  private notifySub: EmitterSubscription | null = null;
  private servicesSub: EmitterSubscription | null = null;
  private historySubs: EmitterSubscription[] = [];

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
    const sub = emitter.addListener(
      'onConnectionChange',
      ({ mac, state }: { mac: string; state: string }) => callback(mac, state)
    );
    this.connSubs.push(sub);
    return () => {
      sub.remove();
      this.connSubs = this.connSubs.filter(s => s !== sub);
    };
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
    const sub = emitter.addListener(
      'onHistoryDataReceived',
      ({ mac, history }: { mac: string; history: any[] }) => callback(mac, history)
    );
    this.historySubs.push(sub);
    return () => {
      sub.remove();
      this.historySubs = this.historySubs.filter(s => s !== sub);
    };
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
    this.connSubs.forEach(sub => sub.remove());
    this.connSubs = [];
    emitter.removeAllListeners('onNotifyData');
    emitter.removeAllListeners('onServicesDiscovered');
    this.historySubs.forEach(sub => sub.remove());
    this.historySubs = [];
    emitter.removeAllListeners('onConfigResult');
  }
}

export const bleService = new BleService();
