using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.Mail.Data.Migrations;

/// <inheritdoc />
public partial class _20261213193224_Operations : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "BackupLeftovers",
            columns: table => new
            {
                Name = table.Column<string>(type: "TEXT", nullable: false),
                Since = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BackupLeftovers", x => x.Name);
            });

        migrationBuilder.CreateTable(
            name: "BackupSetups",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false),
                ServerId = table.Column<Guid>(type: "TEXT", nullable: false),
                Endpoint = table.Column<string>(type: "TEXT", nullable: true),
                Region = table.Column<string>(type: "TEXT", nullable: false),
                Bucket = table.Column<string>(type: "TEXT", nullable: false),
                Folder = table.Column<string>(type: "TEXT", nullable: false),
                AccessKey = table.Column<string>(type: "TEXT", nullable: false),
                KeyShownAt = table.Column<long>(type: "INTEGER", nullable: true),
                LastTriedAt = table.Column<long>(type: "INTEGER", nullable: true),
                LastRunAt = table.Column<long>(type: "INTEGER", nullable: true),
                LastCompleteAt = table.Column<long>(type: "INTEGER", nullable: true),
                LastProblem = table.Column<string>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BackupSetups", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "DomainManagers",
            columns: table => new
            {
                UserId = table.Column<Guid>(type: "TEXT", nullable: false),
                DomainId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_DomainManagers", x => new { x.UserId, x.DomainId });
                table.ForeignKey(
                    name: "FK_DomainManagers_Domains_DomainId",
                    column: x => x.DomainId,
                    principalTable: "Domains",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_DomainManagers_Users_UserId",
                    column: x => x.UserId,
                    principalTable: "Users",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "MailLog",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                At = table.Column<long>(type: "INTEGER", nullable: false),
                Direction = table.Column<string>(type: "TEXT", maxLength: 10, nullable: false),
                From = table.Column<string>(type: "TEXT", nullable: false),
                FromDomain = table.Column<string>(type: "TEXT", nullable: false),
                To = table.Column<string>(type: "TEXT", nullable: false),
                ToDomain = table.Column<string>(type: "TEXT", nullable: false),
                Size = table.Column<long>(type: "INTEGER", nullable: false),
                Result = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Detail = table.Column<string>(type: "TEXT", nullable: true),
                SendId = table.Column<Guid>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MailLog", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_DomainManagers_DomainId",
            table: "DomainManagers",
            column: "DomainId");

        migrationBuilder.CreateIndex(
            name: "IX_MailLog_At",
            table: "MailLog",
            column: "At");

        migrationBuilder.CreateIndex(
            name: "IX_MailLog_SendId",
            table: "MailLog",
            column: "SendId");

        migrationBuilder.CreateIndex(
            name: "IX_MailLog_To",
            table: "MailLog",
            column: "To");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "BackupLeftovers");

        migrationBuilder.DropTable(
            name: "BackupSetups");

        migrationBuilder.DropTable(
            name: "DomainManagers");

        migrationBuilder.DropTable(
            name: "MailLog");
    }
}
