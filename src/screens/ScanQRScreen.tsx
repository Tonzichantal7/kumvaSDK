import React, { useEffect, useState } from 'react';
import { View, Text, Alert, TouchableOpacity, StyleSheet } from 'react-native';
import { Camera, useCameraDevice, useCodeScanner } from 'react-native-vision-camera';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import { RootStackParamList } from '../navigation/AppNavigator';
import { isDeviceRegistered } from '../database/deviceRepository';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export default function ScanQRScreen() {
  const [hasPermission, setHasPermission] = useState(false);
  const [scanned, setScanned] = useState(false);
  const device = useCameraDevice('back');
  const navigation = useNavigation<NavProp>();

  useEffect(() => {
    Camera.requestCameraPermission().then(status => {
      setHasPermission(status === 'granted');
    });
  }, []);

  const codeScanner = useCodeScanner({
    codeTypes: ['qr'],
    onCodeScanned: async (codes) => {
      if (scanned || !codes[0]?.value) return;
      setScanned(true);

      const raw = codes[0].value.trim();
      const parts = raw.split('|');

      // Accept both plain MAC (Minew MST01-04 sensors) and MAC|SecretKey formats
      const mac = parts[0].trim().toUpperCase();
      const secretKey = parts.length >= 2 ? parts[1].trim() : '';

      const macRegex = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
      if (!macRegex.test(mac)) {
        Alert.alert(
          'Invalid MAC Address',
          `MAC format is wrong: ${mac}`,
          [{ text: 'Try Again', onPress: () => setScanned(false) }]
        );
        return;
      }

      const alreadyExists = await isDeviceRegistered(mac);
      if (alreadyExists) {
        Alert.alert(
          'Already Registered',
          `Device ${mac} is already registered.`,
          [
            { text: 'Dashboard', onPress: () => navigation.navigate('Dashboard') },
            { text: 'Scan Again', onPress: () => setScanned(false) },
          ]
        );
        return;
      }

      navigation.navigate('ConfigureDevice', { mac, secretKey });
    },
  });

  if (!hasPermission) {
    return (
      <View style={s.center}>
        <MaterialDesignIcons name="camera-off" size={48} color="#CBD5E1" />
        <Text style={s.text}>Camera permission is required to scan QR codes.</Text>
        <TouchableOpacity
          style={s.btn}
          onPress={() =>
            Camera.requestCameraPermission().then(status =>
              setHasPermission(status === 'granted')
            )
          }
        >
          <Text style={s.btnText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!device) {
    return (
      <View style={s.center}>
        <MaterialDesignIcons name="camera-off" size={48} color="#CBD5E1" />
        <Text style={s.text}>No camera found on this device.</Text>
      </View>
    );
  }

  return (
    <View style={s.container}>
      <Camera
        style={s.camera}
        device={device}
        isActive={!scanned}
        codeScanner={codeScanner}
      />
      <View style={s.overlay}>
        <View style={s.hintRow}>
          <MaterialDesignIcons name="qrcode-scan" size={18} color="white" />
          <Text style={s.hint}> Point camera at the QR code on the Minew sensor</Text>
        </View>
        {scanned && (
          <TouchableOpacity style={s.btn} onPress={() => setScanned(false)}>
            <Text style={s.btnText}>Scan Again</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000000' },
  camera: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: '#FFFFFF', gap: 12 },
  overlay: { position: 'absolute', bottom: 40, width: '100%', alignItems: 'center' },
  hintRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    padding: 12, borderRadius: 10, marginHorizontal: 20,
  },
  hint: { color: 'white', textAlign: 'center', flexShrink: 1 },
  text: { textAlign: 'center', fontSize: 16, color: '#1A1A2E' },
  btn: {
    marginTop: 16, backgroundColor: '#4C72E6',
    padding: 14, borderRadius: 10, minWidth: 160, alignItems: 'center',
  },
  btnText: { color: 'white', fontWeight: 'bold', fontSize: 15 },
});
