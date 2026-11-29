using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class AttackRequests : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "Agents",
            table: "AttackEvents",
            type: "TEXT",
            maxLength: 4000,
            nullable: false,
            defaultValue: "");

        migrationBuilder.AddColumn<string>(
            name: "Requests",
            table: "AttackEvents",
            type: "TEXT",
            maxLength: 32000,
            nullable: false,
            defaultValue: "");

        migrationBuilder.AddColumn<string>(
            name: "Statuses",
            table: "AttackEvents",
            type: "TEXT",
            maxLength: 1000,
            nullable: false,
            defaultValue: "");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "Agents",
            table: "AttackEvents");

        migrationBuilder.DropColumn(
            name: "Requests",
            table: "AttackEvents");

        migrationBuilder.DropColumn(
            name: "Statuses",
            table: "AttackEvents");
    }
}
