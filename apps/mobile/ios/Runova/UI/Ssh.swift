import SwiftUI

/// What the SSH sign-ins screen asks the core for (T031), as on Android.
struct SshIntents {
    var open: () -> Void = {}
    var close: () -> Void = {}
    var block: (String) -> Void = { _ in }
    var unblock: (Int64) -> Void = { _ in }
}

private struct Muted: View {
    let text: String

    @Environment(\.palette) private var palette

    init(_ text: String) { self.text = text }

    var body: some View { RunovaText(text, style: RunovaType.small, color: palette.mutedForeground) }
}

/// A server's recent SSH sign-ins (T033), wrong SSH passwords, the addresses and user names behind
/// them, and the blocked list.
struct SshOverlay: View {
    let ssh: SshGuardScreen
    let error: String?
    let intents: SshIntents

    var body: some View {
        RunovaScreen(title: "SSH sign-ins", subtitle: ssh.serverName, onBack: intents.close) {
            if ssh.loading {
                LoadingRows()
            } else if let problem = ssh.problem {
                ErrorText(message: problem).padding(16)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if let error { ErrorText(message: error) }
                        if let warning = ssh.passwordsWarning { WarningCard(text: warning) }
                        RunovaSectionTitle(text: "Recent sign-ins")
                        if let none = ssh.signInsEmpty { Muted(none) }
                        ForEach(Array(ssh.signIns.enumerated()), id: \.offset) { SignInCard(signIn: $0.element) }
                        ForEach(ssh.notices, id: \.self) { Muted($0) }
                        Tiles(tiles: ssh.tiles)
                        RunovaSectionTitle(text: "Addresses that guessed")
                        if let empty = ssh.empty { Muted(empty) }
                        ForEach(ssh.addresses, id: \.address) { AddressCard(address: $0, intents: intents) }
                        if !ssh.users.isEmpty {
                            RunovaSectionTitle(text: "User names tried")
                            Wrap(spacing: 6) {
                                ForEach(ssh.users, id: \.userName) { user in
                                    RunovaCard(padding: 8) {
                                        HStack(spacing: 6) {
                                            RunovaText(user.userName, style: RunovaType.mono)
                                            Muted(user.countLabel)
                                        }
                                    }
                                }
                            }
                        }
                        RunovaSectionTitle(text: "Blocked from SSH")
                        if let none = ssh.blocksEmpty { Muted(none) }
                        ForEach(ssh.blocks, id: \.id) { BlockCard(block: $0, intents: intents) }
                    }
                    .padding(16)
                }
            }
        }
    }
}

private struct WarningCard: View {
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            HStack(alignment: .top, spacing: 10) {
                RunovaIcon(glyph: RunovaIcons.warning, size: 14, color: palette.warning)
                RunovaText(text, style: RunovaType.small)
                Spacer(minLength: 0)
            }
        }
    }
}

private struct Tiles: View {
    let tiles: [SshTileView]

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                ForEach(Array(tiles.prefix(2).enumerated()), id: \.offset) { Tile(tile: $0.element) }
            }
            ForEach(Array(tiles.dropFirst(2).enumerated()), id: \.offset) { Tile(tile: $0.element) }
        }
    }
}

private struct Tile: View {
    let tile: SshTileView

    var body: some View {
        RunovaCard(padding: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Muted(tile.label)
                RunovaText(tile.value, style: RunovaType.heading)
                Muted(tile.detail)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

/// One sign-in sshd accepted (T033); one from a new place carries a warning badge.
private struct SignInCard: View {
    let signIn: SshSignInView

    var body: some View {
        RunovaCard {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        RunovaText(signIn.user, style: RunovaType.mono, maxLines: 1)
                        RunovaText(
                            [signIn.flag, signIn.address].compactMap { $0 }.joined(separator: " "),
                            style: RunovaType.labelStrong, maxLines: 1)
                    }
                    Muted(signIn.detail)
                }
                Spacer()
                if let mark = signIn.mark {
                    RunovaBadge(text: mark, tone: signIn.newPlace ? .warning : .neutral)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct AddressCard: View {
    let address: SshAddressView
    let intents: SshIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(address.address, style: RunovaType.labelStrong)
                    RunovaText(address.countLabel, style: RunovaType.small)
                    Muted(address.detail)
                }
                Spacer()
                if let blocked = address.blockedLabel {
                    RunovaText(blocked, style: RunovaType.caption, color: palette.success)
                } else if address.canBlock {
                    RunovaChip(text: "Block", icon: RunovaIcons.shield, tone: .danger) { intents.block(address.address) }
                        .accessibilityLabel("Block \(address.address)")
                }
            }
        }
    }
}

private struct BlockCard: View {
    let block: SshBlockView
    let intents: SshIntents

    var body: some View {
        RunovaCard {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(block.address, style: RunovaType.labelStrong)
                    if !block.reason.isEmpty { RunovaText(block.reason, style: RunovaType.small) }
                    Muted(block.detail)
                }
                Spacer()
                if block.canUnblock {
                    RunovaChip(text: "Unblock") { intents.unblock(block.id) }
                        .accessibilityLabel("Unblock \(block.address)")
                }
            }
        }
    }
}

/// The way into a server's SSH sign-ins, on its overview.
struct SshEntry: View {
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            RunovaSectionTitle(text: "Security")
                .padding(.top, 14)
                .padding(.bottom, 4)
            RunovaListRow(
                title: "SSH sign-in attempts", detail: "Wrong passwords and blocks",
                icon: RunovaIcons.key, onTap: onOpen)
        }
    }
}
