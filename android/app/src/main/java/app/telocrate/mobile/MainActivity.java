package app.telocrate.mobile;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        View content = findViewById(android.R.id.content);
        if (content != null) {
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.addJavascriptInterface(new UpdaterBridge(), "TeloDriveUpdater");
        }
    }

    private class UpdaterBridge {
        @JavascriptInterface
        public void installApk(String apkUrl) {
            Handler main = new Handler(Looper.getMainLooper());
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getPackageManager().canRequestPackageInstalls()) {
                main.post(() -> {
                    Toast.makeText(
                        MainActivity.this,
                        "Allow 'Install unknown apps' for TeloDrive, then tap Update again.",
                        Toast.LENGTH_LONG
                    ).show();
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                    );
                    startActivity(permIntent);
                });
                return;
            }

            main.post(() -> Toast.makeText(
                MainActivity.this,
                "Downloading update...",
                Toast.LENGTH_SHORT
            ).show());

            new Thread(() -> {
                try {
                    URL url = new URL(apkUrl);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(60000);
                    conn.connect();
                    if (conn.getResponseCode() >= 400) {
                        throw new RuntimeException("Server returned HTTP " + conn.getResponseCode());
                    }

                    File outFile = new File(getCacheDir(), "TeloDrive-update.apk");
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                        }
                        out.flush();
                    }
                    conn.disconnect();

                    main.post(() -> {
                        try {
                            Uri apkUri = FileProvider.getUriForFile(
                                MainActivity.this,
                                getPackageName() + ".fileprovider",
                                outFile
                            );
                            Intent installIntent = new Intent(Intent.ACTION_VIEW);
                            installIntent.setDataAndType(
                                apkUri,
                                "application/vnd.android.package-archive"
                            );
                            installIntent.addFlags(
                                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
                            );
                            startActivity(installIntent);
                        } catch (Exception ex) {
                            Toast.makeText(
                                MainActivity.this,
                                "Install failed: " + ex.getMessage(),
                                Toast.LENGTH_LONG
                            ).show();
                        }
                    });
                } catch (Exception ex) {
                    main.post(() -> Toast.makeText(
                        MainActivity.this,
                        "Download failed: " + ex.getMessage(),
                        Toast.LENGTH_LONG
                    ).show());
                }
            }).start();
        }
    }
}
