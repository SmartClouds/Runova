using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.Mail.Data.Migrations;

/// <inheritdoc />
public partial class _20261213161434_Cloudflare : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "AccountId",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "Before",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "Receiving",
            table: "Domains",
            type: "TEXT",
            maxLength: 30,
            nullable: false,
            defaultValue: "notSetUp");

        migrationBuilder.AddColumn<long>(
            name: "ReceivingCheckedAt",
            table: "Domains",
            type: "INTEGER",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "ReceivingProblem",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "ZoneId",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "CloudflareSetups",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false),
                Tag = table.Column<string>(type: "TEXT", nullable: false),
                Hostname = table.Column<string>(type: "TEXT", nullable: true),
                ZoneId = table.Column<string>(type: "TEXT", nullable: true),
                AccountId = table.Column<string>(type: "TEXT", nullable: true),
                TunnelId = table.Column<string>(type: "TEXT", nullable: true),
                Replaced = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CloudflareSetups", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "CloudflareWorkers",
            columns: table => new
            {
                AccountId = table.Column<string>(type: "TEXT", nullable: false),
                Fingerprint = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CloudflareWorkers", x => x.AccountId);
            });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "CloudflareSetups");

        migrationBuilder.DropTable(
            name: "CloudflareWorkers");

        migrationBuilder.DropColumn(
            name: "AccountId",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "Before",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "Receiving",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "ReceivingCheckedAt",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "ReceivingProblem",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "ZoneId",
            table: "Domains");
    }
}
