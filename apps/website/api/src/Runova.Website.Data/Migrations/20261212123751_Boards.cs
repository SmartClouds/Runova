using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Runova.Website.Data.Migrations;

/// <inheritdoc />
public partial class _20261212123751_Boards : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Boards",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                TeamId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                Description = table.Column<string>(type: "character varying(5000)", maxLength: 5000, nullable: true),
                Background = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                Visibility = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                Revision = table.Column<long>(type: "bigint", nullable: false),
                LastCardNumber = table.Column<int>(type: "integer", nullable: false),
                CreatedBy = table.Column<long>(type: "bigint", nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                ClosedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Boards", x => x.Id);
                table.ForeignKey(
                    name: "FK_Boards_AspNetUsers_CreatedBy",
                    column: x => x.CreatedBy,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_Boards_Teams_TeamId",
                    column: x => x.TeamId,
                    principalTable: "Teams",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardActivities",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                CardId = table.Column<long>(type: "bigint", nullable: true),
                ActorId = table.Column<long>(type: "bigint", nullable: true),
                Action = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                Details = table.Column<string>(type: "jsonb", nullable: true),
                At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardActivities", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardActivities_AspNetUsers_ActorId",
                    column: x => x.ActorId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_BoardActivities_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardLabels",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                Color = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                Position = table.Column<double>(type: "double precision", nullable: false),
                Revision = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardLabels", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardLabels_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardLists",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                Color = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                Position = table.Column<double>(type: "double precision", nullable: false),
                WipLimit = table.Column<int>(type: "integer", nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                ArchivedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                Revision = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardLists", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardLists_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardMembers",
            columns: table => new
            {
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false),
                Role = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                AddedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardMembers", x => new { x.BoardId, x.UserId });
                table.ForeignKey(
                    name: "FK_BoardMembers_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_BoardMembers_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardTombstones",
            columns: table => new
            {
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                Kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                ItemId = table.Column<long>(type: "bigint", nullable: false),
                Revision = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardTombstones", x => new { x.BoardId, x.Kind, x.ItemId });
                table.ForeignKey(
                    name: "FK_BoardTombstones_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardUserStates",
            columns: table => new
            {
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false),
                StarredAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                LastOpenedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                Watching = table.Column<bool>(type: "boolean", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardUserStates", x => new { x.BoardId, x.UserId });
                table.ForeignKey(
                    name: "FK_BoardUserStates_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_BoardUserStates_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Cards",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                ListId = table.Column<long>(type: "bigint", nullable: false),
                Number = table.Column<int>(type: "integer", nullable: false),
                Title = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                Description = table.Column<string>(type: "character varying(50000)", maxLength: 50000, nullable: true),
                CoverColor = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                StartAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                DueAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                CompletedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                Position = table.Column<double>(type: "double precision", nullable: false),
                CreatedBy = table.Column<long>(type: "bigint", nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                ArchivedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                Revision = table.Column<long>(type: "bigint", nullable: false),
                ContentRevision = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Cards", x => x.Id);
                table.ForeignKey(
                    name: "FK_Cards_AspNetUsers_CreatedBy",
                    column: x => x.CreatedBy,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_Cards_BoardLists_ListId",
                    column: x => x.ListId,
                    principalTable: "BoardLists",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_Cards_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardLabels",
            columns: table => new
            {
                CardId = table.Column<long>(type: "bigint", nullable: false),
                LabelId = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardLabels", x => new { x.CardId, x.LabelId });
                table.ForeignKey(
                    name: "FK_CardLabels_BoardLabels_LabelId",
                    column: x => x.LabelId,
                    principalTable: "BoardLabels",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CardLabels_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardMembers",
            columns: table => new
            {
                CardId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false),
                AssignedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardMembers", x => new { x.CardId, x.UserId });
                table.ForeignKey(
                    name: "FK_CardMembers_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CardMembers_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_BoardActivities_ActorId",
            table: "BoardActivities",
            column: "ActorId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardActivities_BoardId_Id",
            table: "BoardActivities",
            columns: new[] { "BoardId", "Id" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardActivities_CardId_Id",
            table: "BoardActivities",
            columns: new[] { "CardId", "Id" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardLabels_BoardId_Revision",
            table: "BoardLabels",
            columns: new[] { "BoardId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardLists_BoardId_Revision",
            table: "BoardLists",
            columns: new[] { "BoardId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardMembers_UserId",
            table: "BoardMembers",
            column: "UserId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardTombstones_BoardId_Revision",
            table: "BoardTombstones",
            columns: new[] { "BoardId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardUserStates_UserId",
            table: "BoardUserStates",
            column: "UserId");

        migrationBuilder.CreateIndex(
            name: "IX_Boards_CreatedBy",
            table: "Boards",
            column: "CreatedBy");

        migrationBuilder.CreateIndex(
            name: "IX_Boards_TeamId",
            table: "Boards",
            column: "TeamId");

        migrationBuilder.CreateIndex(
            name: "IX_CardLabels_LabelId",
            table: "CardLabels",
            column: "LabelId");

        migrationBuilder.CreateIndex(
            name: "IX_CardMembers_UserId",
            table: "CardMembers",
            column: "UserId");

        migrationBuilder.CreateIndex(
            name: "IX_Cards_BoardId_Number",
            table: "Cards",
            columns: new[] { "BoardId", "Number" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Cards_BoardId_Revision",
            table: "Cards",
            columns: new[] { "BoardId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Cards_CreatedBy",
            table: "Cards",
            column: "CreatedBy");

        migrationBuilder.CreateIndex(
            name: "IX_Cards_DueAt",
            table: "Cards",
            column: "DueAt",
            filter: "\"DueAt\" IS NOT NULL AND \"ArchivedAt\" IS NULL AND \"CompletedAt\" IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_Cards_ListId",
            table: "Cards",
            column: "ListId");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "BoardActivities");

        migrationBuilder.DropTable(
            name: "BoardMembers");

        migrationBuilder.DropTable(
            name: "BoardTombstones");

        migrationBuilder.DropTable(
            name: "BoardUserStates");

        migrationBuilder.DropTable(
            name: "CardLabels");

        migrationBuilder.DropTable(
            name: "CardMembers");

        migrationBuilder.DropTable(
            name: "BoardLabels");

        migrationBuilder.DropTable(
            name: "Cards");

        migrationBuilder.DropTable(
            name: "BoardLists");

        migrationBuilder.DropTable(
            name: "Boards");
    }
}
