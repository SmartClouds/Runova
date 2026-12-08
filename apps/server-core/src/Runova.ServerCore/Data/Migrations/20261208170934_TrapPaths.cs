using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class TrapPaths : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "TrafficPathDays",
            columns: table => new
            {
                SiteId = table.Column<string>(type: "TEXT", maxLength: 63, nullable: false),
                Day = table.Column<int>(type: "INTEGER", nullable: false),
                Path = table.Column<string>(type: "TEXT", maxLength: 300, nullable: false),
                Requests = table.Column<long>(type: "INTEGER", nullable: false),
                Visitors = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TrafficPathDays", x => new { x.SiteId, x.Day, x.Path });
            });

        migrationBuilder.CreateTable(
            name: "TrapPaths",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                SiteId = table.Column<string>(type: "TEXT", maxLength: 63, nullable: false),
                Path = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                Prefix = table.Column<bool>(type: "INTEGER", nullable: false),
                CreatedBy = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TrapPaths", x => x.Id);
                table.ForeignKey(
                    name: "FK_TrapPaths_Sites_SiteId",
                    column: x => x.SiteId,
                    principalTable: "Sites",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_TrafficPathDays_Day",
            table: "TrafficPathDays",
            column: "Day");

        migrationBuilder.CreateIndex(
            name: "IX_TrapPaths_SiteId_Path_Prefix",
            table: "TrapPaths",
            columns: new[] { "SiteId", "Path", "Prefix" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "TrafficPathDays");

        migrationBuilder.DropTable(
            name: "TrapPaths");
    }
}
