package com.runovahq.mail.ui

import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class WordsTest {
    private fun on(now: String, zone: String = "UTC", is24Hours: Boolean = true) =
        Times(is24Hours, Locale.US, ZoneId.of(zone)) { at(now) }

    @Test
    fun aMomentIsAsShortAsItCanBe() {
        assertEquals("09:41", times.short(at("2026-12-14T09:41")))
        assertEquals("Dec 13", times.short(at("2026-12-13T23:59")))
        assertEquals("Dec 31, 2025", times.short(at("2025-12-31T12:00")))
        assertEquals("9:41 AM", on("2026-12-14T10:30", is24Hours = false).short(at("2026-12-14T09:41")).replace(' ', ' '))
    }

    @Test
    fun todayIsWhereThePhoneIs() {
        // Just after midnight in Amsterdam, and still the day before in UTC.
        val there = on("2026-12-13T23:30", "Europe/Amsterdam")
        assertEquals("Today", there.group(at("2026-12-13T23:10")))
        assertEquals("Yesterday", there.group(at("2026-12-13T22:50")))
    }

    @Test
    fun mailStandsUnderWhenItCame() {
        val groups = listOf("2026-12-15T10:00", "2026-12-08T10:00", "2026-12-07T10:00", "2026-11-30T10:00", "2025-12-30T10:00")
        assertEquals(listOf("Today", "This week", "This month", "November", "December 2025"), groups.map { times.group(at(it)) })
    }

    @Test
    fun mailIsSentAtTimesThatAreStillToCome() {
        assertEquals(
            listOf("This evening" to at("2026-12-14T18:00"), "Tomorrow morning" to at("2026-12-15T08:00"), "Tomorrow afternoon" to at("2026-12-15T13:00"), "Monday morning" to at("2026-12-21T08:00")),
            times.later(),
        )
        // Sunday, late. Tomorrow is Monday, so that is said once.
        assertEquals(listOf("Tomorrow morning", "Tomorrow afternoon"), on("2026-12-13T16:00").later().map { it.first })
    }

    @Test
    fun aPickedTimeIsTheOneOfThePhone() {
        assertEquals(at("2026-07-01T06:15"), on("2026-01-01T00:00", "Europe/Amsterdam").moment(LocalDate.of(2026, 7, 1), 8, 15))
    }

    @Test
    fun sizesAreRounded() {
        assertEquals(listOf("0 B", "999 B", "1 KB", "248 KB", "3.4 MB", "20 MB", "1.2 GB"), listOf(0L, 999, 1000, 248_000, 3_400_000, 20_000_000, 1_200_000_000).map(::sizeText))
    }

    @Test
    fun onlyAPictureOfALetterIsOne() {
        assertEquals(Triple("1", "m2", 3), fileAt("runova-mail://file/1/m2/3"))
        for (bad in listOf(
            "https://file/1/m2/3", "runova-mail://other/1/m2/3", "runova-mail://file/1/m2", "runova-mail://file/1/m2/x",
            "runova-mail://file/1/m2/3/4", "runova-mail://file", "", "runova-mail://file/1/m 2/3",
        )) assertNull(bad, fileAt(bad))
    }
}
