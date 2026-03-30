import React, { useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, ActivityIndicator, Dimensions, Alert,
  Modal, TextInput,
} from 'react-native';
import { useRoute, useNavigation, RouteProp, useFocusEffect } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LineChart } from 'react-native-chart-kit';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  getDeviceByMac, getIncidentCount,
  getReadingsLast7Days, getReadingsForDevice,
  saveReading, Device, Reading,
} from '../database/deviceRepository';
import { bleService } from '../ble/RealBleService';
import { SensorReading } from '../ble/BleService';

type Params = { mac: string };
type NavProp = NativeStackNavigationProp<RootStackParamList>;

const SCREEN_W = Dimensions.get('window').width;

function buildChartData(readings: Reading[], deviceMin = 0, deviceMax = 30) {
  const byDay: Record<string, number[]> = {};
  const today = new Date();
  
  // Pre-fill 7 days: today + last 6 days
  const days: string[] = [];
  const dayLabels: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(today.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    days.push(dateStr);
    byDay[dateStr] = [];
    // Format label as "20 Mar"
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    dayLabels.push(`${d.getDate()} ${months[d.getMonth()]}`);
  }

  readings.forEach(r => {
    const day = (r.recorded_at ?? '').slice(0, 10);
    if (byDay[day]) {
      byDay[day].push(r.temperature);
    }
  });

  const data = days.map(d => {
    const vals = byDay[d];
    if (vals.length === 0) return 0;
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return parseFloat(avg.toFixed(1));
  });

  return { labels: dayLabels, data, yMin: deviceMin - 5, yMax: deviceMax + 5 };
}

export default function DeviceDetailScreen() {
  const route      = useRoute<RouteProp<{ params: Params }, 'params'>>();
  const navigation = useNavigation<NavProp>();
  const { mac }    = route.params;

  const [device,    setDevice]    = useState<Device | null>(null);
  const [incidents, setIncidents] = useState(0);
  const [latest,    setLatest]    = useState<Reading | null>(null);
  const [live,      setLive]      = useState<SensorReading | null>(null);
  const [chartData, setChartData] = useState<{ labels: string[]; data: number[]; yMin: number; yMax: number } | null>(null);
  const [loading,   setLoading]   = useState(true);

  const [connState, setConnState] = useState<'disconnected' | 'connected' | 'connecting' | 'connected_complete'>('disconnected');
  const [syncing,   setSyncing]   = useState(false);
  const syncingRef = React.useRef(false);

  const load = useCallback(async () => {
    const [dev, count, week, recent] = await Promise.all([
      getDeviceByMac(mac),
      getIncidentCount(mac),
      getReadingsLast7Days(mac),
      getReadingsForDevice(mac, 1),
    ]);
    setDevice(dev);
    setIncidents(count);
    setLatest(recent[0] ?? null);
    const built = buildChartData(week, dev?.min_temp ?? 0, dev?.max_temp ?? 30);
    setChartData(built);
    setLoading(false);
  }, [mac]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  React.useEffect(() => {
    // 1. Live Scan Listener for Advertisements
    bleService.startScan((devices: SensorReading[]) => {
      const found = devices.find(d => d.mac === mac);
      if (found) {
        setLive(found);
      }
    });

    // 2. Connection Change Listener
    bleService.onConnectionChange((m, state) => {
      if (m === mac) {
        setConnState(state as any);
        if (state === 'disconnected') {
           setSyncing(false);
           syncingRef.current = false;
        }
        // If syncing was requested, trigger history read ONLY on connected_complete
        if (state === 'connected_complete' && syncingRef.current) {
           bleService.readHistoryData(mac);
           syncingRef.current = false; // Reset to prevent double triggers
        }
      }
    });

    bleService.onServicesDiscovered((m) => {
      if (m === mac) console.log('Services discovered for', m);
    });

    // 3. Official SDK History Listener
    bleService.onHistoryDataReceived((m, history) => {
      if (m === mac) {
        console.log(`Sync complete for ${m}. Received ${history.length} records.`);
        Promise.all(history.map(item => {
           let dateStr = '';
           if (typeof item.timestamp === 'string' && item.timestamp.includes('-')) {
              dateStr = item.timestamp;
           } else {
              const num = Number(item.timestamp);
              dateStr = new Date(num * 1000).toISOString().replace('T', ' ').split('.')[0];
           }
           return saveReading({
              mac,
              temperature: item.temperature,
              humidity: item.humidity,
              battery: live?.battery ?? 100,
              recorded_at: dateStr,
           });
        })).then(() => {
           setSyncing(false);
           syncingRef.current = false;
           bleService.disconnectDevice(mac); // Disconnect after autonomous sync completes
           Alert.alert('Sync Successful', `Received ${history.length} historical records.`);
           load();
        });
      }
    });

    // 4. Config Result Listener
    bleService.onConfigResult((m, success, type) => {
      if (m === mac && type === 'unit') {
        Alert.alert('Success', `Temperature unit ${success ? 'updated' : 'failed'}.`);
        load();
      }
    });

    return () => {
      bleService.stopScan();
      bleService.disconnectDevice(mac);
    };
  }, [mac, load]);

  const handleDisconnect = () => {
    bleService.disconnectDevice(mac);
  };

  const handleSyncHistory = () => {
    setSyncing(true);
    syncingRef.current = true;
    
    if (connState === 'connected_complete') {
       bleService.readHistoryData(mac);
       syncingRef.current = false;
    } else {
       // Autonomously connect using saved secret key
       bleService.connectToDevice(mac, device?.secret_key ?? 'minewtech1234567');
    }
    
    // Safety timeout
    setTimeout(() => {
        if (syncingRef.current) {
          setSyncing(false);
          syncingRef.current = false;
          load();
        }
    }, 20000);
  };

  const handleToggleUnit = () => {
    if (connState !== 'connected_complete') {
        Alert.alert('Not Ready', 'Please wait for full connection.');
        return;
    }
    Alert.alert(
      'Set Unit',
      'Select preferred temperature unit:',
      [
        { text: 'Celsius', onPress: () => bleService.setTemperatureUnit(mac, true) },
        { text: 'Fahrenheit', onPress: () => bleService.setTemperatureUnit(mac, false) },
        { text: 'Cancel', style: 'cancel' }
      ]
    );
  };

  if (loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" color="#4C72E6" />
      </View>
    );
  }

  // Display logic: prioritize live data over database records
  const displayTemp = live?.temperature ?? latest?.temperature;
  const displayHum  = live?.humidity    ?? latest?.humidity;
  const displayBatt = live?.battery     ?? latest?.battery;

  return (
    <ScrollView style={s.container} contentContainerStyle={{ paddingBottom: 40 }}>

      {/* Name + MAC + category */}
      <View style={s.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{device?.name ?? mac}</Text>
          <Text style={s.mac}>{mac}</Text>
        </View>
        {live && (
          <View style={s.liveBadge}>
            <View style={s.liveDot} />
            <Text style={s.liveText}>LIVE</Text>
          </View>
        )}
      </View>

      <View style={s.connRow}>
        <Text style={s.category}>{device?.category}</Text>
        <Text style={[
          s.connLabel,
          connState === 'connected' || connState === 'connected_complete' ? s.textGreen : connState === 'connecting' ? s.textOrange : s.textGray
        ]}> • {connState.toUpperCase().replace('_', ' ')}</Text>
      </View>

      {/* Stat cards */}
      <View style={s.statsRow}>
        <View style={[s.statBox, { backgroundColor: '#FFF3CD' }]}>
          <MaterialDesignIcons name="alert-circle-outline" size={22} color="#856404" />
          <Text style={[s.statVal, { color: '#856404' }]}>{incidents}</Text>
          <Text style={[s.statLbl, { color: '#856404' }]}>Incidents</Text>
        </View>
        <View style={[s.statBox, { backgroundColor: '#EEF2FF' }]}>
          <MaterialDesignIcons name="thermometer" size={22} color="#4C72E6" />
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={[s.statVal, { color: '#4C72E6' }]}>
              {displayTemp != null ? displayTemp.toFixed(1) : '--'}
            </Text>
            <Text style={{ fontSize: 10, color: '#4C72E6', fontWeight: 'bold' }}>°C</Text>
          </View>
          <Text style={[s.statLbl, { color: '#4C72E6' }]}>Temp</Text>
        </View>
        <View style={[s.statBox, { backgroundColor: '#E0F7FA' }]}>
          <MaterialDesignIcons name="water-percent" size={22} color="#00796B" />
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={[s.statVal, { color: '#00796B' }]}>
              {displayHum != null ? displayHum.toFixed(1) : '--'}
            </Text>
            <Text style={{ fontSize: 10, color: '#00796B', fontWeight: 'bold' }}>%</Text>
          </View>
          <Text style={[s.statLbl, { color: '#00796B' }]}>Humidity</Text>
        </View>
        <View style={[s.statBox, { backgroundColor: '#F0FFF4' }]}>
          <MaterialDesignIcons name="battery-medium" size={22} color="#276749" />
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={[s.statVal, { color: '#276749' }]}>
              {displayBatt !== undefined ? displayBatt : '--'}
            </Text>
            <Text style={{ fontSize: 10, color: '#276749', fontWeight: 'bold' }}>%</Text>
          </View>
          <Text style={[s.statLbl, { color: '#276749' }]}>Battery</Text>
        </View>
      </View>

      {/* Last sync */}
      <View style={s.syncRow}>
        <MaterialDesignIcons name="clock-outline" size={14} color="#94A3B8" />
        <Text style={s.syncText}>
          {' '}Last observed: {live ? 'Just now (Live)' : latest?.recorded_at ?? 'No data yet'}
        </Text>
      </View>

      {/* 6-day chart */}
      <Text style={s.sectionTitle}>Avg Temperature (7 Days)</Text>
      {chartData ? (
        <View style={s.chartWrap}>
          <LineChart
            data={{
              labels: chartData.labels,
              datasets: [
                { data: chartData.data, color: () => '#4C72E6', strokeWidth: 2 },
                {
                  data: chartData.labels.map(() => device?.min_temp ?? 0),
                  color: () => '#3B82F6', strokeWidth: 1, withDots: false,
                },
                {
                  data: chartData.labels.map(() => device?.max_temp ?? 0),
                  color: () => '#EF4444', strokeWidth: 1, withDots: false,
                },
                {
                  data: chartData.labels.map(() => chartData.yMin),
                  color: () => 'rgba(0,0,0,0)', strokeWidth: 0, withDots: false,
                },
                {
                  data: chartData.labels.map(() => chartData.yMax),
                  color: () => 'rgba(0,0,0,0)', strokeWidth: 0, withDots: false,
                }
              ],
            }}
            width={SCREEN_W - 32}
            height={220}
            chartConfig={{
              backgroundColor: '#FFFFFF',
              backgroundGradientFrom: '#FFFFFF',
              backgroundGradientTo: '#FFFFFF',
              decimalPlaces: 1,
              color: (opacity = 1) => `rgba(76, 114, 230, ${opacity})`,
              labelColor: () => '#64748B',
              propsForDots: { r: '3', strokeWidth: '1', stroke: '#4C72E6' },
            }}
            bezier
            style={{ borderRadius: 12 }}
            withInnerLines={false}
          />
          <View style={s.legendRow}>
            <View style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: '#4C72E6' }]} />
              <Text style={s.legendText}>Avg Temp</Text>
            </View>
            <View style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: '#3B82F6' }]} />
              <Text style={s.legendText}>Min {device?.min_temp}°C</Text>
            </View>
            <View style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: '#EF4444' }]} />
              <Text style={s.legendText}>Max {device?.max_temp}°C</Text>
            </View>
          </View>
        </View>
      ) : (
        <View style={s.noChart}>
          <MaterialDesignIcons name="chart-line" size={32} color="#CBD5E1" />
          <Text style={s.noChartText}>No data in the last 7 days</Text>
        </View>
      )}

      {/* Connection and Sync Actions */}
      <View style={s.actionRow}>
        {connState !== 'disconnected' && (
          <TouchableOpacity style={[s.actionBtn, { backgroundColor: '#EF4444', flex: 0.5 }]} onPress={handleDisconnect}>
             <MaterialDesignIcons name="bluetooth-off" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
             <Text style={s.actionBtnText}>Stop</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity 
          style={[s.actionBtn, { backgroundColor: syncing ? '#94A3B8' : '#4C72E6' }]} 
          onPress={handleSyncHistory}
          disabled={syncing}
        >
          {syncing ? (
            <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 6 }} />
          ) : (
            <MaterialDesignIcons name="history" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
          )}
          <Text style={s.actionBtnText}>{syncing ? 'Syncing...' : 'Sync History'}</Text>
        </TouchableOpacity>

        <TouchableOpacity 
          style={[s.actionBtn, { backgroundColor: '#6366F1' }]} 
          onPress={handleToggleUnit}
        >
          <MaterialDesignIcons name="cog-refresh-outline" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
          <Text style={s.actionBtnText}>Set Unit</Text>
        </TouchableOpacity>
      </View>

      {/* Reconfigure */}
      <TouchableOpacity
        style={s.reconfigBtn}
        onPress={() =>
          navigation.navigate('ConfigureDevice', {
            mac,
            secretKey: device?.secret_key ?? '',
          })
        }
      >
        <MaterialDesignIcons name="cog-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
        <Text style={s.reconfigBtnText}>Reconfigure Device</Text>
      </TouchableOpacity>

    </ScrollView>
  );
}

const s = StyleSheet.create({
  container:      { flex: 1, backgroundColor: '#FFFFFF', padding: 16 },
  center:         { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FFFFFF' },
  headerRow:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  name:           { fontSize: 22, fontWeight: 'bold', color: '#1A1A2E' },
  mac:            { fontSize: 12, color: '#94A3B8', fontFamily: 'monospace', marginTop: 2 },
  liveBadge:      { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ECFDF5', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, gap: 4 },
  liveDot:        { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' },
  liveText:       { fontSize: 10, fontWeight: 'bold', color: '#10B981' },
  connRow:        { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  category:       { fontSize: 13, color: '#64748B', marginTop: 2 },
  connLabel:      { fontSize: 13, fontWeight: 'bold', marginTop: 2 },
  textGreen:      { color: '#10B981' },
  textOrange:     { color: '#F59E0B' },
  textGray:       { color: '#94A3B8' },
  statsRow:       { flexDirection: 'row', gap: 8, marginBottom: 8 },
  statBox:        { flex: 1, borderRadius: 10, padding: 10, alignItems: 'center', justifyContent: 'center' },
  statVal:        { fontSize: 15, fontWeight: 'bold', marginTop: 2 },
  statLbl:        { fontSize: 10, marginTop: 1 },
  syncRow:        { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  syncText:       { fontSize: 12, color: '#94A3B8' },
  sectionTitle:   { fontSize: 15, fontWeight: '600', color: '#1A1A2E', marginBottom: 10 },
  chartWrap:      { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 8, marginBottom: 20 },
  legendRow:      { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 6 },
  legendItem:     { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot:      { width: 10, height: 10, borderRadius: 5 },
  legendText:     { fontSize: 11, color: '#64748B' },
  noChart:        {
    height: 120, backgroundColor: '#F8FAFC', borderRadius: 12,
    justifyContent: 'center', alignItems: 'center', marginBottom: 20, gap: 8,
  },
  noChartText:    { color: '#94A3B8', fontSize: 13 },
  reconfigBtn:    {
    backgroundColor: '#4C72E6', borderRadius: 10,
    padding: 14, alignItems: 'center', marginTop: 8,
    flexDirection: 'row', justifyContent: 'center',
  },
  reconfigBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 15 },
  actionRow:      { flexDirection: 'row', gap: 12, marginBottom: 12 },
  actionBtn:      {
    flex: 1, borderRadius: 10, padding: 14,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center',
  },
  actionBtnText:  { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  modalContent: {
    backgroundColor: '#FFFFFF', borderRadius: 16,
    padding: 24, width: '100%', maxWidth: 400,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#1A1A2E', marginBottom: 8 },
  modalSub: { fontSize: 14, color: '#64748B', marginBottom: 20 },
  input: {
    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10,
    padding: 12, color: '#1A1A2E', fontSize: 16, marginBottom: 24,
  },
  modalActions: { flexDirection: 'row', gap: 12 },
  mBtn: { flex: 1, padding: 14, borderRadius: 10, alignItems: 'center' },
  mBtnSec: { backgroundColor: '#F1F5F9' },
  mBtnPri: { backgroundColor: '#4C72E6' },
  mBtnTextSec: { color: '#64748B', fontWeight: 'bold' },
  mBtnTextPri: { color: '#FFFFFF', fontWeight: 'bold' },
});
