package com.runovahq.mail.ui

import android.text.format.DateFormat
import androidx.compose.runtime.staticCompositionLocalOf
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale

/** Moments as somebody reads them, in the phone's language, its time zone and its kind of clock. */
class Times(
    private val is24Hours: Boolean,
    private val locale: Locale = Locale.getDefault(),
    private val zone: ZoneId = ZoneId.systemDefault(),
    val now: () -> Long = System::currentTimeMillis,
) {
    private val time = pattern(if (is24Hours) "Hm" else "hm")
    private val day = pattern("dMMM")
    private val dayOfYear = pattern("dMMMyyyy")
    private val full = pattern(if (is24Hours) "EEEdMMMyyyyHm" else "EEEdMMMyyyyhm")
    private val month = pattern("LLLL")
    private val monthOfYear = pattern("LLLLyyyy")

    private fun pattern(parts: String) =
        DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, parts), locale)

    private fun at(moment: Long): ZonedDateTime = Instant.ofEpochMilli(moment).atZone(zone)

    private fun today(): LocalDate = at(now()).toLocalDate()

    /** For a narrow place: the hour today, the day this year, and the date before that. */
    fun short(moment: Long): String {
        val date = at(moment)
        val today = today()
        return when {
            date.toLocalDate() == today -> time.format(date)
            date.year == today.year -> day.format(date)
            else -> dayOfYear.format(date)
        }
    }

    fun full(moment: Long): String = full.format(at(moment))

    fun day(moment: Long): String = dayOfYear.format(at(moment))

    /** The title a row stands under. */
    fun group(moment: Long): String {
        val date = at(moment).toLocalDate()
        val today = today()
        val days = ChronoUnit.DAYS.between(date, today)
        return when {
            days <= 0 -> "Today"
            days == 1L -> "Yesterday"
            days < 7 -> "This week"
            date.year == today.year && date.month == today.month -> "This month"
            date.year == today.year -> month.format(date)
            else -> monthOfYear.format(date)
        }.replaceFirstChar { it.titlecase(locale) }
    }

    /** Times people send mail at, seen from now. */
    fun later(): List<Pair<String, Long>> {
        val now = at(now())
        fun on(date: LocalDate, hour: Int) = date.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
        val today = now.toLocalDate()
        val tomorrow = today.plusDays(1)
        val monday = today.with(TemporalAdjusters.next(DayOfWeek.MONDAY))
        return buildList {
            if (now.hour < 16) add("This evening" to on(today, 18))
            add("Tomorrow morning" to on(tomorrow, 8))
            add("Tomorrow afternoon" to on(tomorrow, 13))
            // On a Sunday that is tomorrow, which is there already.
            if (monday != tomorrow) add("Monday morning" to on(monday, 8))
        }
    }

    /** A day and an hour somebody picked, as a moment. */
    fun moment(date: LocalDate, hour: Int, minute: Int): Long =
        date.atTime(hour, minute).atZone(zone).toInstant().toEpochMilli()
}

val LocalTimes = staticCompositionLocalOf<Times> { error("The times are given at the root.") }

private val UNITS = listOf("B", "KB", "MB", "GB", "TB")

/** How much room something takes: `12 KB`, `3.4 MB`. */
fun sizeText(bytes: Long): String {
    var size = bytes.toDouble()
    var unit = 0
    while (size >= 1000 && unit < UNITS.lastIndex) {
        size /= 1000
        unit += 1
    }
    val digits = if (unit >= 2 && size < 10) 1 else 0
    return String.format(Locale.getDefault(), "%.${digits}f %s", size, UNITS[unit])
}
