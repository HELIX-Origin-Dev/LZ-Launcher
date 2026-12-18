package com.helixorigin.lzlauncher;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(HelixSecureStoragePlugin.class);
        registerPlugin(HelixSafeBrowserPlugin.class);
        registerPlugin(HelixAndroidGamesPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
