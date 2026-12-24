package il.galax.sabashiurim;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONObject;

public class MainActivity extends Activity {

    private static final String START_URL = "https://menroz.github.io/saba-shiurim/";
    private WebView web;
    private SpeechRecognizer sr;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // keep the screen on while a lesson plays
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // ask once for camera + microphone, needed for video calls with the family
        try {
            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO, Manifest.permission.MODIFY_AUDIO_SETTINGS}, 1);
            }
        } catch (Exception ignored) {}

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override public void run() { request.grant(request.getResources()); }
                });
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String host = request.getUrl().getHost();
                if (host == null) return false;
                // Block navigating the main page away from our site (the lock);
                // let embedded frames (YouTube player) load normally.
                if (request.isForMainFrame()) {
                    return !host.endsWith("menroz.github.io");
                }
                return false;
            }
        });

        web.addJavascriptInterface(new SpeechBridge(), "AndroidSpeech");
        initSpeech();

        setContentView(web);
        hideSystemUI();
        web.loadUrl(START_URL);
    }

    private void initSpeech() {
        try {
            tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
                @Override public void onInit(int status) {
                    if (status == TextToSpeech.SUCCESS) { tts.setLanguage(new Locale("he", "IL")); ttsReady = true; }
                }
            });
        } catch (Exception ignored) {}
        try {
            if (SpeechRecognizer.isRecognitionAvailable(this)) {
                sr = SpeechRecognizer.createSpeechRecognizer(this);
                sr.setRecognitionListener(new RecognitionListener() {
                    @Override public void onResults(Bundle b) { emitResult(b, true); }
                    @Override public void onPartialResults(Bundle b) { emitResult(b, false); }
                    @Override public void onError(int e) { toJs("window.onNativeSpeechError&&window.onNativeSpeechError(" + e + ")"); }
                    @Override public void onReadyForSpeech(Bundle p) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float r) {}
                    @Override public void onBufferReceived(byte[] x) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onEvent(int t, Bundle p) {}
                });
            }
        } catch (Exception ignored) {}
    }

    private void emitResult(Bundle b, boolean isFinal) {
        ArrayList<String> hits = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String text = (hits != null && !hits.isEmpty()) ? hits.get(0) : "";
        toJs("window.onNativeSpeech&&window.onNativeSpeech(" + JSONObject.quote(text) + "," + isFinal + ")");
    }

    private void toJs(final String js) {
        runOnUiThread(new Runnable() { @Override public void run() { if (web != null) web.evaluateJavascript(js, null); } });
    }

    private class SpeechBridge {
        @JavascriptInterface public boolean available() { return sr != null; }
        @JavascriptInterface public void startListen() {
            runOnUiThread(new Runnable() { @Override public void run() {
                if (sr == null) return;
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "he-IL");
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1800L);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 2500L);
                try { sr.cancel(); } catch (Exception e) {}
                try { sr.startListening(i); } catch (Exception e) {}
            }});
        }
        @JavascriptInterface public void stopListen() {
            runOnUiThread(new Runnable() { @Override public void run() { if (sr != null) { try { sr.stopListening(); } catch (Exception e) {} } }});
        }
        @JavascriptInterface public void speak(final String text) {
            runOnUiThread(new Runnable() { @Override public void run() {
                if (tts != null && ttsReady && text != null && text.length() > 0) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "u1");
            }});
        }
        @JavascriptInterface public String voices() {
            org.json.JSONArray arr = new org.json.JSONArray();
            try {
                if (tts != null && ttsReady) {
                    for (android.speech.tts.Voice v : tts.getVoices()) {
                        String lang = v.getLocale().getLanguage();
                        if (!("he".equals(lang) || "iw".equals(lang))) continue;
                        JSONObject o = new JSONObject();
                        o.put("name", v.getName());
                        o.put("network", v.isNetworkConnectionRequired());
                        o.put("quality", v.getQuality());
                        arr.put(o);
                    }
                }
            } catch (Exception ignored) {}
            return arr.toString();
        }
        @JavascriptInterface public void setVoice(final String name) {
            runOnUiThread(new Runnable() { @Override public void run() {
                try {
                    if (tts == null || !ttsReady || name == null) return;
                    for (android.speech.tts.Voice v : tts.getVoices()) { if (name.equals(v.getName())) { tts.setVoice(v); break; } }
                } catch (Exception ignored) {}
            }});
        }
        @JavascriptInterface public void setRate(final float r) {
            runOnUiThread(new Runnable() { @Override public void run() { try { if (tts != null) tts.setSpeechRate(r); } catch (Exception ignored) {} }});
        }
        @JavascriptInterface public void setPitch(final float p) {
            runOnUiThread(new Runnable() { @Override public void run() { try { if (tts != null) tts.setPitch(p); } catch (Exception ignored) {} }});
        }
        @JavascriptInterface public void stopSpeak() {
            runOnUiThread(new Runnable() { @Override public void run() { if (tts != null) { try { tts.stop(); } catch (Exception e) {} } }});
        }
    }

    @Override
    protected void onDestroy() {
        try { if (sr != null) sr.destroy(); } catch (Exception e) {}
        try { if (tts != null) { tts.stop(); tts.shutdown(); } } catch (Exception e) {}
        super.onDestroy();
    }

    private void hideSystemUI() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUI();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        }
        // otherwise swallow: the app stays open (locked kiosk behavior)
    }
}
