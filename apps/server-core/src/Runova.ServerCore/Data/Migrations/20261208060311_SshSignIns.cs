using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class SshSignIns : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "SshKnownPlaces",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                User = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Kind = table.Column<int>(type: "INTEGER", nullable: false),
                Value = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                FirstAtUnixMs = table.Column<long>(type: "INTEGER", nullable: false),
                LastAtUnixMs = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshKnownPlaces", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "SshSignInHistory",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                User = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Method = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Key = table.Column<string>(type: "TEXT", maxLength: 160, nullable: true),
                Address = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Port = table.Column<int>(type: "INTEGER", nullable: false),
                Country = table.Column<string>(type: "TEXT", maxLength: 2, nullable: true),
                Network = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                AtUnixMs = table.Column<long>(type: "INTEGER", nullable: false),
                Place = table.Column<int>(type: "INTEGER", nullable: false),
                FromApp = table.Column<bool>(type: "INTEGER", nullable: false),
                Trusted = table.Column<bool>(type: "INTEGER", nullable: false),
                Notice = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshSignInHistory", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "SshSignInSettings",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Notify = table.Column<int>(type: "INTEGER", nullable: false),
                Trusted = table.Column<string>(type: "TEXT", maxLength: 8000, nullable: false),
                KeepDays = table.Column<int>(type: "INTEGER", nullable: false),
                StartedAtUnixMs = table.Column<long>(type: "INTEGER", nullable: false),
                ChangedAt = table.Column<long>(type: "INTEGER", nullable: false),
                ChangedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SshSignInSettings", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_SshKnownPlaces_LastAtUnixMs",
            table: "SshKnownPlaces",
            column: "LastAtUnixMs");

        migrationBuilder.CreateIndex(
            name: "IX_SshKnownPlaces_User_Kind_Value",
            table: "SshKnownPlaces",
            columns: new[] { "User", "Kind", "Value" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_SshSignInHistory_Address",
            table: "SshSignInHistory",
            column: "Address");

        migrationBuilder.CreateIndex(
            name: "IX_SshSignInHistory_AtUnixMs",
            table: "SshSignInHistory",
            column: "AtUnixMs");

        migrationBuilder.CreateIndex(
            name: "IX_SshSignInHistory_Notice",
            table: "SshSignInHistory",
            column: "Notice");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "SshKnownPlaces");

        migrationBuilder.DropTable(
            name: "SshSignInHistory");

        migrationBuilder.DropTable(
            name: "SshSignInSettings");
    }
}
