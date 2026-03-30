import React, { useCallback, useState, useRef } from 'react';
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
  getAllDevices, deleteDevice,
  saveReading, Device,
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
  const navigation = useNavigation<NavProp>();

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
      setDevices(prev =>
        prev.map(device => {
          const live = liveMap.get(device.mac);
          if (live) {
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

            return {
              ...device,
              online:        true,
              temperature:   live.temperature,
              humidity:      live.humidity,
              battery:       live.battery,
              rssi:          live.rssi,
              warningStatus: warning,
            };
          }
          return { ...device, online: false };
        })
      );

      // 2. Identify discovered but unregistered sensors
      const registeredMacs = new Set(devices.map(d => d.mac));
      const newlyDiscovered = liveDevices.filter(d => !registeredMacs.has(d.mac));
      setDiscovered(newlyDiscovered);
    });
  }, [devices]);

  useFocusEffect(
    useCallback(() => {
      getAllDevices().then(registered => {
        setDevices(registered.map(d => ({ ...d, online: false })));
        startBle();
      });
      return () => bleService.stopScan();
    }, [startBle])
  );

  const activeSensors = devices.filter(d => d.online).length;
  const batteryAvg = devices.filter(d => d.online && d.battery).reduce((sum, d) => sum + (d.battery || 0), 0) / (activeSensors || 1);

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

  const renderHeader = () => {
    if (devices.length === 0) return null;
    return (
      <View style={s.statsHeader}>
         <View style={s.statBox}>
            <Text style={s.statLabel}>Active Sensors</Text>
            <Text style={s.statValue}>{activeSensors}</Text>
         </View>
         <View style={s.statBox}>
            <Text style={s.statLabel}>Battery Avg</Text>
            <Text style={s.statValue}>{activeSensors ? Math.round(batteryAvg) + '%' : '--'}</Text>
         </View>
      </View>
    );
  };

  const grouped = CATEGORIES
    .map(cat => ({ category: cat, items: devices.filter(d => d.category === cat) }))
    .filter(g => g.items.length > 0);

  return (
    <View style={s.container}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 100 }}>
        {renderHeader()}

        {grouped.length > 0 && (
          <View style={{ marginTop: 10 }}>
            {grouped.map(group => (
              <View key={group.category} style={s.group}>
                <Text style={s.groupTitle}>{group.category}</Text>
                {group.items.map(item => (
                  <TouchableOpacity
                    key={item.mac}
                    style={s.card}
                    onPress={() => navigation.navigate('DeviceDetail', { mac: item.mac })}
                  >
                    <View style={s.cardRow}>
                      <Text style={s.deviceName}>{item.name}</Text>
                      <View style={[s.dot, { backgroundColor: item.online ? '#10B981' : '#94A3B8' }]} />
                    </View>
              
                    {item.online ? (
                      <View>
                        <View style={s.readingsRow}>
                          <View style={s.readingBox}>
                            <MaterialDesignIcons name="thermometer" size={20} color="#8B5CF6" />
                            <Text style={s.readingValue}>
                              {item.temperature !== undefined && !isNaN(item.temperature) ? item.temperature.toFixed(1) : '--'}
                            </Text>
                            <Text style={s.readingUnit}>°C</Text>
                          </View>
                          <View style={s.divider} />
                          <View style={s.readingBox}>
                            <MaterialDesignIcons name="water-percent" size={20} color="#0EA5E9" />
                            <Text style={[s.readingValue, { color: '#0EA5E9' }]}>
                              {item.humidity !== undefined && !isNaN(item.humidity) ? item.humidity.toFixed(1) : '--'}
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
                      </View>
                    ) : (
                      <Text style={s.offline}>Offline - Not in range</Text>
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            ))}
          </View>
        )}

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
  statsHeader:    { flexDirection: 'row', gap: 12, marginVertical: 16 },
  statBox:        { flex: 1, backgroundColor: '#F1F5F9', borderRadius: 12, padding: 16, alignItems: 'center' },
  statLabel:      { fontSize: 13, color: '#64748B', fontWeight: '500' },
  statValue:      { fontSize: 24, fontWeight: '700', color: '#1E293B', marginTop: 4 },
  group:          { marginBottom: 20 },
  groupTitle:     { fontSize: 14, fontWeight: '600', color: '#64748B', marginBottom: 10, textTransform: 'uppercase' },
  card:           { backgroundColor: '#F8FAFC', borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: '#F1F5F9' },
  cardRow:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  deviceName:     { fontSize: 16, fontWeight: '700', color: '#1E293B', flex: 1 },
  dot:            { width: 10, height: 10, borderRadius: 5 },
  readingsRow:    { flexDirection: 'row', alignItems: 'center' },
  readingBox:     { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  readingValue:   { fontSize: 18, fontWeight: '700', color: '#8B5CF6' },
  readingUnit:    { fontSize: 10, fontWeight: 'bold', color: '#8B5CF6', marginLeft: 1 },
  divider:        { width: 1, height: 20, backgroundColor: '#E2E8F0', marginHorizontal: 12 },
  dividerSmall:   { width: 1, height: 14, backgroundColor: '#E2E8F0', marginHorizontal: 12 },
  advText:        { fontSize: 13, color: '#64748B', fontWeight: '500' },
  offline:        { color: '#94A3B8', fontSize: 13 },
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
