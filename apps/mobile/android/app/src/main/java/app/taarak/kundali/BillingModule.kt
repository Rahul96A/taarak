package app.taarak.kundali

import app.taarak.kundali.specs.NativeTaarakBillingSpec
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ConsumeParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap

/**
 * Google Play Billing Library 8 bridge for one consumable product.
 * Purchase tokens are passed to JS (which sends them to the backend) and are never logged.
 * Consumption is requested by JS only after the backend has saved the unlock.
 */
class BillingModule(private val ctx: ReactApplicationContext) : NativeTaarakBillingSpec(ctx), PurchasesUpdatedListener {

  companion object {
    const val NAME = "TaarakBilling"
  }

  private val client: BillingClient = BillingClient.newBuilder(ctx)
    .setListener(this)
    .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
    .enableAutoServiceReconnection()
    .build()

  private val waiting = mutableListOf<Pair<() -> Unit, (BillingResult) -> Unit>>()
  private var connecting = false
  private var purchasePromise: Promise? = null
  private val products = mutableMapOf<String, ProductDetails>()

  override fun getName(): String = NAME

  override fun invalidate() {
    super.invalidate()
    if (client.isReady) client.endConnection()
  }

  private fun connected(onReady: () -> Unit, onError: (BillingResult) -> Unit) {
    if (client.isReady) {
      onReady()
      return
    }
    synchronized(waiting) {
      waiting.add(onReady to onError)
      if (connecting) return
      connecting = true
    }
    client.startConnection(object : BillingClientStateListener {
      override fun onBillingSetupFinished(result: BillingResult) {
        val callbacks = synchronized(waiting) {
          connecting = false
          waiting.toList().also { waiting.clear() }
        }
        callbacks.forEach { (ok, err) -> if (result.responseCode == BillingResponseCode.OK) ok() else err(result) }
      }

      override fun onBillingServiceDisconnected() {
        synchronized(waiting) { connecting = false }
      }
    })
  }

  private fun codeOf(r: BillingResult): String = when (r.responseCode) {
    BillingResponseCode.OK -> "ok"
    BillingResponseCode.USER_CANCELED -> "canceled"
    BillingResponseCode.ITEM_ALREADY_OWNED -> "already_owned"
    BillingResponseCode.BILLING_UNAVAILABLE,
    BillingResponseCode.SERVICE_UNAVAILABLE,
    BillingResponseCode.FEATURE_NOT_SUPPORTED,
    BillingResponseCode.ITEM_UNAVAILABLE -> "unavailable"
    else -> "error"
  }

  private fun purchaseMap(p: Purchase): WritableMap = Arguments.createMap().apply {
    putString("productId", p.products.firstOrNull() ?: "")
    putString("purchaseToken", p.purchaseToken)
    putString(
      "state",
      when (p.purchaseState) {
        Purchase.PurchaseState.PURCHASED -> "purchased"
        Purchase.PurchaseState.PENDING -> "pending"
        else -> "unspecified"
      },
    )
    putString("obfuscatedAccountId", p.accountIdentifiers?.obfuscatedAccountId ?: "")
    putString("obfuscatedProfileId", p.accountIdentifiers?.obfuscatedProfileId ?: "")
    putString("orderId", p.orderId ?: "")
    putBoolean("acknowledged", p.isAcknowledged)
  }

  private fun loadProduct(productId: String, onLoaded: (ProductDetails?) -> Unit, onError: (BillingResult) -> Unit) {
    products[productId]?.let { return onLoaded(it) }
    connected({
      val params = QueryProductDetailsParams.newBuilder()
        .setProductList(
          listOf(QueryProductDetailsParams.Product.newBuilder().setProductId(productId).setProductType(ProductType.INAPP).build()),
        )
        .build()
      client.queryProductDetailsAsync(params) { result, details ->
        if (result.responseCode != BillingResponseCode.OK) {
          onError(result)
        } else {
          val pd = details.productDetailsList.firstOrNull { it.productId == productId }
          if (pd != null) products[productId] = pd
          onLoaded(pd)
        }
      }
    }, onError)
  }

  override fun getProduct(productId: String, promise: Promise) {
    loadProduct(productId, { pd ->
      val offer = pd?.oneTimePurchaseOfferDetails
      if (pd == null || offer == null) {
        promise.reject("unavailable", "Product not available")
      } else {
        promise.resolve(Arguments.createMap().apply {
          putString("productId", pd.productId)
          putString("formattedPrice", offer.formattedPrice)
          putDouble("priceMicros", offer.priceAmountMicros.toDouble())
          putString("currencyCode", offer.priceCurrencyCode)
          putString("title", pd.name)
        })
      }
    }, { r -> promise.reject(codeOf(r), "Billing error ${r.responseCode}") })
  }

  override fun purchase(productId: String, obfuscatedAccountId: String, obfuscatedProfileId: String, promise: Promise) {
    if (purchasePromise != null) {
      promise.reject("busy", "A purchase is already in progress")
      return
    }
    loadProduct(productId, { pd ->
      val activity = ctx.currentActivity
      if (pd == null || activity == null) {
        promise.resolve(result("unavailable", emptyList(), "product or activity unavailable"))
        return@loadProduct
      }
      val flow = BillingFlowParams.newBuilder()
        .setProductDetailsParamsList(listOf(BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(pd).build()))
        .setObfuscatedAccountId(obfuscatedAccountId)
        .setObfuscatedProfileId(obfuscatedProfileId)
        .build()
      purchasePromise = promise
      activity.runOnUiThread {
        val r = client.launchBillingFlow(activity, flow)
        if (r.responseCode != BillingResponseCode.OK) {
          purchasePromise = null
          promise.resolve(result(codeOf(r), emptyList(), r.debugMessage))
        }
      }
    }, { r -> promise.resolve(result(codeOf(r), emptyList(), r.debugMessage)) })
  }

  private fun result(code: String, purchases: List<Purchase>, debug: String): WritableMap = Arguments.createMap().apply {
    putString("code", code)
    putArray("purchases", Arguments.createArray().apply { purchases.forEach { pushMap(purchaseMap(it)) } })
    putString("debugMessage", debug)
  }

  override fun onPurchasesUpdated(r: BillingResult, purchases: MutableList<Purchase>?) {
    val p = purchasePromise ?: return // unsolicited update: JS recovers via queryPurchases()
    purchasePromise = null
    p.resolve(result(codeOf(r), purchases ?: emptyList(), r.debugMessage))
  }

  override fun queryPurchases(promise: Promise) {
    connected({
      client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(ProductType.INAPP).build()) { r, list ->
        if (r.responseCode != BillingResponseCode.OK) {
          promise.reject(codeOf(r), "queryPurchases failed ${r.responseCode}")
        } else {
          promise.resolve(Arguments.createArray().apply { list.forEach { pushMap(purchaseMap(it)) } })
        }
      }
    }, { r -> promise.reject(codeOf(r), "Billing unavailable ${r.responseCode}") })
  }

  override fun consume(purchaseToken: String, promise: Promise) {
    connected({
      client.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(purchaseToken).build()) { r, _ ->
        promise.resolve(r.responseCode == BillingResponseCode.OK || r.responseCode == BillingResponseCode.ITEM_NOT_OWNED)
      }
    }, { promise.resolve(false) })
  }
}
