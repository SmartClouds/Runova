using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class Blocklists : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "BlocklistFeeds",
            columns: table => new
            {
                Id = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                SourceId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                ETag = table.Column<string>(type: "TEXT", maxLength: 512, nullable: true),
                LastModified = table.Column<string>(type: "TEXT", maxLength: 64, nullable: true),
                Entries = table.Column<string>(type: "TEXT", nullable: false),
                Count = table.Column<int>(type: "INTEGER", nullable: false),
                UpdatedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BlocklistFeeds", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "BlocklistSources",
            columns: table => new
            {
                Id = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Enabled = table.Column<bool>(type: "INTEGER", nullable: false),
                ProtectedKey = table.Column<string>(type: "TEXT", maxLength: 4096, nullable: true),
                EnabledBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
                EnabledAt = table.Column<long>(type: "INTEGER", nullable: true),
                CheckedAt = table.Column<long>(type: "INTEGER", nullable: true),
                UpdatedAt = table.Column<long>(type: "INTEGER", nullable: true),
                Error = table.Column<string>(type: "TEXT", maxLength: 500, nullable: true),
                FailingSince = table.Column<long>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BlocklistSources", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_BlocklistFeeds_SourceId",
            table: "BlocklistFeeds",
            column: "SourceId");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "BlocklistFeeds");

        migrationBuilder.DropTable(
            name: "BlocklistSources");
    }
}
