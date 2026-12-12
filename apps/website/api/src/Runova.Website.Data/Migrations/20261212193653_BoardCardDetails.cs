using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Runova.Website.Data.Migrations;

/// <inheritdoc />
public partial class _20261212193653_BoardCardDetails : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "CoverFileId",
            table: "Cards",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "Location",
            table: "Cards",
            type: "character varying(300)",
            maxLength: 300,
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "RemindAt",
            table: "Cards",
            type: "timestamp with time zone",
            nullable: true);

        migrationBuilder.AddColumn<int>(
            name: "RemindMinutes",
            table: "Cards",
            type: "integer",
            nullable: true);

        migrationBuilder.AddColumn<int>(
            name: "RepeatDay",
            table: "Cards",
            type: "integer",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<int>(
            name: "RepeatEvery",
            table: "Cards",
            type: "integer",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<long>(
            name: "RepeatListId",
            table: "Cards",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddColumn<int>(
            name: "RepeatOffset",
            table: "Cards",
            type: "integer",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<string>(
            name: "RepeatUnit",
            table: "Cards",
            type: "character varying(16)",
            maxLength: 16,
            nullable: true);

        migrationBuilder.AddColumn<long>(
            name: "BackgroundFileId",
            table: "Boards",
            type: "bigint",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "BoardAttachments",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                CardId = table.Column<long>(type: "bigint", nullable: true),
                Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                Url = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                Path = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                Size = table.Column<long>(type: "bigint", nullable: false),
                PreviewPath = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                PreviewWidth = table.Column<int>(type: "integer", nullable: true),
                PreviewHeight = table.Column<int>(type: "integer", nullable: true),
                CreatedBy = table.Column<long>(type: "bigint", nullable: true),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardAttachments", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardAttachments_AspNetUsers_CreatedBy",
                    column: x => x.CreatedBy,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_BoardAttachments_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_BoardAttachments_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardEmailPreferences",
            columns: table => new
            {
                UserId = table.Column<long>(type: "bigint", nullable: false),
                Frequency = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardEmailPreferences", x => x.UserId);
                table.ForeignKey(
                    name: "FK_BoardEmailPreferences_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardFields",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                BoardId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                Type = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                OnCard = table.Column<bool>(type: "boolean", nullable: false),
                Position = table.Column<double>(type: "double precision", nullable: false),
                Revision = table.Column<long>(type: "bigint", nullable: false),
                Options = table.Column<string>(type: "jsonb", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardFields", x => x.Id);
                table.ForeignKey(
                    name: "FK_BoardFields_Boards_BoardId",
                    column: x => x.BoardId,
                    principalTable: "Boards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "BoardNoticeEmails",
            columns: table => new
            {
                NotificationId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false),
                CardId = table.Column<long>(type: "bigint", nullable: false),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BoardNoticeEmails", x => x.NotificationId);
                table.ForeignKey(
                    name: "FK_BoardNoticeEmails_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_BoardNoticeEmails_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_BoardNoticeEmails_UserNotifications_NotificationId",
                    column: x => x.NotificationId,
                    principalTable: "UserNotifications",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardComments",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                CardId = table.Column<long>(type: "bigint", nullable: false),
                AuthorId = table.Column<long>(type: "bigint", nullable: true),
                Text = table.Column<string>(type: "character varying(10000)", maxLength: 10000, nullable: false),
                CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                EditedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardComments", x => x.Id);
                table.ForeignKey(
                    name: "FK_CardComments_AspNetUsers_AuthorId",
                    column: x => x.AuthorId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_CardComments_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardRelations",
            columns: table => new
            {
                CardId = table.Column<long>(type: "bigint", nullable: false),
                OtherId = table.Column<long>(type: "bigint", nullable: false),
                Kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardRelations", x => new { x.CardId, x.OtherId });
                table.ForeignKey(
                    name: "FK_CardRelations_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CardRelations_Cards_OtherId",
                    column: x => x.OtherId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardVotes",
            columns: table => new
            {
                CardId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardVotes", x => new { x.CardId, x.UserId });
                table.ForeignKey(
                    name: "FK_CardVotes_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CardVotes_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardWatchers",
            columns: table => new
            {
                CardId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardWatchers", x => new { x.CardId, x.UserId });
                table.ForeignKey(
                    name: "FK_CardWatchers_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CardWatchers_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Checklists",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                CardId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                Position = table.Column<double>(type: "double precision", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Checklists", x => x.Id);
                table.ForeignKey(
                    name: "FK_Checklists_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CardFieldValues",
            columns: table => new
            {
                CardId = table.Column<long>(type: "bigint", nullable: false),
                FieldId = table.Column<long>(type: "bigint", nullable: false),
                Value = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CardFieldValues", x => new { x.CardId, x.FieldId });
                table.ForeignKey(
                    name: "FK_CardFieldValues_BoardFields_FieldId",
                    column: x => x.FieldId,
                    principalTable: "BoardFields",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CardFieldValues_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CommentReactions",
            columns: table => new
            {
                CommentId = table.Column<long>(type: "bigint", nullable: false),
                UserId = table.Column<long>(type: "bigint", nullable: false),
                Name = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CommentReactions", x => new { x.CommentId, x.UserId, x.Name });
                table.ForeignKey(
                    name: "FK_CommentReactions_AspNetUsers_UserId",
                    column: x => x.UserId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CommentReactions_CardComments_CommentId",
                    column: x => x.CommentId,
                    principalTable: "CardComments",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ChecklistItems",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                ChecklistId = table.Column<long>(type: "bigint", nullable: false),
                CardId = table.Column<long>(type: "bigint", nullable: false),
                Text = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                Position = table.Column<double>(type: "double precision", nullable: false),
                DoneAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                AssigneeId = table.Column<long>(type: "bigint", nullable: true),
                DueAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ChecklistItems", x => x.Id);
                table.ForeignKey(
                    name: "FK_ChecklistItems_AspNetUsers_AssigneeId",
                    column: x => x.AssigneeId,
                    principalTable: "AspNetUsers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_ChecklistItems_Cards_CardId",
                    column: x => x.CardId,
                    principalTable: "Cards",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_ChecklistItems_Checklists_ChecklistId",
                    column: x => x.ChecklistId,
                    principalTable: "Checklists",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Cards_CoverFileId",
            table: "Cards",
            column: "CoverFileId");

        migrationBuilder.CreateIndex(
            name: "IX_Cards_RemindAt",
            table: "Cards",
            column: "RemindAt",
            filter: "\"RemindAt\" IS NOT NULL");

        migrationBuilder.CreateIndex(
            name: "IX_Cards_RepeatListId",
            table: "Cards",
            column: "RepeatListId");

        migrationBuilder.CreateIndex(
            name: "IX_Boards_BackgroundFileId",
            table: "Boards",
            column: "BackgroundFileId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardAttachments_BoardId",
            table: "BoardAttachments",
            column: "BoardId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardAttachments_CardId",
            table: "BoardAttachments",
            column: "CardId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardAttachments_CreatedBy",
            table: "BoardAttachments",
            column: "CreatedBy");

        migrationBuilder.CreateIndex(
            name: "IX_BoardAttachments_Path",
            table: "BoardAttachments",
            column: "Path");

        migrationBuilder.CreateIndex(
            name: "IX_BoardFields_BoardId_Revision",
            table: "BoardFields",
            columns: new[] { "BoardId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_BoardNoticeEmails_CardId",
            table: "BoardNoticeEmails",
            column: "CardId");

        migrationBuilder.CreateIndex(
            name: "IX_BoardNoticeEmails_UserId_CreatedAt",
            table: "BoardNoticeEmails",
            columns: new[] { "UserId", "CreatedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_CardComments_AuthorId",
            table: "CardComments",
            column: "AuthorId");

        migrationBuilder.CreateIndex(
            name: "IX_CardComments_CardId_Id",
            table: "CardComments",
            columns: new[] { "CardId", "Id" });

        migrationBuilder.CreateIndex(
            name: "IX_CardFieldValues_FieldId",
            table: "CardFieldValues",
            column: "FieldId");

        migrationBuilder.CreateIndex(
            name: "IX_CardRelations_OtherId",
            table: "CardRelations",
            column: "OtherId");

        migrationBuilder.CreateIndex(
            name: "IX_CardVotes_UserId",
            table: "CardVotes",
            column: "UserId");

        migrationBuilder.CreateIndex(
            name: "IX_CardWatchers_UserId",
            table: "CardWatchers",
            column: "UserId");

        migrationBuilder.CreateIndex(
            name: "IX_ChecklistItems_AssigneeId",
            table: "ChecklistItems",
            column: "AssigneeId");

        migrationBuilder.CreateIndex(
            name: "IX_ChecklistItems_CardId",
            table: "ChecklistItems",
            column: "CardId");

        migrationBuilder.CreateIndex(
            name: "IX_ChecklistItems_ChecklistId",
            table: "ChecklistItems",
            column: "ChecklistId");

        migrationBuilder.CreateIndex(
            name: "IX_Checklists_CardId",
            table: "Checklists",
            column: "CardId");

        migrationBuilder.CreateIndex(
            name: "IX_CommentReactions_UserId",
            table: "CommentReactions",
            column: "UserId");

        migrationBuilder.AddForeignKey(
            name: "FK_Boards_BoardAttachments_BackgroundFileId",
            table: "Boards",
            column: "BackgroundFileId",
            principalTable: "BoardAttachments",
            principalColumn: "Id",
            onDelete: ReferentialAction.SetNull);

        migrationBuilder.AddForeignKey(
            name: "FK_Cards_BoardAttachments_CoverFileId",
            table: "Cards",
            column: "CoverFileId",
            principalTable: "BoardAttachments",
            principalColumn: "Id",
            onDelete: ReferentialAction.SetNull);

        migrationBuilder.AddForeignKey(
            name: "FK_Cards_BoardLists_RepeatListId",
            table: "Cards",
            column: "RepeatListId",
            principalTable: "BoardLists",
            principalColumn: "Id",
            onDelete: ReferentialAction.SetNull);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropForeignKey(
            name: "FK_Boards_BoardAttachments_BackgroundFileId",
            table: "Boards");

        migrationBuilder.DropForeignKey(
            name: "FK_Cards_BoardAttachments_CoverFileId",
            table: "Cards");

        migrationBuilder.DropForeignKey(
            name: "FK_Cards_BoardLists_RepeatListId",
            table: "Cards");

        migrationBuilder.DropTable(
            name: "BoardAttachments");

        migrationBuilder.DropTable(
            name: "BoardEmailPreferences");

        migrationBuilder.DropTable(
            name: "BoardNoticeEmails");

        migrationBuilder.DropTable(
            name: "CardFieldValues");

        migrationBuilder.DropTable(
            name: "CardRelations");

        migrationBuilder.DropTable(
            name: "CardVotes");

        migrationBuilder.DropTable(
            name: "CardWatchers");

        migrationBuilder.DropTable(
            name: "ChecklistItems");

        migrationBuilder.DropTable(
            name: "CommentReactions");

        migrationBuilder.DropTable(
            name: "BoardFields");

        migrationBuilder.DropTable(
            name: "Checklists");

        migrationBuilder.DropTable(
            name: "CardComments");

        migrationBuilder.DropIndex(
            name: "IX_Cards_CoverFileId",
            table: "Cards");

        migrationBuilder.DropIndex(
            name: "IX_Cards_RemindAt",
            table: "Cards");

        migrationBuilder.DropIndex(
            name: "IX_Cards_RepeatListId",
            table: "Cards");

        migrationBuilder.DropIndex(
            name: "IX_Boards_BackgroundFileId",
            table: "Boards");

        migrationBuilder.DropColumn(
            name: "CoverFileId",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "Location",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RemindAt",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RemindMinutes",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RepeatDay",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RepeatEvery",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RepeatListId",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RepeatOffset",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "RepeatUnit",
            table: "Cards");

        migrationBuilder.DropColumn(
            name: "BackgroundFileId",
            table: "Boards");
    }
}
