import Foundation

/// Moments as somebody reads them, in the phone's language, its time zone and its kind of clock.
struct Times {
    let now: () -> Int64
    private let calendar: Calendar
    private let locale: Locale
    private let zone: TimeZone

    init(
        locale: Locale = .autoupdatingCurrent, zone: TimeZone = .autoupdatingCurrent,
        now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
    ) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        calendar.locale = locale
        self.calendar = calendar
        self.locale = locale
        self.zone = zone
        self.now = now
    }

    /// `j` is the hour as this phone writes it, with 12 or with 24.
    private func text(_ moment: Int64, _ parts: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = zone
        formatter.setLocalizedDateFormatFromTemplate(parts)
        return formatter.string(from: date(moment))
    }

    func date(_ moment: Int64) -> Date { Date(timeIntervalSince1970: Double(moment) / 1000) }

    /// For a narrow place: the hour today, the day this year, and the date before that.
    func short(_ moment: Int64) -> String {
        let (day, today) = (date(moment), date(now()))
        if calendar.isDate(day, inSameDayAs: today) { return text(moment, "jmm") }
        return text(moment, calendar.isDate(day, equalTo: today, toGranularity: .year) ? "dMMM" : "dMMMyyyy")
    }

    func full(_ moment: Int64) -> String { text(moment, "EEEdMMMyyyyjmm") }

    func day(_ moment: Int64) -> String { text(moment, "dMMMyyyy") }

    /// The title a row stands under.
    func group(_ moment: Int64) -> String {
        let (day, today) = (date(moment), date(now()))
        let between = calendar.dateComponents([.day], from: calendar.startOfDay(for: day), to: calendar.startOfDay(for: today))
        let days = between.day ?? 0
        if days <= 0 { return "Today" }
        if days == 1 { return "Yesterday" }
        if days < 7 { return "This week" }
        if calendar.isDate(day, equalTo: today, toGranularity: .month) { return "This month" }
        let month = text(moment, calendar.isDate(day, equalTo: today, toGranularity: .year) ? "LLLL" : "LLLLyyyy")
        return month.prefix(1).uppercased(with: locale) + month.dropFirst()
    }

    struct Later: Equatable {
        let name: String
        let at: Int64
    }

    /// Times people send mail at, seen from now.
    func later() -> [Later] {
        let now = date(now())
        let today = calendar.startOfDay(for: now)
        func on(_ days: Int, _ hour: Int, _ name: String) -> Later {
            let day = calendar.date(byAdding: .day, value: days, to: today) ?? today
            let at = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day
            return Later(name: name, at: Int64(at.timeIntervalSince1970 * 1000))
        }
        // Sunday is 1, so Monday is 2. Today never counts, also when it is a Monday.
        let monday = (2 - calendar.component(.weekday, from: today) + 6) % 7 + 1
        var all: [Later] = []
        if calendar.component(.hour, from: now) < 16 { all.append(on(0, 18, "This evening")) }
        all.append(on(1, 8, "Tomorrow morning"))
        all.append(on(1, 13, "Tomorrow afternoon"))
        // On a Sunday that is tomorrow, which is there already.
        if monday != 1 { all.append(on(monday, 8, "Monday morning")) }
        return all
    }
}

/// How much room something takes: `12 KB`, `3.4 MB`.
func sizeText(_ bytes: Int64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"]
    var size = Double(bytes)
    var unit = 0
    while size >= 1000 && unit < units.count - 1 {
        size /= 1000
        unit += 1
    }
    return String(format: unit >= 2 && size < 10 ? "%.1f" : "%.0f", locale: .autoupdatingCurrent, size) + " " + units[unit]
}
