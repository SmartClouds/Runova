using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class ChecklistIgnores : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "ChecklistIgnores",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                ItemId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Subject = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                Reason = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                CreatedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ChecklistIgnores", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_ChecklistIgnores_ItemId_Subject",
            table: "ChecklistIgnores",
            columns: new[] { "ItemId", "Subject" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "ChecklistIgnores");
    }
}
