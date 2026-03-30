package com.minewsensorapp

import android.Manifest
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.ylwl.industry.bean.IndustrialHtSensor
import com.ylwl.industry.enums.HtFrameType
import com.ylwl.industry.enums.MSensorConnectionState
import com.ylwl.industry.frames.DeviceStaticInfoFrame
import com.ylwl.industry.frames.IndustrialHtFrame
import com.minewtech.sensor.ble.bean.HtHistoryData
import com.minewtech.sensor.ble.interfaces.outside.OnReceiveDataListener
import com.ylwl.industry.interfaces.OnModifyConfigurationListener
import com.ylwl.industry.interfaces.OnConnStateListener
import com.ylwl.industry.interfaces.OnScanSensorResultListener
import com.ylwl.industry.manager.IndustrySensorBleManager
import java.util.*

/**
 * MinewBleModule
 *
 * Integrates Minew Industrial HT SDK for MST01 and other sensors.
 * Replaces manual BLE parsing with official SDK manager.
 */
class MinewBleModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "MinewBLE"
        private const val DEFAULT_SECRET_KEY = "minewtech1234567"
        private const val DEFAULT_COMPANY_ID = "3906"
    }

    override fun getName() = "MinewBleModule"

    private val mBleManager: IndustrySensorBleManager by lazy { IndustrySensorBleManager.getInstance() }
    private var scanning = false

    private data class DeviceData(
        val mac: String,
        val name: String,
        var sensorInstance: IndustrialHtSensor? = null,
        var temperature: Double? = null,
        var humidity: Double? = null,
        var battery: Int? = null,
        var rssi: Int = -100,
        var lastSeen: Long = System.currentTimeMillis()
    )

    private val discoveredDevices = mutableMapOf<String, DeviceData>()
    private var pendingSecretKey: String = DEFAULT_SECRET_KEY
    private var pendingMac: String = ""

    private val mConnStateListener = OnConnStateListener { mac, state ->
        Log.d(TAG, "Connection state change for $mac: $state")
        val stateStr = mapConnectionState(state)
        Log.d(TAG, "Mapped state: $stateStr")
        val map = Arguments.createMap().apply {
            putString("mac", mac)
            putString("state", stateStr)
        }
        emit("onConnectionChange", map)
    }

    init {
        mBleManager.setCompanyId(DEFAULT_COMPANY_ID)
        mBleManager.setSecretKey(DEFAULT_SECRET_KEY)
        mBleManager.setOnConnStateListener(mConnStateListener)
    }

    private fun mapConnectionState(state: MSensorConnectionState): String {
        return when (state) {
            MSensorConnectionState.Connecting -> "connecting"
            MSensorConnectionState.Connected -> "connected"
            MSensorConnectionState.ConnectComplete -> "connected_complete"
            MSensorConnectionState.Disconnect -> "disconnected"
            else -> "unknown"
        }
    }

    private fun emit(event: String, data: Any) {
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(event, data)
    }

    @ReactMethod
    fun startScan() {
        if (scanning) return
        scanning = true
        synchronized(discoveredDevices) {
            discoveredDevices.clear()
        }

        mBleManager.startScan(reactContext, 5 * 60 * 1000, object : OnScanSensorResultListener {
            override fun onScanResult(list: MutableList<IndustrialHtSensor>) {
                processScanResults(list)
            }

            override fun onStopScan(list: MutableList<IndustrialHtSensor>) {
                scanning = false
            }
        })
    }

    private fun processScanResults(list: List<IndustrialHtSensor>) {
        synchronized(discoveredDevices) {
            for (sensor in list) {
                val mac = sensor.macAddress ?: continue
                val name = sensor.name ?: "Unknown"
                val rssi = sensor.rssi

                val industrialHtFrame = sensor.getMinewFrame(HtFrameType.INDUSTRIAL_HT_FRAME) as? IndustrialHtFrame
                val staticInfoFrame = sensor.getMinewFrame(HtFrameType.DEVICE_STATIC_INFO_FRAME) as? DeviceStaticInfoFrame

                // In some versions it might be getBattery() or getBatteryLevel()
                // Based on demo: deviceStaticInfoFrame.getBattery()
                val battery = staticInfoFrame?.battery

                val data = discoveredDevices.getOrPut(mac) {
                    DeviceData(mac, name)
                }
                data.sensorInstance = sensor
                data.rssi = rssi
                data.lastSeen = System.currentTimeMillis()
                industrialHtFrame?.let {
                    data.temperature = it.temperature.toDouble()
                    data.humidity = it.humidity.toDouble()
                }
                battery?.let { data.battery = it }
            }
        }
        emitDevices()
    }

    private fun emitDevices() {
        val list = Arguments.createArray()
        synchronized(discoveredDevices) {
            for (d in discoveredDevices.values) {
                list.pushMap(Arguments.createMap().apply {
                    putString("mac", d.mac)
                    putString("identifier", d.mac)
                    putString("name", d.name)
                    d.temperature?.let { putDouble("temperature", it) }
                    d.humidity?.let { putDouble("humidity", it) }
                    d.battery?.let { putInt("battery", it) }
                    putInt("rssi", d.rssi)
                })
            }
        }
        emit("onDevicesUpdated", list)
    }

    @ReactMethod
    fun stopScan() {
        scanning = false
        mBleManager.stopScan(reactContext)
    }

    @ReactMethod
    fun connectToDevice(mac: String, key: String?) {
        val sensor = synchronized(discoveredDevices) {
            discoveredDevices[mac]?.sensorInstance
        }
        
        pendingMac = mac
        pendingSecretKey = key ?: DEFAULT_SECRET_KEY

        if (sensor != null) {
            Log.d(TAG, "Connecting to $mac with key=${pendingSecretKey.take(4)}...")
            mBleManager.setSecretKey(pendingSecretKey)
            mBleManager.connect(reactContext, sensor)
        } else {
            Log.w(TAG, "No sensor instance for $mac, trying direct MAC connect")
            mBleManager.setSecretKey(pendingSecretKey)
            try {
                mBleManager.connect(reactContext, mac)
            } catch (e: Exception) {
                Log.e(TAG, "Direct MAC connect failed", e)
                val map = Arguments.createMap().apply {
                    putString("mac", mac)
                    putString("state", "disconnected")
                }
                emit("onConnectionChange", map)
            }
        }
    }

    @ReactMethod
    fun disconnectDevice(mac: String) {
        mBleManager.disConnect(mac)
    }

    @ReactMethod
    fun readHistoryData(mac: String) {
        Log.d(TAG, "readHistoryData called for $mac")
        val systemTime = System.currentTimeMillis() / 1000
        val startTime = systemTime - 60 * 60 * 24 * 7 // 7 days ago
        val endTime = systemTime
        Log.d(TAG, "History range: startTime=$startTime endTime=$endTime systemTime=$systemTime")

        mBleManager.readHtHistoryData(mac, startTime, endTime, systemTime, object : OnReceiveDataListener<HtHistoryData> {
            override fun receiverData(macAddress: String?, list: List<HtHistoryData>?) {
                try {
                    val array = Arguments.createArray()
                    if (list != null) {
                        for (data in list) {
                            try {
                                array.pushMap(Arguments.createMap().apply {
                                    putDouble("temperature", data.temperature.toDouble())
                                    putDouble("humidity", data.humidity.toDouble())
                                    putString("timestamp", data.time.toString())
                                })
                            } catch (e: Exception) {
                                Log.e(TAG, "Error parsing history record", e)
                            }
                        }
                    }
                    val result = Arguments.createMap().apply {
                        putString("mac", macAddress ?: mac)
                        putArray("history", array)
                    }
                    emit("onHistoryDataReceived", result)
                } catch (e: Exception) {
                    Log.e(TAG, "Fatal error in history receiver", e)
                }
            }
        })
    }

    @ReactMethod
    fun setTemperatureUnit(mac: String, isCelsius: Boolean) {
        mBleManager.setTemperatureUnit(mac, isCelsius, object : OnModifyConfigurationListener {
            override fun onModifyResult(success: Boolean) {
                val map = Arguments.createMap().apply {
                    putString("mac", mac)
                    putBoolean("success", success)
                    putString("type", "unit")
                }
                emit("onConfigResult", map)
            }
        })
    }

    // React Native Bridge required methods
    @ReactMethod fun addListener(event: String) {}
    @ReactMethod fun removeListeners(count: Int) {}
}
