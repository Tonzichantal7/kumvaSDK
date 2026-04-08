import React, { useCallback, useState, useRef, useEffect } from 'react';
import {
  View, Text, StyleSheet,
  TouchableOpacity, ScrollView,
  Platform, PermissionsAndroid, Modal,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  getAllDevices,
  saveReading, Device, updateDeviceSyncTime,
  getReadingsForDevice, Reading,
} from '../database/deviceRepository';
import { bleService } from '../ble/RealBleService';
import { SensorReading } from '../ble/BleService';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

type DashboardItem = Device & {
  online:        boolean;
  temperature?:  number;
  humidity?:     number;
  battery?:      number;
  rssi?:         number;
  warningStatus?: string;
};

const CATEGORIES = ['Freezer', 'Cold Room', 'Fridge', 'General Area'] as const;
const SYNC_INTERVAL_MS = 1 * 60 * 1000; // 1 minute
const AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_SECRET_KEY = 'minewtech1234567';

async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    if (Platform.Version >= 31) {
      const granted = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      ]);
      return Object.values(granted).every(v => v === PermissionsAndroid.RESULTS.GRANTED);
    } else {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
      return result === PermissionsAndroid.RESULTS.GRANTED;
    }
  } catch {
    return false;
  }
}

export default function DashboardScreen() {
  const [devices,    setDevices]    = useState<DashboardItem[]>([]);
  const [discovered, setDiscovered] = useState<SensorReading[]>([]);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const lastSyncTimes = useRef<Record<string, number>>({});
  const pendingAutoSync = useRef<Record<string, boolean>>({});
  const navigation = useNavigation<NavProp>();
  const [cachedReadings, setCachedReadings] = useState<Record<string, Reading | null>>({});

  const refreshDevices = useCallback(() => {
    getAllDevices().then(registered => {
      setDevices(registered.map(d => ({ ...d, online: false })));
    });
  }, []);

  const scheduleAutoSync = useCallback((device: DashboardItem) => {
    if (!device.online) return;
    const now = Date.now();
    const lastSynced = device.last_synced_at ? new Date(device.last_synced_at).getTime() : 0;
    if (now - lastSynced < AUTO_SYNC_INTERVAL_MS) return;
    if (pendingAutoSync.current[device.mac]) return;
    pendingAutoSync.current[device.mac] = true;
    const secretKey = device.secret_key?.trim() || DEFAULT_SECRET_KEY;
    bleService.connectToDevice(device.mac, secretKey);
  }, []);

 const startBle = useCallback(async () => {
    const ok = await requestBlePermissions();
    if (!ok) {
      setShowPermissionModal(true);
      return;
    }
    setShowPermissionModal(false);

    bleService.stopScan();
    bleService.startScan((liveDevices: SensorReading[]) => {
      const liveMap = new Map(liveDevices.map(d => [d.mac, d]));
      const now = Date.now();

      // 1. Update registered devices
      setDevices(prev => {
        const readyForSync: DashboardItem[] = [];
        const updated = prev.map(device => {
          const live = liveMap.get(device.mac);
          if (!live) {
            return { ...device, online: false };
          }
          const outOfRange = live.temperature < device.min_temp || live.temperature > device.max_temp;
          const warning = outOfRange ? 'AbNormal' : 'Normal';

          // Throttle saving
          const lastSync = lastSyncTimes.current[device.mac] || 0;
          if (now - lastSync >= SYNC_INTERVAL_MS) {
            lastSyncTimes.current[device.mac] = now;
            saveReading({
              mac:            device.mac,
              temperature:    live.temperature,
              humidity:       live.humidity,
              battery:        live.battery,
            }).catch(() => {});
          }

          const updatedDevice = {
            ...device,
            online:        true,
            temperature:   live.temperature,
            humidity:      live.humidity,
            battery:       live.battery,
            rssi:          live.rssi,
            warningStatus: warning,
          };
          readyForSync.push(updatedDevice);
          return updatedDevice;
        });

        const registeredMacs = new Set(updated.map(d => d.mac));
        const newlyDiscovered = liveDevices.filter(d => !registeredMacs.has(d.mac));
        setDiscovered(newlyDiscovered);
        readyForSync.forEach(device => scheduleAutoSync(device));
        return updated;
      });
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshDevices();
      startBle();
      return () => bleService.stopScan();
    }, [refreshDevices, startBle])
  );

  useEffect(() => {
    const removeConn = bleService.onConnectionChange((mac, state) => {
      if (state === 'connected_complete' && pendingAutoSync.current[mac]) {
        bleService.readHistoryData(mac);
      }
      if (state === 'disconnected') {
        pendingAutoSync.current[mac] = false;
      }
    });
    return removeConn;
  }, []);

  useEffect(() => {
    const removeHistory = bleService.onHistoryDataReceived(async (mac, history) => {
      if (!pendingAutoSync.current[mac]) {
        return;
      }
      pendingAutoSync.current[mac] = false;
      await updateDeviceSyncTime(mac);
      refreshDevices();
      bleService.disconnectDevice(mac);
    });
    return removeHistory;
  }, [refreshDevices]);

  useEffect(() => {
    if (devices.length === 0) {
      return;
    }
    Promise.all(devices.map(device =>
      getReadingsForDevice(device.mac, 1).then(rows => rows[0] ?? null)
    )).then(results => {
      const map: Record<string, Reading | null> = {};
      devices.forEach((device, idx) => {
        map[device.mac] = results[idx];
      });
      setCachedReadings(map);
    });
  }, [devices]);

  const renderEmptyState = () => (
    <View style={s.emptyContainer}>
      <View style={s.emptyIconCircle}>
        <MaterialDesignIcons name="bluetooth-off" size={42} color="#8B5CF6" />
      </View>
      <Text style={s.emptyTitle}>No devices added yet</Text>
      <Text style={s.emptySubText}>
        Start monitoring your storage environment by connecting your first BLE sensor. Track incidents and view real-time data.
      </Text>
      <TouchableOpacity style={s.primaryBtn} onPress={() => navigation.navigate('ScanQR')}>
        <MaterialDesignIcons name="plus-circle-outline" size={18} color="white" style={{ marginRight: 8 }} />
        <Text style={s.primaryBtnText}>Add Device (QR)</Text>
      </TouchableOpacity>
      <Text style={s.emptyFooter}>CONNECTED INFRASTRUCTURE STARTS HERE</Text>
    </View>
  );

  const groupedOnline = CATEGORIES
    .map(cat => ({ category: cat, items: devices.filter(d => d.category === cat && d.online) }))
    .filter(g => g.items.length > 0);
  const groupedOffline = CATEGORIES
    .map(cat => ({ category: cat, items: devices.filter(d => d.category === cat && !d.online) }))
    .filter(g => g.items.length > 0);
  const handleCardPress = useCallback((mac: string) => {
    navigation.navigate('DeviceDetail', { mac });
  }, [navigation]);

  const handleManualSync = useCallback((device: DashboardItem) => {
    const secretKey = device.secret_key?.trim() || DEFAULT_SECRET_KEY;
    pendingAutoSync.current[device.mac] = true;
    bleService.connectToDevice(device.mac, secretKey);
  }, []);

  const renderSection = (title: string, groups: { category: string; items: DashboardItem[] }[], isOnline: boolean) => {
    if (groups.length === 0) return null;
    return (
      <View style={{ marginTop: 10 }}>
        <Text style={[s.sectionTitle, { marginBottom: 8 }]}>{title}</Text>
        {groups.map(group => (
          <View key={`${title}-${group.category}`} style={s.group}>
            <Text style={s.groupTitle}>{group.category}</Text>
            {group.items.map(item => (
              <TouchableOpacity
                key={item.mac}
                style={s.card}
                onPress={() => handleCardPress(item.mac)}
              >
                <View style={s.cardRow}>
                  <Text style={s.deviceName}>{item.name}</Text>
                  <View style={[s.statusDot, isOnline ? s.statusDotOnline : s.statusDotOffline]} />
                </View>
                {item.online ? (
                  <>
                  <View style={s.readingsRow}>
                    <View style={s.readingBox}>
                      <MaterialDesignIcons name="thermometer" size={20} color="#8B5CF6" />
                      <Text style={s.readingValue}>
                        {((item.temperature ?? cachedReadings[item.mac]?.temperature) !== undefined &&
                          !isNaN((item.temperature ?? cachedReadings[item.mac]?.temperature) as number)
                        )
                          ? ((item.temperature ?? cachedReadings[item.mac]?.temperature) as number).toFixed(1)
                          : '--'}
                      </Text>
                      <Text style={s.readingUnit}>°C</Text>
                    </View>
                    <View style={s.divider} />
                    <View style={s.readingBox}>
                      <MaterialDesignIcons name="water-percent" size={20} color="#0EA5E9" />
                      <Text style={[s.readingValue, { color: '#0EA5E9' }]}>
                        {((item.humidity ?? cachedReadings[item.mac]?.humidity) !== undefined &&
                          !isNaN((item.humidity ?? cachedReadings[item.mac]?.humidity) as number)
                        )
                          ? ((item.humidity ?? cachedReadings[item.mac]?.humidity) as number).toFixed(1)
                          : '--'}
                      </Text>
                      <Text style={[s.readingUnit, { color: '#0EA5E9' }]}>%</Text>
                    </View>
                  </View>
                    <View style={[s.readingsRow, { marginTop: 8 }]}>
                      <View style={s.readingBox}>
                        <MaterialDesignIcons name="battery-70" size={18} color="#64748B" />
                        <Text style={s.advText}>
                          {item.battery !== undefined ? `${item.battery}%` : '--'}
                        </Text>
                      </View>
                      <View style={s.dividerSmall} />
                      <View style={s.readingBox}>
                        <MaterialDesignIcons name="signal-variant" size={18} color="#64748B" />
                        <Text style={s.advText}>
                          {item.rssi !== undefined ? `${item.rssi} dBm` : '--'}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity style={s.syncBtn} onPress={() => handleManualSync(item)}>
                      <MaterialDesignIcons name="sync" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={s.syncBtnText}>Sync Now</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </TouchableOpacity>
            ))}
          </View>
        ))}
      </View>
    );
  };

  return (
    <View style={s.container}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 100 }}>
        {renderSection('Online Sensors', groupedOnline, true)}
        {renderSection('Offline Sensors', groupedOffline, false)}

        {/* Discovered Nearby Section */}
        {discovered.length > 0 && (
          <View style={s.discoveredSection}>
            <Text style={s.groupTitle}>Nearby Sensors Found ({discovered.length})</Text>
            {discovered.map(item => (
              <View key={item.mac} style={s.discoveredCard}>
                <View style={s.discoveredInfo}>
                  <Text style={s.discoveredName}>{item.name}</Text>
                  <Text style={s.discoveredMac}>{item.mac}</Text>
                  <View style={s.readingsMinor}>
                     <MaterialDesignIcons name="thermometer" size={12} color="#8B5CF6" />
                     <Text style={s.readingMinorText}>{item.temperature?.toFixed(1) || '--'}°C</Text>
                     <View style={{ width: 8 }} />
                     <MaterialDesignIcons name="water-percent" size={12} color="#0EA5E9" />
                     <Text style={s.readingMinorText}>{item.humidity?.toFixed(1) || '--'}%</Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={s.miniBtn}
                  onPress={() => navigation.navigate('ConfigureDevice', { mac: item.mac, secretKey: '' })}
                >
                  <Text style={s.miniBtnText}>Configure</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        {devices.length === 0 && discovered.length === 0 && renderEmptyState()}

        {devices.length > 0 && (
          <TouchableOpacity style={[s.primaryBtn, { marginTop: 20 }]} onPress={() => navigation.navigate('ScanQR')}>
             <MaterialDesignIcons name="qrcode-scan" size={18} color="white" style={{ marginRight: 8 }} />
             <Text style={s.primaryBtnText}>Add Another (QR)</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Fake Bottom Tab Bar purely for visual match to Kumva Insights */}
      <View style={s.bottomTabs}>
        <View style={s.tabItem}>
            <MaterialDesignIcons name="view-dashboard" size={24} color="#8B5CF6" />
            <Text style={[s.tabText, { color: '#8B5CF6' }]}>DASHBOARD</Text>
        </View>
        <View style={s.tabItem}>
            <MaterialDesignIcons name="poll" size={24} color="#94A3B8" />
            <Text style={s.tabText}>REPORTS</Text>
        </View>
        <View style={s.tabItem}>
            <MaterialDesignIcons name="alert" size={24} color="#94A3B8" />
            <Text style={s.tabText}>INCIDENTS</Text>
        </View>
      </View>

      {/* Permission Modal */}
      <Modal visible={showPermissionModal} transparent animationType="fade">
        <View style={s.modalOverlay}>
            <View style={s.modalContent}>
                <View style={s.modalIcon}>
                  <MaterialDesignIcons name="bluetooth" size={32} color="#3B82F6" />
                </View>
                <Text style={s.modalTitle}>Enable Bluetooth</Text>
                <Text style={s.modalBody}>
                  Bluetooth permission is required. Please enable it to continue detecting Kumva Insights sensors.
                </Text>
                <TouchableOpacity style={s.modalBtnPrimary} onPress={startBle}>
                  <Text style={s.modalBtnTextPrimary}>Enable Bluetooth</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.modalBtnSecondary} onPress={() => setShowPermissionModal(false)}>
                  <Text style={s.modalBtnTextSecondary}>Cancel</Text>
                </TouchableOpacity>
            </View>
        </View>
      </Modal>

    </View>
  );
}

const s = StyleSheet.create({
  container:      { flex: 1, backgroundColor: '#FFFFFF', paddingHorizontal: 16 },
  group:          { marginBottom: 20 },
  groupTitle:     { fontSize: 14, fontWeight: '600', color: '#64748B', marginBottom: 10, textTransform: 'uppercase' },
  sectionTitle:   { fontSize: 14, fontWeight: '700', color: '#1E1E2A' },
  statusDot:      { width: 12, height: 12, borderRadius: 6, marginLeft: 8 },
  statusDotOnline:{ backgroundColor: '#10B981' },
  statusDotOffline:{ backgroundColor: '#EF4444' },
  card:           { backgroundColor: '#F8FAFC', borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: '#F1F5F9' },
  cardRow:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  deviceName:     { fontSize: 16, fontWeight: '700', color: '#1E293B', flex: 1 },
  readingsRow:    { flexDirection: 'row', alignItems: 'center' },
  readingBox:     { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  readingValue:   { fontSize: 18, fontWeight: '700', color: '#8B5CF6' },
  readingUnit:    { fontSize: 10, fontWeight: 'bold', color: '#8B5CF6', marginLeft: 1 },
  divider:        { width: 1, height: 20, backgroundColor: '#E2E8F0', marginHorizontal: 12 },
  dividerSmall:   { width: 1, height: 14, backgroundColor: '#E2E8F0', marginHorizontal: 12 },
  advText:        { fontSize: 13, color: '#64748B', fontWeight: '500' },
  syncBtn:        {
    marginTop: 12,
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBtnText:    { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  emptyContainer: { alignItems: 'center', marginTop: 60, paddingHorizontal: 20 },
  emptyIconCircle: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#F5F3FF', justifyContent: 'center', alignItems: 'center', marginBottom: 20 },
  emptyTitle:     { fontSize: 20, fontWeight: '700', color: '#1E293B', marginBottom: 12 },
  emptySubText:   { fontSize: 14, color: '#64748B', textAlign: 'center', lineHeight: 22, marginBottom: 32 },
  primaryBtn:     { backgroundColor: '#8B5CF6', borderRadius: 12, padding: 16, width: '100%', flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  primaryBtnText: { color: 'white', fontWeight: 'bold', fontSize: 15 },
  emptyFooter:    { fontSize: 10, color: '#94A3B8', fontWeight: '600', letterSpacing: 1, marginTop: 40 },
  bottomTabs:     { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#F1F5F9', backgroundColor: 'white', paddingVertical: 12, position: 'absolute', bottom: 0, left: 0, right: 0 },
  tabItem:        { flex: 1, alignItems: 'center', gap: 4 },
  tabText:        { fontSize: 10, fontWeight: '700', color: '#94A3B8' },
  modalOverlay:   { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.4)', justifyContent: 'center', padding: 24 },
  modalContent:   { backgroundColor: 'white', borderRadius: 24, padding: 24, alignItems: 'center' },
  modalIcon:      { width: 64, height: 64, borderRadius: 32, backgroundColor: '#EFF6FF', justifyContent: 'center', alignItems: 'center', marginBottom: 20 },
  modalTitle:     { fontSize: 20, fontWeight: '700', color: '#1E293B', marginBottom: 12 },
  modalBody:      { fontSize: 14, color: '#64748B', textAlign: 'center', lineHeight: 22, marginBottom: 24 },
  modalBtnPrimary: { backgroundColor: '#8B5CF6', padding: 16, borderRadius: 12, width: '100%', alignItems: 'center', marginBottom: 12 },
  modalBtnTextPrimary: { color: 'white', fontWeight: '700', fontSize: 15 },
  modalBtnSecondary: { padding: 16, width: '100%', alignItems: 'center', backgroundColor: '#F8FAFC', borderRadius: 12 },
  modalBtnTextSecondary: { color: '#64748B', fontWeight: '600', fontSize: 15 },
  discoveredSection:    { marginTop: 10, marginBottom: 20 },
  discoveredCard:       {
    backgroundColor: '#F1F5F9', borderRadius: 12, padding: 12,
    marginBottom: 8, flexDirection: 'row', alignItems: 'center',
    borderWidth: 1, borderColor: '#E2E8F0',
  },
  discoveredInfo:       { flex: 1 },
  discoveredName:       { fontSize: 14, fontWeight: '700', color: '#1E293B' },
  discoveredMac:        { fontSize: 11, color: '#64748B', fontFamily: 'monospace' },
  readingsMinor:        { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  readingMinorText:     { fontSize: 11, color: '#64748B', marginLeft: 2 },
  miniBtn:              { backgroundColor: '#4C72E6', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  miniBtnText:          { color: 'white', fontSize: 12, fontWeight: 'bold' },
});
