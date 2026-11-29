package app.agygo.mobile;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AgyDutyPlugin.class);
        super.onCreate(savedInstanceState);
        handleSessionIntent(getIntent());
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (!AgyDutyPlugin.Companion.dispatchBackPressed()) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleSessionIntent(intent);
    }

    private void handleSessionIntent(Intent intent) {
        if (intent == null) return;
        String sessionId = intent.getStringExtra(AgyDutyService.EXTRA_SESSION_ID);
        if (sessionId != null && !sessionId.isEmpty()) {
            AgyDutyPlugin.Companion.dispatchNotificationTap(sessionId);
        }
    }
}
