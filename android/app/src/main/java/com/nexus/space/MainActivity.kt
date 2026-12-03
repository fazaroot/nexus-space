package com.nexus.space

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat

class MainActivity : FragmentActivity() {
    private lateinit var webView: WebView
    private lateinit var overlay: LinearLayout
    private lateinit var statusText: TextView
    private lateinit var errorText: TextView
    private lateinit var reloadButton: Button
    private lateinit var progressBar: ProgressBar

    private var lastError: String = "tidak ada"
    private var lastConsole: String = "tidak ada"
    private var rootCheckAttempts = 0

    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setBackgroundDrawable(ColorDrawable(Color.parseColor("#080D18")))

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#080D18"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#080D18"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                rootCheckAttempts = 0
                showLoading("Memuat antarmuka…")
            }

            override fun onPageFinished(view: WebView, url: String?) {
                checkRootRendered()
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                lastError = "HTTP/resource error ${error.errorCode}: ${error.description} (${request.url})"
                if (request.isForMainFrame) showDiagnostic(lastError)
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                lastError = "HTTP ${errorResponse.statusCode} (${request.url})"
                if (request.isForMainFrame) showDiagnostic(lastError)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                lastConsole =
                    "${consoleMessage.messageLevel()}: ${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})"
                return true
            }
        }

        webView.addJavascriptInterface(NexusBridge(this), "NexusBridge")

        overlay = buildOverlay()

        root.addView(webView)
        root.addView(overlay)
        setContentView(root)

        showLoading("Memuat antarmuka…")
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    private fun buildOverlay(): LinearLayout {
        val density = resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()

        val logo = ImageView(this).apply {
            setImageResource(R.drawable.ic_nexus_logo)
            layoutParams = LinearLayout.LayoutParams(dp(96), dp(96))
        }
        val title = TextView(this).apply {
            text = "NEXUS SPACE"
            setTextColor(Color.parseColor("#F3F7FF"))
            textSize = 20f
            gravity = Gravity.CENTER
            letterSpacing = 0.12f
        }
        progressBar = ProgressBar(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(40)).apply { topMargin = dp(16) }
        }
        statusText = TextView(this).apply {
            setTextColor(Color.parseColor("#A8B8D0"))
            textSize = 14f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }
        errorText = TextView(this).apply {
            setTextColor(Color.parseColor("#FF647C"))
            textSize = 13f
            gravity = Gravity.CENTER
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(16); leftMargin = dp(24); rightMargin = dp(24) }
        }
        reloadButton = Button(this).apply {
            text = "Muat Ulang"
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(16) }
            setOnClickListener {
                rootCheckAttempts = 0
                showLoading("Memuat ulang…")
                webView.reload()
            }
        }

        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#080D18"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            addView(logo)
            addView(title)
            addView(progressBar)
            addView(statusText)
            addView(errorText)
            addView(reloadButton)
        }
    }

    private fun showLoading(message: String) {
        overlay.visibility = View.VISIBLE
        progressBar.visibility = View.VISIBLE
        statusText.text = message
        errorText.visibility = View.GONE
        reloadButton.visibility = View.GONE
    }

    private fun showDiagnostic(reason: String) {
        val webViewVersion =
            WebViewCompat.getCurrentWebViewPackage(this)?.versionName ?: "tidak diketahui"
        overlay.visibility = View.VISIBLE
        progressBar.visibility = View.GONE
        statusText.text = "Antarmuka gagal dimuat"
        errorText.text =
            "Alasan: $reason\n" +
                "URL: ${webView.url ?: "-"}\n" +
                "Versi WebView: $webViewVersion\n" +
                "Error terakhir: $lastError\n" +
                "Konsol terakhir: $lastConsole"
        errorText.visibility = View.VISIBLE
        reloadButton.visibility = View.VISIBLE
    }

    private fun checkRootRendered() {
        webView.evaluateJavascript(
            "(function(){var r=document.getElementById('root');return r?r.innerHTML.length:-1;})()"
        ) { value ->
            val length = value?.toIntOrNull() ?: -1
            if (length > 0) {
                overlay.visibility = View.GONE
            } else if (rootCheckAttempts < 8) {
                rootCheckAttempts++
                handler.postDelayed({ checkRootRendered() }, 600)
            } else {
                showDiagnostic("Elemen #root kosong setelah halaman selesai dimuat (panjang isi: $length)")
            }
        }
    }

    fun evaluateJs(script: String) {
        runOnUiThread { webView.evaluateJavascript(script, null) }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
