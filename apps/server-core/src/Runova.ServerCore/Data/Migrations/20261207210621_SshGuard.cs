using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class SshGuard : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "SshAttemptHours",
            columns: table => new
            {
                HourUnixMs = table.Column<long>(type: "INTEGER", nullable: false),
                Address = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Country = table.Column<string>(type: "TEXT", maxLength: 2, nullable: true),
                Count = table.Column<int>(type: "INTEGER", nullable: false),
                LastAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshAttemptHours", x => new { x.HourUnixMs, x.Address });
            });

        migrationBuilder.CreateTable(
            name: "SshBlocks",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Network = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Ports = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                Reason = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                Automatic = table.Column<bool>(type: "INTEGER", nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
                ExpiresAt = table.Column<long>(type: "INTEGER", nullable: false),
                Country = table.Column<string>(type: "TEXT", maxLength: 2, nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshBlocks", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "SshGuardSettings",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Enabled = table.Column<bool>(type: "INTEGER", nullable: false),
                Attempts = table.Column<int>(type: "INTEGER", nullable: false),
                WindowMinutes = table.Column<int>(type: "INTEGER", nullable: false),
                AutoBlock = table.Column<bool>(type: "INTEGER", nullable: false),
                BlockMinutes = table.Column<int>(type: "INTEGER", nullable: false),
                ChangedAt = table.Column<long>(type: "INTEGER", nullable: false),
                ChangedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshGuardSettings", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "SshLogStates",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Position = table.Column<string>(type: "TEXT", maxLength: 4096, nullable: false),
                UpdatedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshLogStates", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "SshSignIns",
            columns: table => new
            {
                Address = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                LastAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshSignIns", x => x.Address);
            });

        migrationBuilder.CreateTable(
            name: "SshUserHours",
            columns: table => new
            {
                HourUnixMs = table.Column<long>(type: "INTEGER", nullable: false),
                UserName = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Count = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshUserHours", x => new { x.HourUnixMs, x.UserName });
            });

        migrationBuilder.CreateIndex(
            name: "IX_SshBlocks_ExpiresAt",
            table: "SshBlocks",
            column: "ExpiresAt");

        migrationBuilder.CreateIndex(
            name: "IX_SshBlocks_Network",
            table: "SshBlocks",
            column: "Network",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_SshSignIns_LastAt",
            table: "SshSignIns",
            column: "LastAt");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "SshAttemptHours");

        migrationBuilder.DropTable(
            name: "SshBlocks");

        migrationBuilder.DropTable(
            name: "SshGuardSettings");

        migrationBuilder.DropTable(
            name: "SshLogStates");

        migrationBuilder.DropTable(
            name: "SshSignIns");

        migrationBuilder.DropTable(
            name: "SshUserHours");
    }
}
