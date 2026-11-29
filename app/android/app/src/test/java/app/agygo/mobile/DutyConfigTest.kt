package app.agygo.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DutyConfigTest {
    @Test
    fun retainsNormalizedConfigFields() {
        val cfg = DutyConfig(
            serverUrl = "https://hub.example.trycloudflare.com",
            authToken = "tok-123",
            pullToken = "pull-456",
            hostName = "Workstation",
            enabled = true,
            fallbackUrl = "http://192.168.1.10:17480",
        )
        assertEquals("https://hub.example.trycloudflare.com", cfg.serverUrl)
        assertEquals("http://192.168.1.10:17480", cfg.fallbackUrl)
        assertEquals("tok-123", cfg.authToken)
        assertEquals("pull-456", cfg.pullToken)
        assertEquals("Workstation", cfg.hostName)
        assertTrue(cfg.enabled)
    }
}
