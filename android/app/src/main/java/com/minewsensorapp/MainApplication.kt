package com.minewsensorapp

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.ylwl.industry.manager.IndustrySensorBleManager

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(MinewBlePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // Initialize Minew Industry Sensor SDK
    // The SDK instance self-manages initialization inside MinewBleModule (company id + secret key).
    loadReactNative(this)
  }
}
