using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Runova.Website.Data.Migrations;

/// <inheritdoc />
public partial class _20261213214942_MailServers : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "MailServers",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                UserId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                PublicId = table.Column<Guid>(type: "uuid", nullable: false),
                KeyHash = table.Column<byte[]>(type: "bytea", maxLength: 32, nullable: true),
                KeyExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                SecretHash = table.Column<byte[]>(type: "bytea", maxLength: 32, nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                RegisteredAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                LastEventAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MailServers", x => x.Id);
                table.ForeignKey(
                    name: "FK_MailServers_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "MailSubscriptions",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                MailServerId = table.Column<long>(type: "bigint", nullable: false),
                SessionId = table.Column<long>(type: "bigint", nullable: false),
                PublicId = table.Column<Guid>(type: "uuid", nullable: false),
                AccountTag = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                PushedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MailSubscriptions", x => x.Id);
                table.ForeignKey(
                    name: "FK_MailSubscriptions_AccountSessions_SessionId",
                    column: x => x.SessionId,
                    principalTable: "AccountSessions",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_MailSubscriptions_MailServers_MailServerId",
                    column: x => x.MailServerId,
                    principalTable: "MailServers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "MailPushes",
            columns: table => new
            {
                SubscriptionId = table.Column<long>(type: "bigint", nullable: false),
                MessageId = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                Events = table.Column<long>(type: "bigint", nullable: false),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                DueAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                Tries = table.Column<int>(type: "integer", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MailPushes", x => x.SubscriptionId);
                table.ForeignKey(
                    name: "FK_MailPushes_MailSubscriptions_SubscriptionId",
                    column: x => x.SubscriptionId,
                    principalTable: "MailSubscriptions",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_MailPushes_DueAt",
            table: "MailPushes",
            column: "DueAt");

        migrationBuilder.CreateIndex(
            name: "IX_MailServers_KeyHash",
            table: "MailServers",
            column: "KeyHash",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_MailServers_PublicId",
            table: "MailServers",
            column: "PublicId",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_MailServers_UserId",
            table: "MailServers",
            column: "UserId");

        migrationBuilder.CreateIndex(
            name: "IX_MailSubscriptions_MailServerId",
            table: "MailSubscriptions",
            column: "MailServerId");

        migrationBuilder.CreateIndex(
            name: "IX_MailSubscriptions_PublicId",
            table: "MailSubscriptions",
            column: "PublicId",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_MailSubscriptions_SessionId_MailServerId_AccountTag",
            table: "MailSubscriptions",
            columns: new[] { "SessionId", "MailServerId", "AccountTag" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "MailPushes");

        migrationBuilder.DropTable(
            name: "MailSubscriptions");

        migrationBuilder.DropTable(
            name: "MailServers");
    }
}
