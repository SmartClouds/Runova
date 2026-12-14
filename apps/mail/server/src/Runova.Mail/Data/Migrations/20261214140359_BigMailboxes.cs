using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.Mail.Data.Migrations;

/// <inheritdoc />
public partial class _20261214140359_BigMailboxes : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_Messages_MailboxId_FolderId_ReceivedAt",
            table: "Messages");

        migrationBuilder.DropIndex(
            name: "IX_Messages_MailboxId_ThreadId_ReceivedAt",
            table: "Messages");

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_FolderId_ThreadId_IsRead",
            table: "Messages",
            columns: new[] { "MailboxId", "FolderId", "ThreadId", "IsRead" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_Seq",
            table: "Messages",
            columns: new[] { "MailboxId", "Seq" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_ThreadId_FolderId",
            table: "Messages",
            columns: new[] { "MailboxId", "ThreadId", "FolderId" });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_Messages_MailboxId_FolderId_ThreadId_IsRead",
            table: "Messages");

        migrationBuilder.DropIndex(
            name: "IX_Messages_MailboxId_Seq",
            table: "Messages");

        migrationBuilder.DropIndex(
            name: "IX_Messages_MailboxId_ThreadId_FolderId",
            table: "Messages");

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_FolderId_ReceivedAt",
            table: "Messages",
            columns: new[] { "MailboxId", "FolderId", "ReceivedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_ThreadId_ReceivedAt",
            table: "Messages",
            columns: new[] { "MailboxId", "ThreadId", "ReceivedAt" });
    }
}
