import React, { useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import { RootStackParamList } from '../navigation/AppNavigator';

type NavProp = NativeStackNavigationProp<RootStackParamList, 'Splash'>;

export default function SplashScreen() {
  const navigation = useNavigation<NavProp>();

  useEffect(() => {
    const timer = setTimeout(() => {
      navigation.replace('Dashboard');
    }, 2000);
    return () => clearTimeout(timer);
  }, [navigation]);

  return (
    <View style={s.container}>
      <View style={s.logoContainer}>
        <MaterialDesignIcons name="access-point-network" size={56} color="#8B5CF6" />
        <Text style={s.logoText}>Kumva <Text style={s.logoTextSub}>insights</Text></Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoContainer: {
    alignItems: 'center',
  },
  logoText: {
    fontSize: 32,
    fontWeight: '700',
    color: '#1E293B',
    marginTop: 8,
  },
  logoTextSub: {
    color: '#8B5CF6',
  },
});
