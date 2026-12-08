using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class AutoBlockLadder : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "AutoBlockLookbackDays",
            table: "TrafficSettings",
            type: "INTEGER",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<string>(
            name: "AutoBlockSteps",
            table: "TrafficSettings",
            type: "TEXT",
            maxLength: 200,
            nullable: false,
            defaultValue: "");

        // T034: a saved block length becomes the first step, followed by the default steps longer
        // than it, so repeat attackers escalate from then on. A block for good stays for good.
        // Constant SQL: it holds no value from outside.
        migrationBuilder.Sql(
            """
            UPDATE "TrafficSettings" SET
                "AutoBlockLookbackDays" = 30,
                "AutoBlockSteps" = CASE
                    WHEN "AutoBlockMinutes" <= 0 THEN '[0]'
                    WHEN "AutoBlockMinutes" < 1440 THEN '[' || "AutoBlockMinutes" || ',1440,10080]'
                    WHEN "AutoBlockMinutes" < 10080 THEN '[' || "AutoBlockMinutes" || ',10080]'
                    ELSE '[' || "AutoBlockMinutes" || ']'
                END;
            """);

        migrationBuilder.CreateTable(
            name: "BlockHistory",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Network = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Source = table.Column<string>(type: "TEXT", maxLength: 8, nullable: false),
                Kind = table.Column<string>(type: "TEXT", maxLength: 16, nullable: true),
                Reason = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                Offence = table.Column<int>(type: "INTEGER", nullable: false),
                StartedAt = table.Column<long>(type: "INTEGER", nullable: false),
                EndedAt = table.Column<long>(type: "INTEGER", nullable: true),
                ForgivenAt = table.Column<long>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BlockHistory", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_BlockHistory_Network_Source_StartedAt",
            table: "BlockHistory",
            columns: new[] { "Network", "Source", "StartedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_BlockHistory_StartedAt",
            table: "BlockHistory",
            column: "StartedAt");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "BlockHistory");

        migrationBuilder.DropColumn(
            name: "AutoBlockLookbackDays",
            table: "TrafficSettings");

        migrationBuilder.DropColumn(
            name: "AutoBlockSteps",
            table: "TrafficSettings");
    }
}
