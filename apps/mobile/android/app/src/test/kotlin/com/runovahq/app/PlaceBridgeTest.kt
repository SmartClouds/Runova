package com.runovahq.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.CoreConfig
import uniffi.runova_ffi.RunovaCore
import uniffi.runova_ffi.SecureStore
import uniffi.runova_ffi.ViewListener
import java.util.concurrent.ConcurrentHashMap

/** Where the person was, as `MainActivity` asks the real core for it before the first view. */
class PlaceBridgeTest {
    private class MemoryStore : SecureStore {
        val values = ConcurrentHashMap<String, String>()
        override fun get(key: String): String? = values[key]
        override fun set(key: String, value: String) { values[key] = value }
        override fun remove(key: String) { values.remove(key) }
    }

    private object NoViews : ViewListener {
        override fun onView(view: AppView) = Unit
    }

    private fun start(store: MemoryStore) =
        RunovaCore(CoreConfig("https://runovahq.test", "android", "1.0.0"), store, NoViews).engine()

    @Test
    fun theFirstStartHasNowhereToComeBackTo() {
        val place = start(MemoryStore()).savedPlace()

        assertNull(place.tab)
        assertFalse(place.onComputer)
    }

    @Test
    fun theNextStartKnowsTheTabAndTheComputer() {
        val store = MemoryStore()
        store.values["place"] = """{"tab":"deploy","desk":{"system":5,"name":"Sam's desk"}}"""

        val place = start(store).savedPlace()

        assertEquals("deploy", place.tab)
        assertTrue(place.onComputer)
    }
}
