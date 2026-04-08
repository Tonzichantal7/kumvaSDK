package com.minewsensorapp

import android.Manifest
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.*
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.ylwl.industry.bean.IndustrialHtSensor
import com.ylwl.industry.enums.HtFrameType
import com.ylwl.industry.enums.MSensorConnectionState
import com.ylwl.industry.frames.DeviceStaticInfoFrame
import com.ylwl.industry.frames.IndustrialHtFrame
import com.minewtech.sensor.ble.bean.SensorModule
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

    private val frameMapField by lazy {
        SensorModule::class.java.getDeclaredField("mMinewFrameMap").apply { isAccessible = true }
    }

    private val sendPasswordMethod by lazy {
        try {
            mBleManager.javaClass.getMethod("sendPassword", String::class.java, String::class.java)
        } catch (ignored: Exception) {
            null
        }
    }

    private val mConnStateListener = OnConnStateListener { mac, state ->
        Log.d(TAG, "Connection state change for $mac: ${state.name}")
        
        // Handle password verification automatically
        if (state.name == "VerifyPassword") {
            sendPasswordMethod?.let { method ->
                try {
                    method.invoke(mBleManager, mac, pendingSecretKey)
                } catch (e: Exception) {
                    Log.e(TAG, "Error invoking sendPassword", e)
                }
            } ?: Log.w(TAG, "sendPassword method unavailable; ensure SDK version supports it")
        }

        val stateStr = mapConnectionState(state)
        Log.d(TAG, "Mapped state: $stateStr")
        val map = Arguments.createMap().apply {
            putString("mac", mac)
            putString("state", stateStr)
        }
        emit("onConnectionChange", map)
    }

    init {
        mBleManager.setSecretKey(DEFAULT_SECRET_KEY)
        mBleManager.setOnConnStateListener(mConnStateListener)
    }

    private fun mapConnectionState(state: MSensorConnectionState): String {
        return when (state.name) {
            "Connecting" -> "connecting"
            "Connected" -> "connected"
            "VerifyPassword" -> "verify_password"
            "PasswordError" -> "password_error"
            "ConnectComplete" -> "connected_complete"
            "FirmwareUpgradeSuccessfully" -> "firmware_upgrade_successfully"
            "Disconnect" -> "disconnected"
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
                val (temp, hum) = resolveTemperatureHumidity(sensor, industrialHtFrame)
                temp?.let { data.temperature = it }
                hum?.let { data.humidity = it }
                battery?.let { data.battery = it }
            }
        }
        emitDevices()
    }

    private fun resolveTemperatureHumidity(
        sensor: IndustrialHtSensor,
        industrialFrame: IndustrialHtFrame?
    ): Pair<Double?, Double?> {
        industrialFrame?.let {
            val tempValid = try { !it.isTemperatureInvalid() } catch (e: Exception) { true }
            val humValid = try { !it.isHumidityInvalid() } catch (e: Exception) { true }
            val temp = it.temperature.toDouble()
            val hum = it.humidity.toDouble()
            if ((tempValid && temp.isFinite()) || (humValid && hum.isFinite())) {
                return Pair(temp.takeIf { tempValid }, hum.takeIf { humValid })
            }
        }
        return extractFromFrames(sensor)
    }

    private fun extractFromFrames(sensor: IndustrialHtSensor): Pair<Double?, Double?> {
        val frameMap = try {
            @Suppress("UNCHECKED_CAST")
            frameMapField.get(sensor) as? Map<*, *>
        } catch (e: Exception) {
            null
        }
        frameMap?.forEach { (_, frame) ->
            val temp = readDoubleFromFrame(frame, temperatureGetters)
            val hum = readDoubleFromFrame(frame, humidityGetters)
            if (temp != null || hum != null) {
                return Pair(temp, hum)
            }
        }
        return Pair(null, null)
    }

    private val temperatureGetters = listOf("getTemperature", "getTemp", "temperature", "getTempValue")
    private val humidityGetters = listOf("getHumidity", "getHumi", "getHum", "humidity", "getHumidityValue")

    private fun readDoubleFromFrame(frame: Any?, names: List<String>): Double? {
        if (frame == null) return null
        for (name in names) {
            try {
                val method = frame.javaClass.getMethod(name)
                val result = method.invoke(frame)
                when (result) {
                    is Number -> return result.toDouble()
                    is String -> result.toDoubleOrNull()?.let { return it }
                }
            } catch (ignored: Exception) {
            }
        }
        return null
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
        UiThreadUtil.runOnUiThread {
            try {
                val sensor = synchronized(discoveredDevices) {
                    discoveredDevices[mac]?.sensorInstance
                }
                
                pendingMac = mac
                pendingSecretKey = key ?: DEFAULT_SECRET_KEY

                Log.d(TAG, "Connecting to $mac (on UI thread) with key=${pendingSecretKey.take(4)}...")
                mBleManager.setSecretKey(pendingSecretKey)
                
                if (sensor != null) {
                    mBleManager.connect(reactContext, sensor)
                } else {
                    Log.w(TAG, "No sensor instance for $mac, trying direct MAC connect")
                    mBleManager.connect(reactContext, mac)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to initiate connection for $mac", e)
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
        UiThreadUtil.runOnUiThread {
            Log.d(TAG, "readHistoryData called for $mac (on UI thread)")
            val systemTime = System.currentTimeMillis() / 1000
            val startTime = systemTime - 60 * 60 * 24 * 7
            val endTime = systemTime

            // We create a proxy listener that can handle whichever callback is triggered
            val invocationHandler = java.lang.reflect.InvocationHandler { _, method, args ->
                if (method.name == "receiverData" && args != null && args.size >= 2) {
                    val macAddress = args[0] as? String
                    val list = args[1] as? List<*>
                    try {
                        val array = Arguments.createArray()
                        if (list != null) {
                            for (data in list) {
                                if (data == null) continue
                                try {
                                    // Extract temperature, humidity, time via reflection
                                    val tMethod = data.javaClass.getMethod("getTemperature")
                                    val hMethod = data.javaClass.getMethod("getHumidity")
                                    val timeMethod = data.javaClass.getMethod("getTime")
                                    
                                    val tempObj = tMethod.invoke(data)
                                    val humObj = hMethod.invoke(data)
                                    val timeObj = timeMethod.invoke(data)
                                    
                                    val tVal = (tempObj as? Number)?.toDouble() ?: tempObj.toString().toDoubleOrNull() ?: 0.0
                                    val hVal = (humObj as? Number)?.toDouble() ?: humObj.toString().toDoubleOrNull() ?: 0.0
                                    val timeStr = timeObj?.toString() ?: ""

                                    array.pushMap(Arguments.createMap().apply {
                                        putDouble("temperature", tVal)
                                        putDouble("humidity", hVal)
                                        putString("timestamp", timeStr)
                                    })
                                } catch (e: Exception) {
                                    Log.e(TAG, "Error parsing history record via reflection", e)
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
                null
            }

            try {
                val listenerClass = Class.forName("com.minewtech.sensor.ble.interfaces.outside.OnReceiveDataListener")
                val listenerProxy = java.lang.reflect.Proxy.newProxyInstance(
                    listenerClass.classLoader,
                    arrayOf(listenerClass),
                    invocationHandler
                )

                // Try the user-specified user API first: void readThHistoryData(String macAddress, OnReceiveDataListener listener)
                try {
                    val method = mBleManager.javaClass.getMethod("readThHistoryData", String::class.java, listenerClass)
                    method.invoke(mBleManager, mac, listenerProxy)
                    Log.d(TAG, "Successfully invoked readThHistoryData")
                    return@runOnUiThread
                } catch (e: NoSuchMethodException) {
                    Log.d(TAG, "readThHistoryData not found, trying readHtHistoryData")
                }

                // Fallback to the old method if available
                try {
                    val method = mBleManager.javaClass.getMethod("readHtHistoryData", String::class.java, Long::class.java, Long::class.java, Long::class.java, listenerClass)
                    method.invoke(mBleManager, mac, startTime, endTime, systemTime, listenerProxy)
                    Log.d(TAG, "Successfully invoked readHtHistoryData")
                    return@runOnUiThread
                } catch (e: NoSuchMethodException) {
                    Log.d(TAG, "readHtHistoryData not found")
                }
                
                Log.e(TAG, "No valid history reading method found in SDK manager")
            } catch (e: Exception) {
                Log.e(TAG, "Reflection failed to invoke history reading method", e)
            }
        }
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

    /**
     * setOpenHistoryDataStore
     *
     * Enables/disables historical data storage on the sensor.
     * Uses reflection to handle SDK variation (setOpenHistoryDataStore or setDataStoreOptionSwitch).
     */
    @ReactMethod
    fun setOpenHistoryDataStore(mac: String, isOpen: Boolean, promise: Promise) {
        Log.d(TAG, "setOpenHistoryDataStore called for $mac, isOpen=$isOpen")
        
        val listener = object : OnModifyConfigurationListener {
            override fun onModifyResult(success: Boolean) {
                Log.d(TAG, "Storage config result for $mac: $success")
                val map = Arguments.createMap().apply {
                    putString("mac", mac)
                    putBoolean("success", success)
                    putString("type", "storage")
                }
                emit("onConfigResult", map)
                promise.resolve(success)
            }
        }

        try {
            // 1. Try setOpenHistoryDataStore (User's suggested name)
            try {
                val method = mBleManager.javaClass.getMethod("setOpenHistoryDataStore", String::class.java, Boolean::class.java, OnModifyConfigurationListener::class.java)
                method.invoke(mBleManager, mac, isOpen, listener)
                return
            } catch (e: NoSuchMethodException) {
                // Ignore and try next
            }

            // 2. Try setDataStoreOptionSwitch (MST03 documentation name)
            try {
                val method = mBleManager.javaClass.getMethod("setDataStoreOptionSwitch", String::class.java, Int::class.java, OnModifyConfigurationListener::class.java)
                method.invoke(mBleManager, mac, if (isOpen) 1 else 0, listener)
                return
            } catch (e: NoSuchMethodException) {
                 // Ignore and try next
            }

            // 3. Try setIndustrialHTSensorConfiguration if it's a field there
            // (Skipping for now as it requires complex object construction)

            Log.e(TAG, "No storage configuration method found in SDK manager via reflection.")
            promise.reject("SDK_ERROR", "Device storage configuration method not supported by this SDK version.")
        } catch (e: Exception) {
            Log.e(TAG, "Reflection failed to invoke storage method", e)
            promise.reject("REFLECT_ERROR", e.message)
        }
    }

    // React Native Bridge required methods
    @ReactMethod fun addListener(event: String) {}
    @ReactMethod fun removeListeners(count: Int) {}
}
