using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Runova.Website.Data.Migrations;

/// <inheritdoc />
public partial class _20261212211953_AddBoardAutomation : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "IsTemplate",
            table: "Cards",
            type: "boolean",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<string>(
            name: "ByName",
            table: "CardComments",
            type: "character varying(120)",
            maxLength: 120,
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "Via",
            table: "CardComments",
            type: "character varying(16)",
            maxLength: 16,
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "IsTemplate",
            table: "Boards",
            type: "boolean",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<long>(
            name: "RulesRevision",
            table: "Boards",
            type: "bigint",
            nullable: false,
            defaultValue: 0L);

        migrationBuilder.AddColumn<string>(
            name: "Rule",
            table: "BoardActivities",
            type: "character varying(120)",
            maxLength: 120,
            nullable: true);

        migrationBuilder.CreateTable(
            name: "BoardRules",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                Enabled = table.Column<bool>(type: "boolean", nullable: false),
                Trigger = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                Definition = table.Column<string>(type: "jsonb", nullable: false),
                CreatedBy = table.Column<long>(type: "bigint", nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                NextRunAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                AroundDue = table.Column<int>(type: "integer", nullable: true),
                CheckedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                LastRunAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                RunCount = table.Column<int>(type: "integer", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardRules", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardRules_AspNetUsers_CreatedBy",
                    column: x => x.CreatedBy,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_BoardRules_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardShares",
            columns: table => new
            {
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                TokenHash = table.Column<byte[]>(type: "bytea", maxLength: 32, nullable: false),
                ProtectedToken = table.Column<string>(type: "text", nullable: false),
                CreatedBy = table.Column<long>(type: "bigint", nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardShares", x => x.BoardId);
                table.ForeignKey(
                    name: "FK_BoardShares_AspNetUsers_CreatedBy",
                    column: x => x.CreatedBy,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_BoardShares_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardRuleRuns",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                RuleId = table.Column<long>(type: "bigint", nullable: false),
                CardId = table.Column<long>(type: "bigint", nullable: true),
                CardTitle = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                Cards = table.Column<int>(type: "integer", nullable: false),
                Problem = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                ActorId = table.Column<long>(type: "bigint", nullable: true),
                At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardRuleRuns", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardRuleRuns_AspNetUsers_ActorId",
                    column: x => x.ActorId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_BoardRuleRuns_BoardRules_RuleId",
                    column: x => x.RuleId,
                    principalTable: "BoardRules",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_BoardRuleRuns_ActorId",
            table: "BoardRuleRuns",
            column: "ActorId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardRuleRuns_At",
            table: "BoardRuleRuns",
            column: "At");

        migrationBuilder.CreateIndex(
            name: "IX_BoardRuleRuns_RuleId_Id",
            table: "BoardRuleRuns",
            columns: new[] { "RuleId", "Id" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardRules_BoardId",
            table: "BoardRules",
            column: "BoardId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardRules_CheckedAt",
            table: "BoardRules",
            column: "CheckedAt",
            filter: "\"CheckedAt\" IS NOT NULL");

        migrationBuilder.CreateIndex(
            name: "IX_BoardRules_CreatedBy",
            table: "BoardRules",
            column: "CreatedBy");

        migrationBuilder.CreateIndex(
            name: "IX_BoardRules_NextRunAt",
            table: "BoardRules",
            column: "NextRunAt",
            filter: "\"NextRunAt\" IS NOT NULL");

        migrationBuilder.CreateIndex(
            name: "IX_BoardShares_CreatedBy",
            table: "BoardShares",
            column: "CreatedBy");

        migrationBuilder.CreateIndex(
            name: "IX_BoardShares_TokenHash",
            table: "BoardShares",
            column: "TokenHash",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "BoardRuleRuns");

        migrationBuilder.DropTable(
            name: "BoardShares");

        migrationBuilder.DropTable(
            name: "BoardRules");

        migrationBuilder.DropColumn(
            name: "IsTemplate",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "ByName",
            table: "CardComments");

        migrationBuilder.DropColumn(
            name: "Via",
            table: "CardComments");

        migrationBuilder.DropColumn(
            name: "IsTemplate",
            table: "Boards");

        migrationBuilder.DropColumn(
            name: "RulesRevision",
            table: "Boards");

        migrationBuilder.DropColumn(
            name: "Rule",
            table: "BoardActivities");
    }
}
