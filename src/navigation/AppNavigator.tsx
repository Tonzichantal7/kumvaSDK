import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import SplashScreen          from '../screens/SplashScreen';
import ScanQRScreen          from '../screens/ScanQRScreen';
import ConfigureDeviceScreen from '../screens/ConfigureDeviceScreen';
import DashboardScreen       from '../screens/DashboardScreen';
import DeviceDetailScreen    from '../screens/DeviceDetailScreen';

export type RootStackParamList = {
  Splash:          undefined;
  Dashboard:       undefined;
  ScanQR:          undefined;
  ConfigureDevice: { mac: string; secretKey: string };
  DeviceDetail:    { mac: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Splash">
        <Stack.Screen
          name="Splash"
          component={SplashScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Dashboard"
          component={DashboardScreen}
          options={{ title: 'Kumva Insights', headerShadowVisible: false, headerStyle: { backgroundColor: '#F8FAFC' } }}
        />
        <Stack.Screen
          name="ScanQR"
          component={ScanQRScreen}
          options={{ title: 'Scan QR Code' }}
        />
        <Stack.Screen
          name="ConfigureDevice"
          component={ConfigureDeviceScreen}
          options={{ title: 'Configure Device' }}
        />
        <Stack.Screen
          name="DeviceDetail"
          component={DeviceDetailScreen}
          options={{ title: 'Device History' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
