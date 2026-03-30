import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  Alert, StyleSheet, ScrollView,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import { RootStackParamList } from '../navigation/AppNavigator';
import { registerDevice, getDeviceByMac } from '../database/deviceRepository';

type NavProp = NativeStackNavigationProp<RootStackParamList>;
type Params  = { mac: string; secretKey: string };

const CATEGORIES = ['Freezer', 'Cold Room', 'Fridge', 'General Area'] as const;

const CATEGORY_LIMITS: Record<string, { min: number; max: number }> = {
  'Freezer':      { min: -20, max: 0 },
  'Cold Room':    { min: -20, max: 0 },
  'Fridge':       { min: 2,   max: 8 },
  'General Area': { min: 15,  max: 30 },
};

export default function ConfigureDeviceScreen() {
  const navigation         = useNavigation<NavProp>();
  const route              = useRoute<RouteProp<{ params: Params }, 'params'>>();
  const { mac, secretKey } = route.params;

  const [name,             setName]             = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [minTemp,          setMinTemp]          = useState('');
  const [maxTemp,          setMaxTemp]          = useState('');
  const [userSecretKey,    setUserSecretKey]    = useState(secretKey || '');

  useEffect(() => {
    getDeviceByMac(mac).then(dev => {
      if (!dev) {
        // Default name if new device
        setName(`Sensor_${mac.replace(/:/g, '').slice(-4)}`);
        return;
      }
      setName(dev.name);
      setSelectedCategory(dev.category);
      setMinTemp(String(dev.min_temp));
      setMaxTemp(String(dev.max_temp));
    });
  }, [mac]);

  const handleResetName = () => {
    setName(`Sensor_${mac.replace(/:/g, '').slice(-4)}`);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('Missing Name', 'Please enter a device name.');
      return;
    }
    if (!selectedCategory) {
      Alert.alert('Missing Category', 'Please select a category.');
      return;
    }
    if (!minTemp || !maxTemp) {
      Alert.alert('Missing Thresholds', 'Min and max temperature are required.');
      return;
    }
    const min = parseFloat(minTemp);
    const max = parseFloat(maxTemp);
    if (isNaN(min) || isNaN(max)) {
      Alert.alert('Invalid Input', 'Temperature values must be numbers.');
      return;
    }
    if (min >= max) {
      Alert.alert('Invalid Range', 'Min temperature must be less than max temperature.');
      return;
    }

    // Category Threshold Validation
    const limits = CATEGORY_LIMITS[selectedCategory];
    if (limits) {
      if (min < limits.min && max > limits.max) {
        Alert.alert(
          'Threshold Error',
          `Both thresholds are out of bounds.\n\nMinimum (${min}°C) is too low and Maximum (${max}°C) is too high.\n${selectedCategory} limits must be between ${limits.min}°C and ${limits.max}°C.`
        );
        return;
      } else if (min < limits.min) {
        Alert.alert(
          'Threshold Error',
          `Minimum temperature (${min}°C) is too low for a ${selectedCategory}.\n\nThe lowest allowed limit is ${limits.min}°C.`
        );
        return;
      } else if (max > limits.max) {
        Alert.alert(
          'Threshold Error',
          `Maximum temperature (${max}°C) is too high for a ${selectedCategory}.\n\nThe highest allowed limit is ${limits.max}°C.`
        );
        return;
      }
    }

    try {
      await registerDevice({
        mac,
        name:       name.trim(),
        secret_key: userSecretKey.trim(),
        category:   selectedCategory,
        min_temp:   min,
        max_temp:   max,
      });
      Alert.alert(
        'Device Saved',
        `${name.trim()} has been configured and saved successfully.`,
        [{ text: 'Go to Dashboard', onPress: () => navigation.navigate('Dashboard') }]
      );
    } catch (err) {
      Alert.alert('Error', 'Failed to save device configuration. Please try again.');
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#FFFFFF' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView style={s.container} keyboardShouldPersistTaps="handled">

        <View style={s.macRow}>
          <MaterialDesignIcons name="bluetooth" size={16} color="#64748B" />
          <Text style={s.mac}> {mac}</Text>
        </View>

        <View style={s.labelRow}>
          <Text style={s.label}>Device Name *</Text>
          <TouchableOpacity onPress={handleResetName} style={s.resetBtn}>
             <MaterialDesignIcons name="refresh" size={14} color="#4C72E6" />
             <Text style={s.resetBtnText}> Reset</Text>
          </TouchableOpacity>
        </View>
        <TextInput
          style={s.input}
          placeholder="e.g. Freezer Unit 1"
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          autoCorrect={false}
        />

        <Text style={s.label}>Secret Key (Password) *</Text>
        <TextInput
          style={s.input}
          placeholder="e.g. minewtech1234567"
          value={userSecretKey}
          onChangeText={setUserSecretKey}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
        />

        <Text style={s.label}>Category *</Text>
        <View style={s.catGrid}>
          {CATEGORIES.map(cat => (
            <TouchableOpacity
              key={cat}
              style={[s.catBtn, selectedCategory === cat && s.catBtnSelected]}
              onPress={() => {
                setSelectedCategory(cat);
                const l = CATEGORY_LIMITS[cat];
                if (l) {
                  setMinTemp(String(l.min));
                  setMaxTemp(String(l.max));
                }
              }}
            >
              <MaterialDesignIcons
                name={selectedCategory === cat ? 'check-circle' : 'circle-outline'}
                size={18}
                color={selectedCategory === cat ? '#4C72E6' : '#94A3B8'}
              />
              <Text style={[s.catText, selectedCategory === cat && s.catTextSelected]}>
                {' '}{cat}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={s.thresholdRow}>
            <View style={{ flex: 1 }}>
                <Text style={s.label}>Min Temp (°C) *</Text>
                <TextInput
                    style={s.input}
                    keyboardType="numeric"
                    placeholder="e.g. -20"
                    value={minTemp}
                    onChangeText={setMinTemp}
                />
            </View>
            <View style={{ width: 20 }} />
            <View style={{ flex: 1 }}>
                <Text style={s.label}>Max Temp (°C) *</Text>
                <TextInput
                    style={s.input}
                    keyboardType="numeric"
                    placeholder="e.g. 0"
                    value={maxTemp}
                    onChangeText={setMaxTemp}
                />
            </View>
        </View>

        <TouchableOpacity style={s.saveBtn} onPress={handleSave}>
          <MaterialDesignIcons name="content-save-outline" size={18} color="white" style={{ marginRight: 8 }} />
          <Text style={s.saveBtnText}>Save Configuration</Text>
        </TouchableOpacity>

      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container:       { flex: 1, padding: 20, backgroundColor: '#FFFFFF' },
  macRow:          { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  mac:             { fontSize: 13, color: '#64748B', fontFamily: 'monospace' },
  labelRow:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 20, marginBottom: 4 },
  label:           { fontWeight: 'bold', fontSize: 15, color: '#1A1A2E' },
  resetBtn:        { flexDirection: 'row', alignItems: 'center', paddingBottom: 2 },
  resetBtnText:    { fontSize: 13, color: '#4C72E6', fontWeight: '600' },
  input:           {
    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10,
    padding: 12, backgroundColor: '#F8FAFC', fontSize: 15, color: '#1A1A2E',
  },
  catGrid:         { marginTop: 4 },
  catBtn:          {
    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10,
    padding: 14, marginBottom: 8, backgroundColor: '#F8FAFC',
    flexDirection: 'row', alignItems: 'center',
  },
  catBtnSelected:  { borderColor: '#4C72E6', backgroundColor: '#EEF2FF' },
  catText:         { fontSize: 15, color: '#1A1A2E', fontWeight: '500' },
  catTextSelected: { color: '#4C72E6', fontWeight: 'bold' },
  thresholdRow:    { flexDirection: 'row', marginTop: 10 },
  saveBtn:         {
    backgroundColor: '#4C72E6', padding: 16, borderRadius: 10,
    alignItems: 'center', marginTop: 40, marginBottom: 80,
    flexDirection: 'row', justifyContent: 'center',
  },
  saveBtnText:     { color: 'white', fontWeight: 'bold', fontSize: 16 },
});
