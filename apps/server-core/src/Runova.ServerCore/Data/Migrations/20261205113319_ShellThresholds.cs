using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class ShellThresholds : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "ShellAttempts",
            table: "TrafficSettings",
            type: "INTEGER",
            nullable: false,
            defaultValue: 5);

        migrationBuilder.AddColumn<int>(
            name: "ShellWindowMinutes",
            table: "TrafficSettings",
            type: "INTEGER",
            nullable: false,
            defaultValue: 10);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "ShellAttempts",
            table: "TrafficSettings");

        migrationBuilder.DropColumn(
            name: "ShellWindowMinutes",
            table: "TrafficSettings");
    }
}
