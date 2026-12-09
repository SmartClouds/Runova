using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class ServerChanges : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "ServerBaselines",
            columns: table => new
            {
                Source = table.Column<string>(type: "TEXT", maxLength: 40, nullable: false),
                Items = table.Column<byte[]>(type: "BLOB", nullable: false),
                Stamps = table.Column<byte[]>(type: "BLOB", nullable: false),
                Problems = table.Column<string>(type: "TEXT", maxLength: 20000, nullable: false),
                TakenAt = table.Column<long>(type: "INTEGER", nullable: false),
                UpdatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                CheckedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ServerBaselines", x => x.Source);
            });

        migrationBuilder.CreateTable(
            name: "ServerChanges",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Source = table.Column<string>(type: "TEXT", maxLength: 40, nullable: false),
                Kind = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Action = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                ItemKey = table.Column<string>(type: "TEXT", maxLength: 8192, nullable: false),
                Severity = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Status = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Summary = table.Column<string>(type: "TEXT", maxLength: 2000, nullable: false),
                File = table.Column<string>(type: "TEXT", maxLength: 4096, nullable: true),
                Detail = table.Column<byte[]>(type: "BLOB", nullable: false),
                DetectedAt = table.Column<long>(type: "INTEGER", nullable: false),
                LastSeenAt = table.Column<long>(type: "INTEGER", nullable: false),
                ResolvedAt = table.Column<long>(type: "INTEGER", nullable: true),
                ResolvedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
                Note = table.Column<string>(type: "TEXT", maxLength: 500, nullable: true),
                Alerted = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ServerChanges", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_ServerChanges_Source_Status",
            table: "ServerChanges",
            columns: new[] { "Source", "Status" });

        migrationBuilder.CreateIndex(
            name: "IX_ServerChanges_Status",
            table: "ServerChanges",
            column: "Status");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "ServerBaselines");

        migrationBuilder.DropTable(
            name: "ServerChanges");
    }
}
