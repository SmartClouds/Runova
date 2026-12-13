using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.Mail.Data.Migrations;

/// <inheritdoc />
public partial class _20261213123952_Mailboxes : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Mailboxes",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                UserId = table.Column<Guid>(type: "TEXT", nullable: false),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                ForgottenBefore = table.Column<long>(type: "INTEGER", nullable: false),
                UsedBytes = table.Column<long>(type: "INTEGER", nullable: false),
                QuotaBytes = table.Column<long>(type: "INTEGER", nullable: true),
                LearnedSpam = table.Column<int>(type: "INTEGER", nullable: false),
                LearnedHam = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Mailboxes", x => x.Id);
                table.ForeignKey(
                    name: "FK_Mailboxes_Users_UserId",
                    column: x => x.UserId,
                    principalTable: "Users",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Secrets",
            columns: table => new
            {
                Name = table.Column<string>(type: "TEXT", nullable: false),
                Value = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Secrets", x => x.Name);
            });

        migrationBuilder.CreateTable(
            name: "Deletions",
            columns: table => new
            {
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                ItemId = table.Column<Guid>(type: "TEXT", nullable: false),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                At = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Deletions", x => new { x.MailboxId, x.ItemId });
                table.ForeignKey(
                    name: "FK_Deletions_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Domains",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                Name = table.Column<string>(type: "TEXT", maxLength: 253, nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                CatchAllMailboxId = table.Column<Guid>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Domains", x => x.Id);
                table.ForeignKey(
                    name: "FK_Domains_Mailboxes_CatchAllMailboxId",
                    column: x => x.CatchAllMailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
            });

        migrationBuilder.CreateTable(
            name: "Folders",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                Kind = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Name = table.Column<string>(type: "TEXT", maxLength: 100, nullable: false),
                ParentId = table.Column<Guid>(type: "TEXT", nullable: true),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                Revision = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Folders", x => x.Id);
                table.ForeignKey(
                    name: "FK_Folders_Folders_ParentId",
                    column: x => x.ParentId,
                    principalTable: "Folders",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_Folders_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Labels",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                Name = table.Column<string>(type: "TEXT", maxLength: 100, nullable: false),
                Color = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Revision = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Labels", x => x.Id);
                table.ForeignKey(
                    name: "FK_Labels_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "SenderRules",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                Sender = table.Column<string>(type: "TEXT", nullable: false),
                Allow = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SenderRules", x => x.Id);
                table.ForeignKey(
                    name: "FK_SenderRules_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "SpamWords",
            columns: table => new
            {
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                Word = table.Column<long>(type: "INTEGER", nullable: false),
                Spam = table.Column<int>(type: "INTEGER", nullable: false),
                Ham = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SpamWords", x => new { x.MailboxId, x.Word });
                table.ForeignKey(
                    name: "FK_SpamWords_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Addresses",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                DomainId = table.Column<Guid>(type: "TEXT", nullable: false),
                LocalPart = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Addresses", x => x.Id);
                table.ForeignKey(
                    name: "FK_Addresses_Domains_DomainId",
                    column: x => x.DomainId,
                    principalTable: "Domains",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Messages",
            columns: table => new
            {
                Seq = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                FolderId = table.Column<Guid>(type: "TEXT", nullable: false),
                ThreadId = table.Column<Guid>(type: "TEXT", nullable: false),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                HeaderId = table.Column<string>(type: "TEXT", nullable: true),
                ContentHash = table.Column<byte[]>(type: "BLOB", nullable: false),
                FromName = table.Column<string>(type: "TEXT", nullable: true),
                FromAddress = table.Column<string>(type: "TEXT", nullable: false),
                Recipients = table.Column<string>(type: "TEXT", nullable: false),
                Subject = table.Column<string>(type: "TEXT", nullable: false),
                BaseSubject = table.Column<string>(type: "TEXT", nullable: false),
                Snippet = table.Column<string>(type: "TEXT", nullable: false),
                SentAt = table.Column<long>(type: "INTEGER", nullable: true),
                ReceivedAt = table.Column<long>(type: "INTEGER", nullable: false),
                Size = table.Column<long>(type: "INTEGER", nullable: false),
                IsRead = table.Column<bool>(type: "INTEGER", nullable: false),
                IsStarred = table.Column<bool>(type: "INTEGER", nullable: false),
                Attachments = table.Column<string>(type: "TEXT", nullable: false),
                HasFiles = table.Column<bool>(type: "INTEGER", nullable: false),
                SpamScore = table.Column<double>(type: "REAL", nullable: false),
                SpamReasons = table.Column<string>(type: "TEXT", nullable: false),
                Dmarc = table.Column<string>(type: "TEXT", nullable: true),
                LearnedAsSpam = table.Column<bool>(type: "INTEGER", nullable: true),
                PreviousFolderId = table.Column<Guid>(type: "TEXT", nullable: true),
                MovedAt = table.Column<long>(type: "INTEGER", nullable: false),
                RawObject = table.Column<string>(type: "TEXT", nullable: false),
                BodyObject = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Messages", x => x.Seq);
                table.ForeignKey(
                    name: "FK_Messages_Folders_FolderId",
                    column: x => x.FolderId,
                    principalTable: "Folders",
                    principalColumn: "Id");
                table.ForeignKey(
                    name: "FK_Messages_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Rules",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                Name = table.Column<string>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                FromContains = table.Column<string>(type: "TEXT", nullable: true),
                ToContains = table.Column<string>(type: "TEXT", nullable: true),
                SubjectContains = table.Column<string>(type: "TEXT", nullable: true),
                HasAttachment = table.Column<bool>(type: "INTEGER", nullable: true),
                MoveToFolderId = table.Column<Guid>(type: "TEXT", nullable: true),
                AddLabelId = table.Column<Guid>(type: "TEXT", nullable: true),
                MarkRead = table.Column<bool>(type: "INTEGER", nullable: false),
                Star = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Rules", x => x.Id);
                table.ForeignKey(
                    name: "FK_Rules_Folders_MoveToFolderId",
                    column: x => x.MoveToFolderId,
                    principalTable: "Folders",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_Rules_Labels_AddLabelId",
                    column: x => x.AddLabelId,
                    principalTable: "Labels",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_Rules_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "AddressTargets",
            columns: table => new
            {
                AddressId = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_AddressTargets", x => new { x.AddressId, x.MailboxId });
                table.ForeignKey(
                    name: "FK_AddressTargets_Addresses_AddressId",
                    column: x => x.AddressId,
                    principalTable: "Addresses",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_AddressTargets_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "MessageLabels",
            columns: table => new
            {
                MessageSeq = table.Column<long>(type: "INTEGER", nullable: false),
                LabelId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MessageLabels", x => new { x.MessageSeq, x.LabelId });
                table.ForeignKey(
                    name: "FK_MessageLabels_Labels_LabelId",
                    column: x => x.LabelId,
                    principalTable: "Labels",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_MessageLabels_Messages_MessageSeq",
                    column: x => x.MessageSeq,
                    principalTable: "Messages",
                    principalColumn: "Seq",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "References",
            columns: table => new
            {
                MessageSeq = table.Column<long>(type: "INTEGER", nullable: false),
                HeaderId = table.Column<string>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_References", x => new { x.MessageSeq, x.HeaderId });
                table.ForeignKey(
                    name: "FK_References_Messages_MessageSeq",
                    column: x => x.MessageSeq,
                    principalTable: "Messages",
                    principalColumn: "Seq",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_AddressTargets_MailboxId",
            table: "AddressTargets",
            column: "MailboxId");

        migrationBuilder.CreateIndex(
            name: "IX_Addresses_DomainId_LocalPart",
            table: "Addresses",
            columns: new[] { "DomainId", "LocalPart" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Deletions_MailboxId_Revision",
            table: "Deletions",
            columns: new[] { "MailboxId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Domains_CatchAllMailboxId",
            table: "Domains",
            column: "CatchAllMailboxId");

        migrationBuilder.CreateIndex(
            name: "IX_Domains_Name",
            table: "Domains",
            column: "Name",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Folders_MailboxId_Kind_ParentId_Name",
            table: "Folders",
            columns: new[] { "MailboxId", "Kind", "ParentId", "Name" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Folders_MailboxId_Revision",
            table: "Folders",
            columns: new[] { "MailboxId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Folders_ParentId",
            table: "Folders",
            column: "ParentId");

        migrationBuilder.CreateIndex(
            name: "IX_Labels_MailboxId_Name",
            table: "Labels",
            columns: new[] { "MailboxId", "Name" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Labels_MailboxId_Revision",
            table: "Labels",
            columns: new[] { "MailboxId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Mailboxes_UserId",
            table: "Mailboxes",
            column: "UserId",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_MessageLabels_LabelId",
            table: "MessageLabels",
            column: "LabelId");

        migrationBuilder.CreateIndex(
            name: "IX_Messages_BodyObject",
            table: "Messages",
            column: "BodyObject");

        migrationBuilder.CreateIndex(
            name: "IX_Messages_FolderId",
            table: "Messages",
            column: "FolderId");

        migrationBuilder.CreateIndex(
            name: "IX_Messages_Id",
            table: "Messages",
            column: "Id",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_BaseSubject_ReceivedAt",
            table: "Messages",
            columns: new[] { "MailboxId", "BaseSubject", "ReceivedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_ContentHash",
            table: "Messages",
            columns: new[] { "MailboxId", "ContentHash" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_FolderId_ReceivedAt",
            table: "Messages",
            columns: new[] { "MailboxId", "FolderId", "ReceivedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_HeaderId",
            table: "Messages",
            columns: new[] { "MailboxId", "HeaderId" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_Revision",
            table: "Messages",
            columns: new[] { "MailboxId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_ThreadId_ReceivedAt",
            table: "Messages",
            columns: new[] { "MailboxId", "ThreadId", "ReceivedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_RawObject",
            table: "Messages",
            column: "RawObject");

        migrationBuilder.CreateIndex(
            name: "IX_References_MailboxId_HeaderId",
            table: "References",
            columns: new[] { "MailboxId", "HeaderId" });

        migrationBuilder.CreateIndex(
            name: "IX_Rules_AddLabelId",
            table: "Rules",
            column: "AddLabelId");

        migrationBuilder.CreateIndex(
            name: "IX_Rules_MailboxId_Position",
            table: "Rules",
            columns: new[] { "MailboxId", "Position" });

        migrationBuilder.CreateIndex(
            name: "IX_Rules_MoveToFolderId",
            table: "Rules",
            column: "MoveToFolderId");

        migrationBuilder.CreateIndex(
            name: "IX_SenderRules_MailboxId_Sender",
            table: "SenderRules",
            columns: new[] { "MailboxId", "Sender" },
            unique: true);

        migrationBuilder.Sql(Runova.Mail.Mailboxes.SearchIndex.Create);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql(Runova.Mail.Mailboxes.SearchIndex.Drop);

        migrationBuilder.DropTable(
            name: "AddressTargets");

        migrationBuilder.DropTable(
            name: "Deletions");

        migrationBuilder.DropTable(
            name: "MessageLabels");

        migrationBuilder.DropTable(
            name: "References");

        migrationBuilder.DropTable(
            name: "Rules");

        migrationBuilder.DropTable(
            name: "Secrets");

        migrationBuilder.DropTable(
            name: "SenderRules");

        migrationBuilder.DropTable(
            name: "SpamWords");

        migrationBuilder.DropTable(
            name: "Addresses");

        migrationBuilder.DropTable(
            name: "Messages");

        migrationBuilder.DropTable(
            name: "Labels");

        migrationBuilder.DropTable(
            name: "Domains");

        migrationBuilder.DropTable(
            name: "Folders");

        migrationBuilder.DropTable(
            name: "Mailboxes");
    }
}
