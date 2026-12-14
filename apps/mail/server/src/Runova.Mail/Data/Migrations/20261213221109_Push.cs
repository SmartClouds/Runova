using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.Mail.Data.Migrations;

/// <inheritdoc />
public partial class _20261213221109_Push : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "PushServers",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false),
                ServerId = table.Column<Guid>(type: "TEXT", nullable: false),
                ConnectedAt = table.Column<long>(type: "INTEGER", nullable: false),
                SentAt = table.Column<long>(type: "INTEGER", nullable: true),
                Problem = table.Column<string>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_PushServers", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "PushSubscriptions",
            columns: table => new
            {
                SessionId = table.Column<Guid>(type: "TEXT", nullable: false),
                SubscriptionId = table.Column<Guid>(type: "TEXT", nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                MessageId = table.Column<Guid>(type: "TEXT", nullable: true),
                WaitingSince = table.Column<long>(type: "INTEGER", nullable: true),
                Turn = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_PushSubscriptions", x => x.SessionId);
                table.ForeignKey(
                    name: "FK_PushSubscriptions_Sessions_SessionId",
                    column: x => x.SessionId,
                    principalTable: "Sessions",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_PushSubscriptions_WaitingSince",
            table: "PushSubscriptions",
            column: "WaitingSince");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "PushServers");

        migrationBuilder.DropTable(
            name: "PushSubscriptions");
    }
}
