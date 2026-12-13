import SwiftUI

/// The opaque panel the other views are drawn on, over the board's background.
private struct BoardViewPanel<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.palette) private var palette

    var body: some View {
        content()
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(palette.background.opacity(0.97))
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .padding(8)
    }
}

// MARK: - Table

/// A phone has no room for columns, so every row says what it has, and the order is picked above.
struct BoardTableScreen: View {
    let board: BoardView
    let intents: BoardIntents
    @State private var sorting = false
    @Environment(\.palette) private var palette

    var body: some View {
        if let table = board.table {
            ZStack {
                BoardViewPanel {
                    VStack(spacing: 0) {
                        HStack {
                            RunovaText(
                                board.shownLabel ?? "\(table.rows.count) cards", style: RunovaType.small,
                                color: palette.mutedForeground)
                            Spacer(minLength: 8)
                            RunovaChip(text: order(table), icon: RunovaIcons.sort) { sorting = true }
                        }
                        .padding(.leading, 14)
                        .padding(.trailing, 8)
                        .padding(.top, 8)
                        if table.rows.isEmpty { BoardQuiet("No cards to show.").padding(16) }
                        ScrollView {
                            LazyVStack(spacing: 2) {
                                ForEach(table.rows, id: \.card.id) { row in
                                    BoardTableRow(row: row, canWrite: board.canWrite, intents: intents)
                                }
                            }
                            .padding(8)
                        }
                    }
                }
                if sorting { sheet(table) }
            }
        }
    }

    private func order(_ table: BoardTableView) -> String {
        let name = table.sorts.first { $0.value == table.sort }?.label ?? ""
        return table.down ? "\(name), turned round" : name
    }

    private func sheet(_ table: BoardTableView) -> some View {
        BoardSheet(title: "Sort the cards", onClose: { sorting = false }) {
            ForEach(table.sorts, id: \.value) { each in
                let on = each.value == table.sort
                let turns = on && each.value != "board"
                BoardMenuRow(
                    title: each.label, icon: nil, detail: turns ? "Tap again to turn it round" : nil, danger: false,
                    picked: on, leading: { EmptyView() },
                    trailing: {
                        if turns {
                            RunovaIcon(
                                glyph: table.down ? RunovaIcons.down : RunovaIcons.up, size: 12,
                                color: palette.mutedForeground)
                        }
                    }
                ) {
                    intents.act(.sortTable(by: each.value))
                    if !on { sorting = false }
                }
            }
        }
    }
}

private struct BoardTableRow: View {
    let row: TableRowView
    let canWrite: Bool
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        let card = row.card
        HStack(spacing: 0) {
            BoardDoneCircle(done: card.done, label: "Done: \(card.title)", enabled: canWrite && !card.saving) {
                intents.act(.completeCard(id: card.id, done: $0))
            }
            Button {
                intents.act(.openCard(id: card.id))
            } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                        RunovaText(
                            card.title, style: RunovaType.label,
                            color: card.done ? palette.mutedForeground : palette.foreground, maxLines: 2
                        )
                        .strikethrough(card.done)
                        facts(card)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !card.people.isEmpty { BoardPeople(people: card.people, most: 2, size: 22) }
                }
                .padding(.vertical, 9)
                .padding(.trailing, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(card.saving)
        }
    }

    private func facts(_ card: CardTileView) -> some View {
        BoardFlow(spacing: 8, lineSpacing: 4) {
            HStack(spacing: 5) {
                Circle()
                    .fill(row.listColor.map { BoardPaint.of($0).solid } ?? palette.mutedForeground.opacity(0.5))
                    .frame(width: 7, height: 7)
                RunovaText(row.list, style: RunovaType.small, color: palette.mutedForeground)
            }
            if let due = card.due { BoardDuePill(due: due) }
            ForEach(card.labels, id: \.id) { BoardLabelPill(label: $0) }
            if let checklist = card.checklist {
                RunovaText(checklist, style: RunovaType.small, color: palette.mutedForeground)
            }
            ForEach(card.fields, id: \.self) { field in
                RunovaText(field, style: RunovaType.small, color: palette.mutedForeground)
            }
        }
    }
}

// MARK: - Calendar

struct BoardCalendarScreen: View {
    let board: BoardView
    let intents: BoardIntents
    @State private var placing = false
    @Environment(\.palette) private var palette

    var body: some View {
        if let calendar = board.calendar {
            ZStack {
                BoardViewPanel {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            month(calendar)
                            ForEach(calendar.weeks.indices, id: \.self) { at in
                                BoardCalendarWeek(week: calendar.weeks[at], intents: intents)
                            }
                            picked(calendar)
                        }
                        .padding(.bottom, 16)
                    }
                }
                if placing { sheet(calendar) }
            }
        }
    }

    private func month(_ calendar: BoardCalendarView) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                RunovaText(calendar.title, style: RunovaType.title).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                RunovaChip(text: "Today") { intents.act(.showToday) }
                BoardIconButton(icon: RunovaIcons.back, label: "Month before") { intents.act(.showMonth(by: -1)) }
                BoardIconButton(icon: RunovaIcons.forward, label: "Month after") { intents.act(.showMonth(by: 1)) }
            }
            .padding(.leading, 14)
            .padding(.trailing, 4)
            .padding(.top, 6)
            HStack(spacing: 0) {
                ForEach(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], id: \.self) { name in
                    RunovaText(name, style: RunovaType.caption, color: palette.mutedForeground)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
            }
            .padding(.horizontal, 6)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder private func picked(_ calendar: BoardCalendarView) -> some View {
        HStack {
            RunovaText(calendar.pickedTitle, style: RunovaType.labelStrong).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            if board.canWrite, !calendar.undated.isEmpty {
                RunovaChip(text: "Put a card here", icon: RunovaIcons.add) { placing = true }
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 8)
        .padding(.top, 16)
        .padding(.bottom, 6)
        if calendar.pickedCards.isEmpty { BoardQuiet("Nothing on this day.").padding(.horizontal, 12) }
        ForEach(calendar.pickedCards, id: \.id) { card in
            Button {
                intents.act(.openCard(id: card.id))
            } label: {
                BoardCardTile(card: card)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(card.spoken)
            .accessibilityAddTraits(.isButton)
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
        }
    }

    private func sheet(_ calendar: BoardCalendarView) -> some View {
        BoardSheet(title: "Due on \(calendar.pickedTitle)", onClose: { placing = false }) {
            ForEach(calendar.undated, id: \.id) { card in
                BoardMenuRow(card.title, icon: RunovaIcons.calendar) {
                    intents.act(.putOnDay(id: card.id, day: calendar.picked))
                    placing = false
                }
            }
        }
    }
}

private struct BoardCalendarWeek: View {
    let week: CalendarWeekView
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    private let barHeight: CGFloat = 16
    private let height: CGFloat = 84

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width / 7
            ZStack(alignment: .topLeading) {
                HStack(spacing: 0) {
                    ForEach(week.days, id: \.day) { day($0) }
                }
                // Drawn over the days and without a tap of their own: a day is a better target than a thin bar.
                ForEach(week.bars.indices, id: \.self) { at in
                    let bar = week.bars[at]
                    BoardCalendarBar(bar: bar)
                        .frame(width: width * CGFloat(bar.to - bar.from + 1), height: barHeight)
                        .offset(x: width * CGFloat(bar.from), y: 28 + (barHeight + 2) * CGFloat(bar.row))
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
        }
        .frame(height: height)
        .overlay(alignment: .top) { palette.foreground.opacity(0.08).frame(height: 1) }
        .padding(.horizontal, 6)
    }

    private func day(_ each: CalendarDayView) -> some View {
        Button {
            intents.act(.pickDay(day: each.day))
        } label: {
            VStack(spacing: 0) {
                RunovaText(each.number, style: RunovaType.caption, color: ink(each))
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(each.today ? palette.primary : .clear))
                Spacer(minLength: 0)
                if each.hidden > 0 {
                    RunovaText(
                        "+\(each.hidden)", style: RunovaTextStyle(size: 10, lineHeight: 12, weight: 500),
                        color: palette.mutedForeground)
                }
            }
            .padding(.top, 4)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .background(each.picked ? palette.primary.opacity(0.09) : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(each.spoken)
        .accessibilityAddTraits(each.picked ? [.isButton, .isSelected] : .isButton)
    }

    private func ink(_ each: CalendarDayView) -> Color {
        if each.today { return palette.primaryForeground }
        return each.inMonth ? palette.foreground : palette.mutedForeground.opacity(0.5)
    }
}

private struct BoardCalendarBar: View {
    let bar: CalendarBarView
    @Environment(\.palette) private var palette

    var body: some View {
        let paint = bar.color.map { BoardPaint.of($0) }
        let fill = paint?.solid ?? palette.foreground.opacity(0.14)
        let ink = bar.done ? palette.mutedForeground : (paint?.ink ?? palette.foreground)
        HStack(spacing: 0) {
            if bar.late, bar.starts { palette.severityCritical.frame(width: 3) }
            RunovaText(
                bar.title, style: RunovaTextStyle(size: 10, lineHeight: 12, weight: 500), color: ink, maxLines: 1
            )
            .padding(.leading, bar.late ? 3 : 4)
            .padding(.trailing, 2)
            Spacer(minLength: 0)
        }
        .frame(maxHeight: .infinity)
        .background(fill.opacity(bar.done ? 0.45 : 1))
        .clipShape(BoardBarShape(starts: bar.starts, ends: bar.ends))
        .padding(.leading, bar.starts ? 2 : 0)
        .padding(.trailing, bar.ends ? 2 : 0)
    }
}

/// Round only where a card starts or ends, so one that goes on into the next week looks cut.
private struct BoardBarShape: Shape {
    let starts: Bool
    let ends: Bool

    func path(in rect: CGRect) -> Path {
        var corners: UIRectCorner = []
        if starts { corners.formUnion([.topLeft, .bottomLeft]) }
        if ends { corners.formUnion([.topRight, .bottomRight]) }
        return Path(
            UIBezierPath(roundedRect: rect, byRoundingCorners: corners, cornerRadii: CGSize(width: 5, height: 5)).cgPath)
    }
}

// MARK: - Timeline

private let laneNames: [(LaneBy, String)] = [(.list, "Lists"), (.person, "People"), (.label, "Labels")]
private let timelineScales: [(TimelineScale, String)] = [(.days, "Days"), (.weeks, "Weeks"), (.months, "Months")]
private let laneRow: CGFloat = 30
private let timelineHead: CGFloat = 40

private func dayWidth(_ scale: TimelineScale) -> CGFloat {
    switch scale {
    case .days: return 38
    case .weeks: return 15
    case .months: return 5
    }
}

struct BoardTimelineScreen: View {
    let board: BoardView
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        if let timeline = board.timeline {
            BoardViewPanel {
                VStack(alignment: .leading, spacing: 0) {
                    choices(timeline)
                    if let undated = timeline.undatedLabel {
                        RunovaText(undated, style: RunovaType.small, color: palette.mutedForeground)
                            .padding(.horizontal, 14)
                    }
                    if timeline.lanes.isEmpty {
                        BoardQuiet("Cards with a date show up here.").padding(16)
                    } else {
                        ScrollView {
                            ZStack(alignment: .topLeading) {
                                days(timeline)
                                // The names of the lanes stay where they are while the days move under them.
                                names(timeline).allowsHitTesting(false).accessibilityHidden(true)
                            }
                        }
                    }
                }
            }
        }
    }

    private func choices(_ timeline: BoardTimelineView) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(laneNames, id: \.1) { by, name in
                    chip(name, on: timeline.by == by) { .showLanes(by: by, scale: timeline.scale) }
                }
                palette.foreground.opacity(0.12).frame(width: 1, height: 20)
                ForEach(timelineScales, id: \.1) { scale, name in
                    chip(name, on: timeline.scale == scale) { .showLanes(by: timeline.by, scale: scale) }
                }
            }
            .padding(8)
        }
    }

    private func chip(_ name: String, on: Bool, intent: @escaping () -> BoardIntent) -> some View {
        RunovaChip(text: name, tone: on ? .primary : .soft) { intents.act(intent()) }
            .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func height(_ lane: TimelineLaneView) -> CGFloat { 26 + laneRow * CGFloat(lane.rows) + 8 }

    private func days(_ timeline: BoardTimelineView) -> some View {
        let day = dayWidth(timeline.scale)
        return ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    BoardTimelineHead(timeline: timeline, day: day)
                    ForEach(timeline.lanes, id: \.id) { lane in
                        ZStack(alignment: .topLeading) {
                            BoardTimelineDays(timeline: timeline, day: day)
                            ForEach(lane.bars.indices, id: \.self) { at in
                                let bar = lane.bars[at]
                                BoardTimelineBar(bar: bar, day: day) { intents.act(.openCard(id: bar.cardId)) }
                                    .offset(x: day * CGFloat(bar.from), y: 26 + laneRow * CGFloat(bar.row))
                            }
                        }
                        .frame(height: height(lane), alignment: .topLeading)
                    }
                }
                .frame(width: day * CGFloat(timeline.days), alignment: .topLeading)
                .background(alignment: .topLeading) {
                    // Something to scroll to, since a day has no view of its own.
                    HStack(spacing: 0) {
                        Color.clear.frame(width: max(0, day * CGFloat(timeline.today) - 90), height: 1)
                        Color.clear.frame(width: 1, height: 1).id("today")
                    }
                }
            }
            .onAppear { reader.scrollTo("today", anchor: .leading) }
            .onChange(of: timeline.scale) { _ in
                DispatchQueue.main.async { reader.scrollTo("today", anchor: .leading) }
            }
        }
    }

    private func names(_ timeline: BoardTimelineView) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.clear.frame(width: 1, height: timelineHead)
            ForEach(timeline.lanes, id: \.id) { lane in
                HStack(spacing: 5) {
                    if let color = lane.color {
                        Circle().fill(BoardPaint.of(color).solid).frame(width: 7, height: 7)
                    }
                    RunovaText(lane.name, style: RunovaType.caption, maxLines: 1)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 2)
                .background(Capsule().fill(palette.popover.opacity(0.92)))
                .padding(.leading, 8)
                .padding(.top, 4)
                .frame(height: height(lane), alignment: .topLeading)
            }
        }
    }
}

private struct BoardTimelineBar: View {
    let bar: TimelineBarView
    let day: CGFloat
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 7)
        let fill = bar.color.map { BoardPaint.of($0).solid } ?? palette.mutedForeground.opacity(0.4)
        Button(action: action) {
            HStack(spacing: 6) {
                shape.fill(fill.opacity(bar.done ? 0.45 : 1))
                    .overlay(shape.strokeBorder(bar.late ? palette.severityCritical : .clear, lineWidth: 1.5))
                    .frame(width: max(8, day * CGFloat(bar.days)), height: 24)
                RunovaText(
                    bar.title, style: RunovaType.small, color: bar.done ? palette.mutedForeground : palette.foreground,
                    maxLines: 1
                )
                .fixedSize()
            }
            .frame(height: 28)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bar.spoken)
        .accessibilityAddTraits(.isButton)
    }
}

/// The weekends behind a lane, and the line of today.
private struct BoardTimelineDays: View {
    let timeline: BoardTimelineView
    let day: CGFloat
    @Environment(\.palette) private var palette

    var body: some View {
        Canvas { context, size in
            for at in 0..<Int(timeline.days) {
                let weekday = (Int(timeline.firstWeekday) + at) % 7
                guard weekday == 0 || weekday == 6 else { continue }
                let area = CGRect(x: day * CGFloat(at), y: 0, width: day, height: size.height)
                context.fill(Path(area), with: .color(palette.foreground.opacity(0.035)))
            }
            let today = CGRect(x: day * (CGFloat(timeline.today) + 0.5), y: 0, width: 1.5, height: size.height)
            context.fill(Path(today), with: .color(palette.primary))
            let line = CGRect(x: 0, y: size.height - 1, width: size.width, height: 1)
            context.fill(Path(line), with: .color(palette.foreground.opacity(0.08)))
        }
        .accessibilityHidden(true)
    }
}

private struct BoardTimelineHead: View {
    let timeline: BoardTimelineView
    let day: CGFloat
    @Environment(\.palette) private var palette

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            ForEach(timeline.months, id: \.at) { month in
                RunovaText(month.label, style: RunovaType.captionStrong, maxLines: 1)
                    .frame(width: max(0, day * CGFloat(month.days) - 6), alignment: .leading)
                    .offset(x: day * CGFloat(month.at) + 6, y: 2)
            }
            ForEach(timeline.ticks, id: \.at) { tick in
                RunovaText(tick.label, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                    .fixedSize()
                    .offset(x: day * CGFloat(tick.at) + 4, y: 21)
            }
        }
        .frame(height: timelineHead)
        .accessibilityHidden(true)
    }
}

// MARK: - Dashboard

struct BoardDashboardScreen: View {
    let board: BoardView
    @Environment(\.palette) private var palette

    var body: some View {
        if let stats = board.dashboard {
            BoardViewPanel {
                ScrollView {
                    VStack(spacing: 10) {
                        HStack(spacing: 10) {
                            number(stats.open, "Open", stats.openDetail, palette.foreground)
                            number(
                                stats.overdue, "Overdue", "Past the due date",
                                stats.overdue > 0 ? palette.severityCritical : palette.foreground)
                        }
                        HStack(spacing: 10) {
                            number(stats.soon, "Due soon", "In the next 7 days", palette.foreground)
                            number(stats.done, "Done", stats.doneDetail, palette.success)
                        }
                        BoardWeeks(weeks: stats.weeks)
                        BoardBars(
                            title: "Cards by list", rows: stats.lists.map { BoardBarRow(row: $0, first: $0.open, second: $0.done) },
                            names: ("Open", "Done"), inks: (palette.severityInfo, palette.success))
                        BoardBars(
                            title: "Open cards by person", rows: stats.people.map(late), names: ("On time", "Overdue"),
                            inks: (palette.severityInfo, palette.severityCritical))
                        BoardBars(
                            title: "Open cards by label", rows: stats.labels.map(late), names: ("On time", "Overdue"),
                            inks: (palette.severityInfo, palette.severityCritical))
                        BoardQuiet("Templates and archived cards do not count.")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(12)
                }
            }
        }
    }

    /// What is late is some of what is open, and not beside it.
    private func late(_ row: StatRowView) -> BoardBarRow {
        BoardBarRow(row: row, first: row.open - min(row.open, row.overdue), second: row.overdue)
    }

    private func number(_ value: UInt32, _ name: String, _ detail: String, _ ink: Color) -> some View {
        BoardStatPanel {
            VStack(alignment: .leading, spacing: 2) {
                RunovaText("\(value)", style: RunovaTextStyle(size: 28, lineHeight: 32, weight: 700), color: ink)
                RunovaText(name, style: RunovaType.labelStrong)
                RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct BoardStatPanel<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(shape.fill(palette.card))
            .overlay(shape.strokeBorder(palette.foreground.opacity(0.08), lineWidth: 1))
    }
}

private struct BoardWeeks: View {
    let weeks: [WeekStatView]
    @Environment(\.palette) private var palette

    var body: some View {
        let most = max(1, weeks.map(\.done).max() ?? 1)
        BoardStatPanel {
            VStack(alignment: .leading, spacing: 10) {
                RunovaText("Done each week", style: RunovaType.labelStrong).accessibilityAddTraits(.isHeader)
                HStack(alignment: .bottom, spacing: 8) {
                    ForEach(weeks.indices, id: \.self) { at in column(weeks[at], most: most) }
                }
                .frame(height: 110, alignment: .bottom)
            }
        }
    }

    private func column(_ week: WeekStatView, most: UInt32) -> some View {
        let share = CGFloat(week.done) / CGFloat(most)
        return VStack(spacing: 4) {
            if week.done > 0 { RunovaText("\(week.done)", style: RunovaType.caption) }
            RoundedRectangle(cornerRadius: week.done > 0 ? 4 : 1)
                .fill(week.done > 0 ? palette.success : palette.foreground.opacity(0.12))
                .frame(height: 2 + 66 * share)
            RunovaText(
                week.label, style: RunovaTextStyle(size: 9, lineHeight: 12, weight: 500), color: palette.mutedForeground,
                maxLines: 1)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(week.label): \(week.done) done")
    }
}

private struct BoardBarRow {
    let row: StatRowView
    let first: UInt32
    let second: UInt32
}

/// Two parts in one bar for every row, as long as the row is large.
private struct BoardBars: View {
    let title: String
    let rows: [BoardBarRow]
    let names: (String, String)
    let inks: (Color, Color)
    @Environment(\.palette) private var palette

    private var most: CGFloat { CGFloat(max(1, rows.map { $0.first + $0.second }.max() ?? 1)) }

    var body: some View {
        if !rows.isEmpty {
            BoardStatPanel {
                VStack(alignment: .leading, spacing: 9) {
                    RunovaText(title, style: RunovaType.labelStrong).accessibilityAddTraits(.isHeader)
                    HStack(spacing: 14) {
                        key(names.0, inks.0)
                        key(names.1, inks.1)
                    }
                    ForEach(rows.indices, id: \.self) { at in bar(rows[at]) }
                }
            }
        }
    }

    private func key(_ name: String, _ ink: Color) -> some View {
        HStack(spacing: 5) {
            Circle().fill(ink).frame(width: 8, height: 8)
            RunovaText(name, style: RunovaType.caption, color: palette.mutedForeground)
        }
    }

    private func count(_ each: BoardBarRow) -> String {
        guard each.second > 0 else { return "\(each.first)" }
        return "\(each.first) \(names.0.lowercased()), \(each.second) \(names.1.lowercased())"
    }

    private func bar(_ each: BoardBarRow) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                if let color = each.row.color {
                    Circle().fill(BoardPaint.of(color).solid).frame(width: 8, height: 8)
                }
                RunovaText(each.row.name, style: RunovaType.small, maxLines: 1)
                Spacer(minLength: 0)
                RunovaText(count(each), style: RunovaType.caption, color: palette.mutedForeground)
            }
            GeometryReader { geometry in
                let unit = geometry.size.width / most
                HStack(spacing: 2) {
                    if each.first > 0 {
                        RoundedRectangle(cornerRadius: 3).fill(inks.0)
                            .frame(width: max(3, unit * CGFloat(each.first) - (each.second > 0 ? 2 : 0)))
                    }
                    if each.second > 0 {
                        RoundedRectangle(cornerRadius: 3).fill(inks.1)
                            .frame(width: max(3, unit * CGFloat(each.second)))
                    }
                }
            }
            .frame(height: 8)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(each.row.name): \(each.first) \(names.0), \(each.second) \(names.1)")
    }
}
