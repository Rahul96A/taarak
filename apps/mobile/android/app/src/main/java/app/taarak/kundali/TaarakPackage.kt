package app.taarak.kundali

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class TaarakPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      BillingModule.NAME -> BillingModule(reactContext)
      FilesModule.NAME -> FilesModule(reactContext)
      PlatformModule.NAME -> PlatformModule(reactContext)
      else -> null
    }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    listOf(BillingModule.NAME, FilesModule.NAME, PlatformModule.NAME).associateWith { n ->
      ReactModuleInfo(n, n, false, false, false, true)
    }
  }
}
